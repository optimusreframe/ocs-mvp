import assert from 'node:assert/strict';
import test from 'node:test';
import { runWithProductionRuntimeLease } from './runtime-lease-supervisor.js';

const leaseBase = Object.freeze({
  leaseId: '11111111-1111-4111-8111-111111111111',
  agencyId: '22222222-2222-4222-8222-222222222222',
  deploymentId: '33333333-3333-4333-8333-333333333333',
  workerKind: 'document-scanner',
  workerRuntimeId: '44444444-4444-4444-8444-444444444444',
  deploymentGeneration: 1,
  generation: 1,
  leaseDurationMs: 300,
});

function workerComposition({ onRun = async () => ({ status: 'stopped', processed: 0 }), onClose = async () => {} } = {}) {
  return { run: onRun, close: onClose };
}

test('lease supervisor renews generation, aborts cooperative work on parent shutdown, closes and releases latest lease', async () => {
  const parent = new AbortController();
  const renewed = [];
  let released;
  let closed = 0;
  const running = runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true })),
      onClose: async () => { closed += 1; },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    leaseProvider: {
      async renew(lease) {
        const next = { ...lease, generation: lease.generation + 1 };
        renewed.push(next);
        return next;
      },
      async release(lease) { released = lease; },
    },
    signal: parent.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 130));
  parent.abort();
  assert.deepEqual(await running, { status: 'stopped', processed: 0 });
  assert.ok(renewed.length >= 1);
  assert.equal(released.generation, renewed.at(-1).generation);
  assert.equal(closed, 1);
});

test('parent shutdown drains an in-flight worker renewal and releases its newest confirmed generation', async () => {
  const parent = new AbortController();
  let reportRenewalStarted;
  const renewalStarted = new Promise((resolve) => { reportRenewalStarted = resolve; });
  let completeRenewal;
  const renewalResult = new Promise((resolve) => { completeRenewal = resolve; });
  const lifecycle = [];
  let released;
  const running = runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true })),
      onClose: async () => { lifecycle.push('closed'); },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: leaseBase.leaseDurationMs,
    leaseProvider: {
      async renew() { reportRenewalStarted(); return renewalResult; },
      async release(lease) { lifecycle.push(`released:${lease.generation}`); released = lease; },
    },
    signal: parent.signal,
  });

  await renewalStarted;
  parent.abort();
  completeRenewal({ ...leaseBase, generation: 2 });
  assert.deepEqual(await running, { status: 'stopped', processed: 0 });
  assert.deepEqual(lifecycle, ['closed', 'released:2']);
  assert.equal(released.generation, 2);
});

test('parent shutdown bounds a stalled worker renewal by the lease deadline and releases the last confirmed generation', async () => {
  const parent = new AbortController();
  let reportRenewalStarted;
  const renewalStarted = new Promise((resolve) => { reportRenewalStarted = resolve; });
  let released;
  let closed = 0;
  const startedAt = performance.now();
  const running = runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true })),
      onClose: async () => { closed += 1; },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: leaseBase.leaseDurationMs,
    leaseProvider: {
      async renew() { reportRenewalStarted(); return new Promise(() => {}); },
      async release(lease) { released = lease; },
    },
    signal: parent.signal,
  });

  await renewalStarted;
  parent.abort();
  assert.deepEqual(await running, { status: 'stopped', processed: 0 });
  const elapsedMs = performance.now() - startedAt;
  assert.ok(elapsedMs < 600, `shutdown remains bounded by the 300 ms lease deadline (${elapsedMs}ms)`);
  assert.equal(closed, 1);
  assert.equal(released.generation, leaseBase.generation);
});

test('lease supervisor aborts and closes the worker when heartbeat renewal fails', async () => {
  let receivedSignal;
  let closed = 0;
  let released;
  const result = await runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal }) => {
        receivedSignal = signal;
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true }));
      },
      onClose: async () => { closed += 1; },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    leaseProvider: {
      async renew() { throw new Error('synthetic lease provider unavailable'); },
      async release(lease) { released = lease; },
    },
  });
  assert.deepEqual(result, { status: 'lease-lost', processed: 0 });
  assert.equal(receivedSignal.aborted, true);
  assert.equal(closed, 1);
  assert.equal(released.generation, leaseBase.generation);
});

test('lease loss drains cooperative job cleanup before closing its composition and releasing the lease', async () => {
  const lifecycle = [];
  const result = await runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => {
        setTimeout(() => { lifecycle.push('job-stopped'); resolve({ status: 'stopped', processed: 0 }); }, 30);
      }, { once: true })),
      onClose: async () => { lifecycle.push('closed'); },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    shutdownTimeoutMs: 100,
    leaseProvider: {
      async renew() { throw new Error('synthetic lease revoked'); },
      async release() { lifecycle.push('released'); return { released: true }; },
    },
  });
  assert.deepEqual(result, { status: 'lease-lost', processed: 0 });
  assert.deepEqual(lifecycle, ['job-stopped', 'closed', 'released']);
});

