import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import Fastify from 'fastify';
import { installProductionShutdownHandlers, listenWithProductionShutdownHandlers } from '../production-shutdown.js';

test('production shutdown signals share one graceful close operation', async () => {
  const processRef = new EventEmitter();
  let closeCalls = 0;
  const handlers = installProductionShutdownHandlers({
    processRef,
    close: async () => { closeCalls += 1; },
  });
  processRef.emit('SIGTERM');
  processRef.emit('SIGINT');
  await handlers.shutdown('SIGTERM');
  assert.equal(closeCalls, 1);
  handlers.remove();
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
  assert.equal(processRef.listenerCount('SIGINT'), 0);
});

test('production shutdown failure reports only the signal and is contained', async () => {
  const processRef = new EventEmitter();
  const reports = [];
  const secretCanary = 'SYNTHETIC-PRIVATE-ERROR';
  const handlers = installProductionShutdownHandlers({
    processRef,
    close: async () => { throw new Error(secretCanary); },
    onError: (signal) => reports.push(signal),
  });
  await handlers.shutdown('SIGTERM');
  await handlers.shutdown('SIGINT');
  assert.deepEqual(reports, ['SIGTERM']);
  assert.equal(JSON.stringify(reports).includes(secretCanary), false);
  handlers.remove();
});

test('production shutdown terminates through its bounded policy when the close adapter hangs', async () => {
  const processRef = new EventEmitter();
  const phases = [];
  const handlers = installProductionShutdownHandlers({
    processRef,
    close: () => new Promise(() => {}),
    shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => phases.push(phase),
  });

  processRef.emit('SIGTERM');
  await handlers.shutdown('SIGTERM');
  assert.deepEqual(phases, ['shutdown']);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
  assert.equal(processRef.listenerCount('SIGINT'), 0);
});

