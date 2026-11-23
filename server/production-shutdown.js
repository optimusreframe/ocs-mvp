import { settlesWithin } from './runtime-lease-supervisor.js';

const leaseUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PRODUCTION_API_SHUTDOWN_TIMEOUT_MS = 5_000;
export const PRODUCTION_API_LISTEN_TIMEOUT_MS = 30_000;

function assertApiRuntimeLease(lease, prior) {
  if (!lease || !leaseUuid.test(lease.leaseId ?? '') || lease.workerKind !== 'agency-api'
    || !leaseUuid.test(lease.agencyId ?? '') || !leaseUuid.test(lease.deploymentId ?? '')
    || !leaseUuid.test(lease.workerRuntimeId ?? '')
    || !Number.isSafeInteger(lease.generation) || lease.generation < 1
    || !Number.isSafeInteger(lease.deploymentGeneration) || lease.deploymentGeneration < 1
    || !Number.isSafeInteger(lease.leaseDurationMs) || lease.leaseDurationMs < 300
    || (prior && (lease.leaseId !== prior.leaseId || lease.agencyId !== prior.agencyId
      || lease.deploymentId !== prior.deploymentId || lease.workerRuntimeId !== prior.workerRuntimeId
      || lease.deploymentGeneration !== prior.deploymentGeneration || lease.generation !== prior.generation + 1
      || lease.leaseDurationMs !== prior.leaseDurationMs))) {
    throw new Error('Production agency API runtime lease is invalid or unavailable.');
  }
}

