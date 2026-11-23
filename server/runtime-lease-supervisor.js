const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS = 5_000;

function invalid() {
  throw new Error('Production runtime lease is invalid or unavailable.');
}

function assertLease(lease, prior = undefined) {
  if (!lease || !uuid.test(lease.leaseId ?? '') || !Number.isSafeInteger(lease.generation)
    || lease.generation < 1 || !Number.isSafeInteger(lease.deploymentGeneration) || lease.deploymentGeneration < 1
    || !Number.isSafeInteger(lease.leaseDurationMs)
    || lease.leaseDurationMs < 300 || (prior && (lease.generation !== prior.generation + 1
      || lease.leaseId !== prior.leaseId || lease.agencyId !== prior.agencyId
      || lease.deploymentId !== prior.deploymentId || lease.workerKind !== prior.workerKind
      || lease.workerRuntimeId !== prior.workerRuntimeId
      || lease.deploymentGeneration !== prior.deploymentGeneration))) invalid();
}

function wait(milliseconds, signal, timers) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(false);
    const timer = timers.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, Math.max(1, milliseconds));
    const onAbort = () => {
      timers.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function settlesWithin(promise, timeoutMs, timers = globalThis) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000
    || typeof timers?.setTimeout !== 'function' || typeof timers?.clearTimeout !== 'function') invalid();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise).then(() => ({ settled: true }), (error) => ({ settled: true, error })),
      new Promise((resolve) => { timer = timers.setTimeout(() => resolve({ settled: false }), timeoutMs); }),
    ]);
  } finally {
    if (timer !== undefined) timers.clearTimeout(timer);
  }
}