test('production listener timeout is bounded and does not report a successful bind', async () => {
  const processRef = new EventEmitter();
  const timeouts = [];
  let closed = 0;
  let listening = 0;
  const started = listenWithProductionShutdownHandlers({
    processRef,
    app: { listen: () => new Promise(() => {}) },
    host: '127.0.0.1', port: 4400,
    close: async () => { closed += 1; },
    listenTimeoutMs: 20, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => timeouts.push(phase),
    onListening: () => { listening += 1; },
  });

  assert.equal(await started, false);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(timeouts, ['shutdown']);
  assert.equal(closed, 0, 'do not run normal close hooks while bind state is unknown');
  assert.equal(listening, 0);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('production shutdown requires explicit process and close adapters', () => {
  assert.throws(() => installProductionShutdownHandlers(), /require process and close adapters/);
  assert.throws(() => installProductionShutdownHandlers({ processRef: new EventEmitter() }), /require process and close adapters/);
});

test('production API shutdown during listen waits for binding before closing and suppresses listening notice', async () => {
  const processRef = new EventEmitter();
  let beginListen;
  let finishListen;
  const listenStarted = new Promise((resolve) => { beginListen = resolve; });
  const listenPending = new Promise((resolve) => { finishListen = resolve; });
  let closeCalls = 0;
  let listeningNotices = 0;
  const startup = listenWithProductionShutdownHandlers({
    processRef,
    app: {
      listen() {
        beginListen();
        return listenPending;
      },
    },
    host: '127.0.0.1',
    port: 4400,
    close: async () => { closeCalls += 1; },
    onListening: () => { listeningNotices += 1; },
  });

  await listenStarted;
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closeCalls, 0, 'prepared resources stay open until listen settles');
  finishListen();

  assert.equal(await startup, false, 'startup reports that shutdown won the listen race');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closeCalls, 1);
  assert.equal(listeningNotices, 0);
  assert.equal(processRef.listenerCount('SIGINT'), 0);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('production API listen failure closes prepared resources and removes signal handlers', async () => {
  const processRef = new EventEmitter();
  let closeCalls = 0;
  await assert.rejects(listenWithProductionShutdownHandlers({
    processRef,
    app: { async listen() { throw new Error('synthetic bind failure'); } },
    host: '127.0.0.1',
    port: 4400,
    close: async () => { closeCalls += 1; },
  }), /synthetic bind failure/);
  assert.equal(closeCalls, 1);
  assert.equal(processRef.listenerCount('SIGINT'), 0);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('production API renews its agency lease and releases the newest generation on shutdown', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  };
  let currentLease = lease;
  let resolveRenewed;
  const renewed = new Promise((resolve) => { resolveRenewed = resolve; });
  let closeCalls = 0;
  const runtimeLeaseProvider = {
    async assertCurrent() { return true; },
    async renew(prior) {
      const next = { ...prior, generation: prior.generation + 1 };
      resolveRenewed(next);
      return next;
    },
  };
  let releasedLease;
  const start = listenWithProductionShutdownHandlers({
    processRef,
    app: { addHook() {}, async listen() {} },
    host: '127.0.0.1',
    port: 4400,
    close: async () => { closeCalls += 1; releasedLease = currentLease; },
    runtimeLease: lease,
    runtimeLeaseProvider,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 600,
    onLeaseRenewed: (next) => { currentLease = next; },
  });
  assert.equal(await start, true);
  assert.equal((await renewed).generation, 2);
  await new Promise((resolve) => setImmediate(resolve));
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closeCalls, 1);
  assert.equal(releasedLease.generation, 2);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('shutdown waits for an in-flight renewal and releases its newest lease generation', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api', workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7, generation: 1, leaseDurationMs: 900,
  };
  let currentLease = lease;
  let completeRenewal;
  let reportRenewalStarted;
  const renewalStarted = new Promise((resolve) => { reportRenewalStarted = resolve; });
  const renewalResult = new Promise((resolve) => { completeRenewal = resolve; });
  let closeCalls = 0;
  let releasedLease;
  let notifyClosed;
  const closed = new Promise((resolve) => { notifyClosed = resolve; });
  const app = { addHook() {}, async listen() {} };

  assert.equal(await listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4404,
    close: async () => { closeCalls += 1; releasedLease = currentLease; notifyClosed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: {
      async assertCurrent() { return true; },
      async renew(prior) { reportRenewalStarted(); return renewalResult; },
    },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 900,
    onLeaseRenewed(next) { currentLease = next; },
  }), true);

  await renewalStarted;
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
  completeRenewal({ ...lease, generation: 2 });
  await closed;
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(closeCalls, 1);
  assert.equal(releasedLease.generation, 2, 'shutdown releases the lease generation committed by the in-flight renewal');
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('shutdown bounds a stalled renewal by the lease deadline and releases the last confirmed generation', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api', workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7, generation: 1, leaseDurationMs: 600,
  };
  let reportRenewalStarted;
  const renewalStarted = new Promise((resolve) => { reportRenewalStarted = resolve; });
  let currentLease = lease;
  let closeCalls = 0;
  let releasedLease;
  let notifyClosed;
  const closed = new Promise((resolve) => { notifyClosed = resolve; });
  const startAt = performance.now();

  assert.equal(await listenWithProductionShutdownHandlers({
    processRef, app: { addHook() {}, async listen() {} }, host: '127.0.0.1', port: 4405,
    close: async () => { closeCalls += 1; releasedLease = currentLease; notifyClosed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: {
      async assertCurrent() { return true; },
      async renew() { reportRenewalStarted(); return new Promise(() => {}); },
    },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 600,
    onLeaseRenewed(next) { currentLease = next; },
  }), true);

  await renewalStarted;
  processRef.emit('SIGTERM');
  await closed;
  const shutdownElapsedMs = performance.now() - startAt;
  assert.equal(closeCalls, 1);
  assert.equal(releasedLease.generation, 1, 'a renewal that never confirms cannot replace the last confirmed generation');
  assert.ok(shutdownElapsedMs < 900, `shutdown completes at the lease deadline (${shutdownElapsedMs}ms)`);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('request lease validation waits for an in-flight renewal and checks its new fencing generation', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api', workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7, generation: 1, leaseDurationMs: 600,
  };
  let requestHook;
  let durableGeneration = 1;
  let completeRenewal;
  let reportRenewalStarted;
  const renewalStarted = new Promise((resolve) => { reportRenewalStarted = resolve; });
  const renewalResult = new Promise((resolve) => { completeRenewal = resolve; });
  const checkedGenerations = [];
  const app = {
    addHook(name, hook) { assert.equal(name, 'onRequest'); requestHook = hook; },
    async listen() {},
  };
  const startup = listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4403, close: async () => {},
    runtimeLease: lease,
    runtimeLeaseProvider: {
      async assertCurrent(candidate) {
        checkedGenerations.push(candidate.generation);
        return candidate.generation === durableGeneration;
      },
      async renew(prior) {
        reportRenewalStarted();
        return renewalResult;
      },
    },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 600,
  });
  assert.equal(await startup, true);
  await renewalStarted;
  let statusCode;
  const reply = {
    code(value) { statusCode = value; return this; },
    header() { return this; },
    send() { return this; },
  };
  const request = requestHook({}, reply);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 150));
  durableGeneration = 2;
  completeRenewal({ ...lease, generation: 2 });
  await request;
  assert.equal(statusCode, undefined, 'a request overlapping renewal remains admissible after checking the replacement token');
  assert.ok(checkedGenerations.includes(2), 'the guard validates the newest fencing generation');
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
});