function waitForLeaseHeartbeat(milliseconds, signal, timers) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const timer = timers.setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve(true);
    }, Math.max(1, milliseconds));
    const abort = () => {
      timers.clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(false);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Register idempotent graceful shutdown handlers without exposing close errors. */
export function installProductionShutdownHandlers({ processRef = process, close, onError = () => {},
  shutdownTimeoutMs = PRODUCTION_API_SHUTDOWN_TIMEOUT_MS, onShutdownTimeout = () => {
    process.stderr.write('OCS production API shutdown exceeded its safety deadline; terminating the process.\n');
    process.exit(1);
  }, timers = globalThis } = {}) {
  if (!processRef || typeof processRef.once !== 'function' || typeof processRef.removeListener !== 'function'
    || typeof close !== 'function' || typeof onError !== 'function' || typeof onShutdownTimeout !== 'function'
    || !Number.isSafeInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1 || shutdownTimeoutMs > 300_000
    || typeof timers?.setTimeout !== 'function' || typeof timers?.clearTimeout !== 'function') {
    throw new TypeError('Production shutdown handlers require process and close adapters.');
  }

  let shutdownPromise;
  const handlers = new Map();
  const remove = () => {
    for (const [signal, handler] of handlers) processRef.removeListener(signal, handler);
  };
  const shutdown = (signal = 'SIGTERM') => {
    shutdownPromise ??= (async () => {
      const result = await settlesWithin(Promise.resolve().then(close), shutdownTimeoutMs, timers);
      if (!result.settled) {
        remove();
        try { onShutdownTimeout('shutdown'); } catch {}
        return;
      }
      if (result.error) {
        try { onError(signal); } catch {}
      }
    })();
    return shutdownPromise;
  };

  for (const signal of ['SIGINT', 'SIGTERM']) {
    const handler = () => { void shutdown(signal); };
    handlers.set(signal, handler);
    processRef.once(signal, handler);
  }

  return Object.freeze({
    shutdown,
    remove() {
      for (const [signal, handler] of handlers) processRef.removeListener(signal, handler);
    },
  });
}

/** Bind a prepared API while shutdown handlers already protect its resources. */
export async function listenWithProductionShutdownHandlers({
  app,
  host,
  port,
  close,
  runtimeLease,
  runtimeLeaseProvider,
  heartbeatIntervalMs,
  initialRemainingLeaseMs,
  processRef = process,
  timers = globalThis,
  monotonicNow = () => performance.now(),
  shutdownTimeoutMs = PRODUCTION_API_SHUTDOWN_TIMEOUT_MS,
  listenTimeoutMs = PRODUCTION_API_LISTEN_TIMEOUT_MS,
  onShutdownTimeout = () => {
    process.stderr.write('OCS production API shutdown exceeded its safety deadline; terminating the process.\n');
    process.exit(1);
  },
  onLeaseLost = () => {},
  onLeaseRenewed = () => {},
  onError = () => {},
  onListening = () => {},
} = {}) {
  const leaseConfigured = runtimeLease !== undefined;
  if (!app || typeof app.listen !== 'function' || typeof onListening !== 'function'
    || typeof onLeaseLost !== 'function' || typeof onLeaseRenewed !== 'function'
    || (leaseConfigured && (typeof app.addHook !== 'function'
      || !runtimeLeaseProvider || typeof runtimeLeaseProvider.assertCurrent !== 'function'
      || typeof runtimeLeaseProvider.renew !== 'function'
      || !Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 100
      || heartbeatIntervalMs > Math.floor((runtimeLease?.leaseDurationMs ?? 0) / 3)
      || !Number.isSafeInteger(initialRemainingLeaseMs) || initialRemainingLeaseMs < 1
      || initialRemainingLeaseMs > (runtimeLease?.leaseDurationMs ?? 0)
      || typeof timers.setTimeout !== 'function' || typeof timers.clearTimeout !== 'function'
      || typeof monotonicNow !== 'function'))
    || !Number.isSafeInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1 || shutdownTimeoutMs > 300_000
    || !Number.isSafeInteger(listenTimeoutMs) || listenTimeoutMs < 1 || listenTimeoutMs > 300_000
    || typeof onShutdownTimeout !== 'function') {
    throw new TypeError('Production listener requires an app and a listening observer.');
  }

  let listenPromise;
  let closePromise;
  let shutdownRequested = false;
  let handlers;
  let stopLeaseMonitor = async () => {};
  const leaseController = leaseConfigured ? new AbortController() : null;
  const closeOnce = () => {
    leaseController?.abort();
    closePromise ??= Promise.resolve().then(close);
    return closePromise;
  };

  handlers = installProductionShutdownHandlers({
    processRef,
    shutdownTimeoutMs,
    timers,
    onShutdownTimeout,
    close: async () => {
      shutdownRequested = true;
      await stopLeaseMonitor();
      if (listenPromise) {
        try { await listenPromise; } catch {}
      }
      try { await closeOnce(); }
      finally { handlers.remove(); }
    },
    onError,
  });

  if (leaseConfigured) {
    assertApiRuntimeLease(runtimeLease);
    let leaseDeadline = monotonicNow() + initialRemainingLeaseMs;
    let currentLease = Object.freeze({ ...runtimeLease });
    let inFlightRenewal;
    stopLeaseMonitor = async () => {
      leaseController.abort();
      const pendingRenewal = inFlightRenewal;
      if (pendingRenewal) await pendingRenewal;
    };
    let leaseLost = false;
    let leaseShutdownPending = false;
    let activeRequests = 0;
    const shutdownAfterRequests = () => {
      if (leaseShutdownPending && activeRequests === 0) {
        leaseShutdownPending = false;
        void handlers.shutdown('LEASE_LOST');
      }
    };
    const markLeaseLost = ({ deferShutdown = false } = {}) => {
      if (leaseLost || leaseController.signal.aborted) return false;
      leaseLost = true;
      leaseController.abort();
      try { onLeaseLost(); } catch {}
      leaseShutdownPending = true;
      if (!deferShutdown) shutdownAfterRequests();
      return true;
    };
    const trackRequest = (reply) => {
      if (typeof reply?.raw?.once !== 'function') return;
      activeRequests += 1;
      let completed = false;
      const finish = () => {
        if (completed) return;
        completed = true;
        activeRequests = Math.max(0, activeRequests - 1);
        shutdownAfterRequests();
      };
      reply.raw.once('finish', finish);
      reply.raw.once('close', finish);
    };
    app.addHook('onRequest', async (_request, reply) => {
      trackRequest(reply);
      if (leaseController.signal.aborted || monotonicNow() >= leaseDeadline) {
        markLeaseLost({ deferShutdown: true });
        const response = reply.code(503).header('cache-control', 'no-store').send({ error: 'service_unavailable' });
        shutdownAfterRequests();
        return response;
      }
      const timeoutController = new AbortController();
      const remainingLeaseMs = leaseDeadline - monotonicNow();
      const timeoutBoundMs = inFlightRenewal ? remainingLeaseMs : heartbeatIntervalMs;
      const timeoutMs = Math.max(1, Math.min(timeoutBoundMs, remainingLeaseMs));
      const check = Promise.resolve()
        .then(async () => {
          while (!leaseController.signal.aborted) {
            const pendingRenewal = inFlightRenewal;
            if (pendingRenewal) await pendingRenewal;
            const checkedLease = currentLease;
            const current = await runtimeLeaseProvider.assertCurrent(checkedLease);
            if (current === true) return { current: true };
            if (inFlightRenewal || currentLease !== checkedLease) continue;
            return { current: false };
          }
          return { current: false };
        })
        .catch(() => ({ current: false }));
      const timeout = waitForLeaseHeartbeat(timeoutMs, timeoutController.signal, timers)
        .then((expired) => ({ current: false, timedOut: expired }));
      let result;
      try { result = await Promise.race([check, timeout]); }
      finally { timeoutController.abort(); }
      const current = result?.current === true;
      if (!current || leaseController.signal.aborted || monotonicNow() >= leaseDeadline) {
        markLeaseLost({ deferShutdown: true });
        const response = reply.code(503).header('cache-control', 'no-store').send({ error: 'service_unavailable' });
        shutdownAfterRequests();
        return response;
      }
    });
    void (async () => {
      let lease = currentLease;
      let deadline = leaseDeadline;
      while (!leaseController.signal.aborted) {
        const remaining = deadline - monotonicNow();
        if (remaining <= 0) throw new Error('Production agency API runtime lease expired.');
        const woke = await waitForLeaseHeartbeat(Math.min(heartbeatIntervalMs, Math.max(1, remaining - 1)), leaseController.signal, timers);
        if (!woke || leaseController.signal.aborted) return;
        if (monotonicNow() >= deadline) throw new Error('Production agency API runtime lease expired.');
        const renewalStartedAt = monotonicNow();
        const deadlineController = new AbortController();
        const timeout = waitForLeaseHeartbeat(Math.max(1, deadline - monotonicNow()), deadlineController.signal, timers)
          .then((reachedDeadline) => reachedDeadline ? { kind: 'timeout' } : { kind: 'stopped' });
        let renewal;
        const renewalPromise = Promise.race([
            Promise.resolve().then(() => runtimeLeaseProvider.renew(lease))
              .then((value) => ({ kind: 'renewed', value }), () => ({ kind: 'failed' })),
            timeout,
          ]).then((result) => {
          if (result.kind === 'stopped' || (leaseController.signal.aborted && !shutdownRequested)) return result;
          if (result.kind !== 'renewed') throw new Error('Production agency API runtime lease renewal failed.');
          assertApiRuntimeLease(result.value, lease);
          const renewalElapsedMs = Math.ceil(Math.max(0, monotonicNow() - renewalStartedAt));
          if (renewalElapsedMs >= result.value.leaseDurationMs) throw new Error('Production agency API runtime lease renewal arrived too late.');
          lease = Object.freeze({ ...result.value });
          currentLease = lease;
          deadline = monotonicNow() + lease.leaseDurationMs - renewalElapsedMs;
          leaseDeadline = deadline;
          onLeaseRenewed(lease);
          return result;
        });
        const renewalBarrier = renewalPromise.then(() => undefined, () => undefined);
        inFlightRenewal = renewalBarrier;
        try { renewal = await renewalPromise; }
        finally {
          deadlineController.abort();
          if (inFlightRenewal === renewalBarrier) inFlightRenewal = undefined;
        }
        if (leaseController.signal.aborted || renewal.kind === 'stopped') return;
      }
    })().catch(() => {
      markLeaseLost();
    });
  }

  try {
    listenPromise = Promise.resolve().then(() => app.listen({ host, port }));
    const listenResult = await settlesWithin(listenPromise, listenTimeoutMs, timers);
    if (!listenResult.settled) {
      void handlers.shutdown('LISTEN_TIMEOUT');
      return false;
    }
    if (listenResult.error) throw listenResult.error;
    if (shutdownRequested) {
      await closeOnce();
      handlers.remove();
      return false;
    }
    onListening();
    return true;
  } catch (error) {
    handlers.remove();
    const closeResult = await settlesWithin(Promise.resolve().then(closeOnce), shutdownTimeoutMs, timers);
    if (!closeResult.settled) { try { onShutdownTimeout('listen-cleanup'); } catch {} }
    throw error;
  }
}