/** Runs a cooperative worker only while its control-plane lease renews. */
export async function runWithProductionRuntimeLease({
  composition, leaseProvider, lease: initialLease, signal, onResult = () => {}, onError = () => {},
  heartbeatIntervalMs, initialRemainingLeaseMs, shutdownTimeoutMs = PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS,
  onShutdownTimeout = () => {}, controller = new AbortController(), timers = globalThis, monotonicNow = () => performance.now(),
} = {}) {
  if (!composition || typeof composition.run !== 'function' || typeof composition.close !== 'function'
    || !leaseProvider || typeof leaseProvider.renew !== 'function' || typeof leaseProvider.release !== 'function'
    || (signal && typeof signal.addEventListener !== 'function') || typeof onResult !== 'function'
    || typeof onShutdownTimeout !== 'function' || !Number.isSafeInteger(shutdownTimeoutMs)
    || shutdownTimeoutMs < 1 || shutdownTimeoutMs > 300_000
    || !(controller instanceof AbortController) || typeof onError !== 'function' || typeof timers.setTimeout !== 'function'
    || typeof timers.clearTimeout !== 'function' || typeof monotonicNow !== 'function'
    || !Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 100
    || heartbeatIntervalMs > Math.floor((initialLease?.leaseDurationMs ?? 0) / 3)
    || !Number.isSafeInteger(initialRemainingLeaseMs) || initialRemainingLeaseMs < 1
    || initialRemainingLeaseMs > (initialLease?.leaseDurationMs ?? 0)) invalid();
  assertLease(initialLease);

  let shutdownRequested = false;
  const abortFromParent = () => { shutdownRequested = true; controller.abort(); };
  if (signal?.aborted) abortFromParent();
  else signal?.addEventListener('abort', abortFromParent, { once: true });
  let lease = initialLease;
  let closed;
  let runDrainTimedOut = false;
  const closeOnce = () => {
    closed ??= Promise.resolve().then(() => composition.close());
    return closed;
  };
  const reportShutdownTimeout = (phase) => {
    try { onShutdownTimeout(phase); } catch {}
  };
  const cleanup = async () => {
    const closeResult = await settlesWithin(closeOnce(), shutdownTimeoutMs, timers);
    if (!closeResult.settled) {
      reportShutdownTimeout('close');
      return;
    }
    if (closeResult.error) throw closeResult.error;
    const releaseResult = await settlesWithin(leaseProvider.release(lease), shutdownTimeoutMs, timers);
    if (!releaseResult.settled) {
      reportShutdownTimeout('release');
      return;
    }
    if (releaseResult.error) throw releaseResult.error;
  };

  let runOutcome;
  const runPromise = Promise.resolve().then(() => {
    if (controller.signal.aborted) return Object.freeze({ status: 'stopped', processed: 0 });
    return composition.run({
      signal: controller.signal,
      onResult: (value) => { if (!controller.signal.aborted) onResult(value); },
      onError: (error) => { if (!controller.signal.aborted) onError(error); },
    });
  }).then((value) => ({ kind: 'completed', value }), (error) => ({ kind: 'failed', error }))
    .then((outcome) => { runOutcome = outcome; return outcome; });

  const drainRun = async () => {
    const result = await settlesWithin(runPromise, shutdownTimeoutMs, timers);
    if (!result.settled) {
      runDrainTimedOut = true;
      return false;
    }
    return true;
  };

  const monitorPromise = (async () => {
    let deadline = monotonicNow() + initialRemainingLeaseMs;
    while (!controller.signal.aborted) {
      const interval = heartbeatIntervalMs;
      const remaining = deadline - monotonicNow();
      if (remaining <= 0) return { kind: 'lease-lost' };
      const woke = await wait(Math.min(interval, Math.max(1, remaining - 1)), controller.signal, timers);
      if (!woke || controller.signal.aborted) return { kind: 'stopped' };
      if (monotonicNow() >= deadline) return { kind: 'lease-lost' };

      let timedOut = false;
      const deadlineController = new AbortController();
      const stopDeadline = () => deadlineController.abort();
      const timeout = wait(deadline - monotonicNow(), deadlineController.signal, timers).then((wokeBeforeAbort) => {
        if (wokeBeforeAbort && !controller.signal.aborted) timedOut = true;
        return { kind: 'deadline' };
      });
      let renewed;
      const renewalStartedAt = monotonicNow();
      try {
        renewed = await Promise.race([
          Promise.resolve().then(() => leaseProvider.renew(lease))
            .then((value) => ({ kind: 'renewed', value }), () => ({ kind: 'error' })),
          timeout,
        ]);
      } catch {
        return shutdownRequested ? { kind: 'stopped' } : { kind: 'lease-lost' };
      } finally {
        stopDeadline();
      }
      if (renewed.kind !== 'renewed' || timedOut) return shutdownRequested ? { kind: 'stopped' } : { kind: 'lease-lost' };
      try {
        assertLease(renewed.value, lease);
        if (heartbeatIntervalMs > Math.floor(renewed.value.leaseDurationMs / 3)) return { kind: 'lease-lost' };
      } catch { return shutdownRequested ? { kind: 'stopped' } : { kind: 'lease-lost' }; }
      lease = renewed.value;
      const renewalElapsedMs = Math.ceil(Math.max(0, monotonicNow() - renewalStartedAt));
      if (renewalElapsedMs >= lease.leaseDurationMs) return shutdownRequested ? { kind: 'stopped' } : { kind: 'lease-lost' };
      deadline = monotonicNow() + lease.leaseDurationMs - renewalElapsedMs;
      if (controller.signal.aborted) return { kind: 'stopped' };
    }
    return { kind: 'stopped' };
  })();

  try {
    const outcome = await Promise.race([runPromise, monitorPromise]);
    if (outcome.kind === 'lease-lost') {
      controller.abort();
      await drainRun();
      return Object.freeze({ status: 'lease-lost', processed: 0 });
    }
    if (outcome.kind === 'stopped') {
      if (!await drainRun()) return Object.freeze({ status: 'stopped', processed: 0 });
      const stopped = runOutcome;
      if (stopped.kind === 'failed') throw stopped.error;
      return stopped.value;
    }
    if (outcome.kind === 'failed') throw outcome.error;
    return outcome.value;
  } finally {
    shutdownRequested = true;
    controller.abort();
    signal?.removeEventListener('abort', abortFromParent);
    await monitorPromise.catch(() => {});
    try { await cleanup(); }
    finally { if (runDrainTimedOut) reportShutdownTimeout('run'); }
  }
}