test('production API stops and closes resources when its agency lease cannot be renewed', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  };
  let closeCalls = 0;
  let lost = false;
  let closed;
  const closeWait = new Promise((resolve) => { closed = resolve; });
  const start = listenWithProductionShutdownHandlers({
    processRef,
    app: { addHook() {}, async listen() {} },
    host: '127.0.0.1',
    port: 4400,
    close: async () => { closeCalls += 1; closed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: { async assertCurrent() { return true; }, async renew() { throw new Error('synthetic control plane unavailable'); } },
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 600,
    onLeaseLost: () => { lost = true; },
  });
  assert.equal(await start, true);
  await closeWait;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lost, true);
  assert.equal(closeCalls, 1);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('production API stops if a renewed lease changes its deployment generation', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  };
  let closeCalls = 0;
  let lost = false;
  let closed;
  const closeWait = new Promise((resolve) => { closed = resolve; });
  const startup = listenWithProductionShutdownHandlers({
    processRef,
    app: { addHook() {}, async listen() {} },
    host: '127.0.0.1',
    port: 4400,
    close: async () => { closeCalls += 1; closed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: { async assertCurrent() { return true; }, async renew(prior) { return { ...prior, generation: prior.generation + 1, deploymentGeneration: 8 }; } },
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 600,
    onLeaseLost: () => { lost = true; },
  });
  assert.equal(await startup, true);
  await closeWait;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lost, true);
  assert.equal(closeCalls, 1);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('production API rejects requests after its local agency lease deadline', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  };
  let requestHook;
  let now = 0;
  const app = {
    addHook(name, hook) { assert.equal(name, 'onRequest'); requestHook = hook; },
    async listen() {},
  };
  const start = listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4400, close: async () => {},
    runtimeLease: lease,
    runtimeLeaseProvider: { async assertCurrent() { return true; }, async renew(prior) { return { ...prior, generation: prior.generation + 1 }; } },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 600, monotonicNow: () => now,
  });
  assert.equal(await start, true);
  let statusCode;
  let cacheControl;
  let body;
  const reply = {
    code(value) { statusCode = value; return this; },
    header(name, value) { if (name === 'cache-control') cacheControl = value; return this; },
    send(value) { body = value; return value; },
  };
  await requestHook({}, reply);
  assert.equal(statusCode, undefined, 'valid lease continues through the normal request pipeline');
  now = 601;
  await requestHook({}, reply);
  assert.equal(statusCode, 503);
  assert.equal(cacheControl, 'no-store');
  assert.deepEqual(body, { error: 'service_unavailable' });
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
});