test('lease loss bounds an uncooperative job drain before closing and reporting shutdown', async () => {
  const lifecycle = [];
  const result = await runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: () => new Promise(() => {}),
      onClose: async () => { lifecycle.push('closed'); },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    shutdownTimeoutMs: 20,
    onShutdownTimeout(phase) { lifecycle.push(`timeout:${phase}`); },
    leaseProvider: {
      async renew() { throw new Error('synthetic lease revoked'); },
      async release() { lifecycle.push('released'); return { released: true }; },
    },
  });
  assert.deepEqual(result, { status: 'lease-lost', processed: 0 });
  assert.deepEqual(lifecycle, ['closed', 'released', 'timeout:run']);
});

test('lease supervisor drops results after a control-plane renewal timeout and ignores a late response', async () => {
  let resolveLateRenewal;
  let renewalStarted = false;
  let released;
  let closeCount = 0;
  const acceptedResults = [];
  const running = runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal, onResult }) => new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          setTimeout(() => onResult({ kind: 'late-job-result' }), 0);
          resolve({ status: 'stopped', processed: 0 });
        }, { once: true });
      }),
      onClose: async () => { closeCount += 1; },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    leaseProvider: {
      async renew(lease) {
        renewalStarted = true;
        return new Promise((resolve) => {
          resolveLateRenewal = () => resolve({ ...lease, generation: lease.generation + 1 });
        });
      },
      async release(lease) { released = lease; },
    },
    onResult: (result) => acceptedResults.push(result),
  });

  const result = await running;
  assert.deepEqual(result, { status: 'lease-lost', processed: 0 });
  assert.equal(renewalStarted, true);
  assert.equal(typeof resolveLateRenewal, 'function');
  assert.equal(released.generation, leaseBase.generation, 'shutdown releases only the last confirmed lease generation');
  assert.equal(closeCount, 1);
  resolveLateRenewal();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(acceptedResults, [], 'a worker callback after lease loss cannot escape the aborted run');
});

test('lease supervisor fences a renewal that changes agency or worker identity', async () => {
  let signal;
  let closed = 0;
  const result = await runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: (context) => {
        signal = context.signal;
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true }));
      },
      onClose: async () => { closed += 1; },
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    leaseProvider: {
      async renew(lease) { return { ...lease, agencyId: '99999999-9999-4999-8999-999999999999', generation: lease.generation + 1 }; },
      async release() { return { released: true }; },
    },
  });
  assert.deepEqual(result, { status: 'lease-lost', processed: 0 });
  assert.equal(signal.aborted, true);
  assert.equal(closed, 1);
});

test('lease loss bounds a hung composition close and does not release its lease early', async () => {
  const shutdownTimeouts = [];
  let released = 0;
  const result = await runWithProductionRuntimeLease({
    composition: workerComposition({
      onRun: ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true })),
      onClose: () => new Promise(() => {}),
    }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
    leaseProvider: {
      async renew() { throw new Error('synthetic lease provider unavailable'); },
      async release() { released += 1; },
    },
  });
  assert.deepEqual(result, { status: 'lease-lost', processed: 0 });
  assert.deepEqual(shutdownTimeouts, ['close']);
  assert.equal(released, 0, 'lease stays unreleased until worker resources have closed');
});

test('lease supervisor bounds a hung release after the composition closes', async () => {
  const shutdownTimeouts = [];
  let closed = 0;
  let releaseAttempts = 0;
  const result = await runWithProductionRuntimeLease({
    composition: workerComposition({ onClose: async () => { closed += 1; } }),
    lease: leaseBase,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 300,
    shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
    leaseProvider: {
      async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
      release() { releaseAttempts += 1; return new Promise(() => {}); },
    },
  });
  assert.deepEqual(result, { status: 'stopped', processed: 0 });
  assert.deepEqual(shutdownTimeouts, ['release']);
  assert.equal(closed, 1);
  assert.equal(releaseAttempts, 1);
});

test('cleanup failure semantics are consistent: close failure blocks release and release failure stays visible', async (t) => {
  await t.test('close failure prevents lease release', async () => {
    const closeError = new Error('synthetic close failure');
    let releaseAttempts = 0;
    await assert.rejects(runWithProductionRuntimeLease({
      composition: workerComposition({ onClose: async () => { throw closeError; } }),
      lease: leaseBase,
      heartbeatIntervalMs: 100,
      initialRemainingLeaseMs: 300,
      leaseProvider: {
        async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
        async release() { releaseAttempts += 1; },
      },
    }), (error) => error === closeError);
    assert.equal(releaseAttempts, 0);
  });

  await t.test('lease release failure is propagated after the composition closes', async () => {
    const releaseError = new Error('synthetic release failure');
    let closes = 0;
    let releases = 0;
    await assert.rejects(runWithProductionRuntimeLease({
      composition: workerComposition({ onClose: async () => { closes += 1; } }),
      lease: leaseBase,
      heartbeatIntervalMs: 100,
      initialRemainingLeaseMs: 300,
      leaseProvider: {
        async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
        async release() { releases += 1; throw releaseError; },
      },
    }), (error) => error === releaseError);
    assert.equal(closes, 1);
    assert.equal(releases, 1);
  });
});