test('request-triggered lease loss waits for the 503 response to finish before closing the app', async () => {
  const processRef = new EventEmitter();
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api', workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7, generation: 1, leaseDurationMs: 600,
  };
  let requestHook;
  let closeCalls = 0;
  let lost = false;
  let notifyClosed;
  const closed = new Promise((resolve) => { notifyClosed = resolve; });
  const app = {
    addHook(name, hook) { assert.equal(name, 'onRequest'); requestHook = hook; },
    async listen() {},
  };
  await listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4402,
    close: async () => { closeCalls += 1; notifyClosed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: { async assertCurrent() { return false; }, async renew(prior) { return { ...prior, generation: prior.generation + 1 }; } },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 600,
    onLeaseLost() { lost = true; },
  });
  const raw = new EventEmitter();
  let statusCode;
  let body;
  const reply = {
    raw,
    code(value) { statusCode = value; return this; },
    header() { return this; },
    send(value) { body = value; return value; },
  };
  await requestHook({}, reply);
  assert.equal(statusCode, 503);
  assert.deepEqual(body, { error: 'service_unavailable' });
  assert.equal(lost, true);
  assert.equal(closeCalls, 0, 'the app remains available long enough to finish the no-store response');
  raw.emit('finish');
  await closed;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closeCalls, 1);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('lease revocation rejects new requests but drains an already-running request before closing the app', async () => {
  const processRef = new EventEmitter();
  const app = Fastify();
  app.get('/slow', async () => {
    routeEntered();
    await routeGate;
    return { ok: true };
  });
  app.listen = async () => {};
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api', workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7, generation: 1, leaseDurationMs: 3000,
  };
  let current = true;
  let closeCalls = 0;
  let notifyClosed;
  const closed = new Promise((resolve) => { notifyClosed = resolve; });
  let notifyRouteEntered;
  const routeHasEntered = new Promise((resolve) => { notifyRouteEntered = resolve; });
  let releaseRoute;
  const routeGate = new Promise((resolve) => { releaseRoute = resolve; });
  const routeEntered = () => notifyRouteEntered();

  assert.equal(await listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4403,
    close: async () => { closeCalls += 1; await app.close(); notifyClosed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: {
      async assertCurrent() { return current; },
      async renew(prior) { return { ...prior, generation: prior.generation + 1 }; },
    },
    heartbeatIntervalMs: 1000, initialRemainingLeaseMs: 3000,
  }), true);

  const inFlight = app.inject({ method: 'GET', url: '/slow' });
  await routeHasEntered;
  current = false;
  const rejected = await app.inject({ method: 'GET', url: '/slow' });
  assert.equal(rejected.statusCode, 503);
  assert.equal(rejected.headers['cache-control'], 'no-store');
  assert.deepEqual(rejected.json(), { error: 'service_unavailable' });
  assert.equal(closeCalls, 0, 'the in-flight route keeps the prepared application open');

  releaseRoute();
  const completed = await inFlight;
  assert.equal(completed.statusCode, 200);
  assert.deepEqual(completed.json(), { ok: true });
  await closed;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closeCalls, 1);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

test('production API lease hook protects Fastify routes registered before the listener starts', async () => {
  const processRef = new EventEmitter();
  const app = Fastify();
  app.get('/synthetic', async () => ({ ok: true }));
  app.listen = async () => {};
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  };
  let now = 0;
  let leaseIsCurrent = true;
  const startup = listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4400, close: () => app.close(),
    runtimeLease: lease,
    runtimeLeaseProvider: {
      async assertCurrent() { return leaseIsCurrent; },
      async renew(prior) { return { ...prior, generation: prior.generation + 1 }; },
    },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 600, monotonicNow: () => now,
  });
  assert.equal(await startup, true);
  const accepted = await app.inject({ method: 'GET', url: '/synthetic' });
  assert.equal(accepted.statusCode, 200);
  leaseIsCurrent = false;
  const denied = await app.inject({ method: 'GET', url: '/synthetic' });
  assert.equal(denied.statusCode, 503);
  assert.equal(denied.headers['cache-control'], 'no-store');
  assert.deepEqual(denied.json(), { error: 'service_unavailable' });
  processRef.emit('SIGTERM');
  await new Promise((resolve) => setImmediate(resolve));
});

test('revoked API returns 503 and closes; a replacement process serves only with a fresh lease', async () => {
  const leaseFor = (leaseId) => ({
    leaseId,
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  });
  const firstLease = leaseFor('a1111111-1111-4111-8111-111111111111');
  const replacementLease = leaseFor('a2222222-2222-4222-8222-222222222222');
  let activeLeaseId = firstLease.leaseId;
  let agencyRuntimeActive = true;
  const runtimeLeaseProvider = {
    async assertCurrent(lease) {
      return agencyRuntimeActive && lease.leaseId === activeLeaseId;
    },
    async renew(lease) {
      if (!agencyRuntimeActive || lease.leaseId !== activeLeaseId) throw new Error('synthetic lease revoked');
      return { ...lease, generation: lease.generation + 1 };
    },
  };

  const firstProcess = new EventEmitter();
  const firstApp = Fastify();
  firstApp.get('/synthetic', async () => ({ process: 'first' }));
  firstApp.listen = async () => {};
  let firstCloseCalls = 0;
  let firstLeaseLost = false;
  let firstClosed;
  const firstClosedPromise = new Promise((resolve) => { firstClosed = resolve; });
  assert.equal(await listenWithProductionShutdownHandlers({
    processRef: firstProcess,
    app: firstApp,
    host: '127.0.0.1',
    port: 4400,
    close: async () => { firstCloseCalls += 1; await firstApp.close(); firstClosed(); },
    runtimeLease: firstLease,
    runtimeLeaseProvider,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 600,
    onLeaseLost: () => { firstLeaseLost = true; },
  }), true);
  assert.equal((await firstApp.inject({ method: 'GET', url: '/synthetic' })).statusCode, 200);

  agencyRuntimeActive = false;
  const rejectedAfterCutoff = await firstApp.inject({ method: 'GET', url: '/synthetic' });
  assert.equal(rejectedAfterCutoff.statusCode, 503);
  assert.equal(rejectedAfterCutoff.headers['cache-control'], 'no-store');
  assert.deepEqual(rejectedAfterCutoff.json(), { error: 'service_unavailable' });
  await firstClosedPromise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(firstLeaseLost, true);
  assert.equal(firstCloseCalls, 1);
  assert.equal(firstProcess.listenerCount('SIGTERM'), 0);

  agencyRuntimeActive = true;
  activeLeaseId = replacementLease.leaseId;
  const replacementProcess = new EventEmitter();
  const replacementApp = Fastify();
  replacementApp.get('/synthetic', async () => ({ process: 'replacement' }));
  replacementApp.listen = async () => {};
  let replacementCloseCalls = 0;
  let replacementClosed;
  const replacementClosedPromise = new Promise((resolve) => { replacementClosed = resolve; });
  assert.equal(await listenWithProductionShutdownHandlers({
    processRef: replacementProcess,
    app: replacementApp,
    host: '127.0.0.1',
    port: 4401,
    close: async () => { replacementCloseCalls += 1; await replacementApp.close(); replacementClosed(); },
    runtimeLease: replacementLease,
    runtimeLeaseProvider,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: 600,
  }), true);
  const acceptedAfterFreshLease = await replacementApp.inject({ method: 'GET', url: '/synthetic' });
  assert.equal(acceptedAfterFreshLease.statusCode, 200);
  assert.deepEqual(acceptedAfterFreshLease.json(), { process: 'replacement' });
  replacementProcess.emit('SIGTERM');
  await replacementClosedPromise;
  assert.equal(replacementCloseCalls, 1);
  assert.equal(replacementProcess.listenerCount('SIGTERM'), 0);
});

test('production API fails closed when the control plane cannot confirm a lease within the request bound', async () => {
  const processRef = new EventEmitter();
  let requestHook;
  let closeCalls = 0;
  let lost = false;
  let closed;
  const closeWait = new Promise((resolve) => { closed = resolve; });
  const app = {
    addHook(_name, hook) { requestHook = hook; },
    async listen() {},
  };
  const lease = {
    leaseId: 'a1111111-1111-4111-8111-111111111111',
    agencyId: 'b1111111-1111-4111-8111-111111111111',
    deploymentId: 'c1111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: 'd1111111-1111-4111-8111-111111111111',
    deploymentGeneration: 7,
    generation: 1,
    leaseDurationMs: 600,
  };
  const startup = listenWithProductionShutdownHandlers({
    processRef, app, host: '127.0.0.1', port: 4400,
    close: async () => { closeCalls += 1; closed(); },
    runtimeLease: lease,
    runtimeLeaseProvider: {
      async assertCurrent() { return new Promise(() => {}); },
      async renew(prior) { return { ...prior, generation: prior.generation + 1 }; },
    },
    heartbeatIntervalMs: 100, initialRemainingLeaseMs: 600,
    onLeaseLost: () => { lost = true; },
  });
  assert.equal(await startup, true);
  let statusCode;
  const reply = {
    code(value) { statusCode = value; return this; },
    header() { return this; },
    send(value) { return value; },
  };
  await requestHook({}, reply);
  await closeWait;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(statusCode, 503);
  assert.equal(lost, true);
  assert.equal(closeCalls, 1);
  assert.equal(processRef.listenerCount('SIGTERM'), 0);
});

