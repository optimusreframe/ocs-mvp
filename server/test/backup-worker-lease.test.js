import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createBackupWorkerLeaseAdapter } from '../db/backup-worker-lease.js';

function memoryCasStore() {
  const records = new Map();
  const locks = new Map();
  let revision = 0;
  function runLocked(jobId, action) {
    const previous = locks.get(jobId) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    locks.set(jobId, previous.then(() => current));
    return previous.then(action).finally(release);
  }
  return {
    async read({ jobId }) {
      const record = records.get(jobId);
      return record ? { body: Buffer.from(record.body), version: record.version, sha256: record.sha256 } : null;
    },
    async writeIfVersion({ jobId, expectedVersion, body, sha256 }) {
      return runLocked(jobId, async () => {
        const current = records.get(jobId);
        if ((current?.version ?? null) !== expectedVersion) return false;
        if (createHash('sha256').update(body).digest('hex') !== sha256) throw new Error('bad hash');
        records.set(jobId, { body: Buffer.from(body), version: `v${++revision}`, sha256 });
        return true;
      });
    },
    async runIfCurrent({ jobId, generation, leaseId, ownerId }, action) {
      return runLocked(jobId, async () => {
        const current = records.get(jobId);
        if (!current) throw new Error('stale fence');
        const record = JSON.parse(current.body.toString('utf8'));
        if (record.generation !== generation || record.leaseId !== leaseId || record.ownerId !== ownerId) throw new Error('stale fence');
        return action();
      });
    },
  };
}

test('lease adapter refuses stores without an atomic operation guard', () => {
  assert.throws(() => createBackupWorkerLeaseAdapter({ store: {
    async read() { return null; },
    async writeIfVersion() { return true; },
  } }), /lease adapter is invalid/);
});

test('backup lease adapter requires an explicit bounded TTL and heartbeat interval', () => {
  const store = memoryCasStore();
  assert.throws(() => createBackupWorkerLeaseAdapter({ store }), /lease adapter is invalid/);
  assert.throws(() => createBackupWorkerLeaseAdapter({ store, leaseMs: 900, heartbeatMs: 301 }), /lease adapter is invalid/);
  assert.throws(() => createBackupWorkerLeaseAdapter({ store, leaseMs: 300_001, heartbeatMs: 100 }), /lease adapter is invalid/);
  assert.doesNotThrow(() => createBackupWorkerLeaseAdapter({ store, leaseMs: 900, heartbeatMs: 300 }));
});

test('lease serializes workers and releases while preserving monotonic generation', async () => {
  const adapter = createBackupWorkerLeaseAdapter({ store: memoryCasStore(), leaseMs: 30_000, heartbeatMs: 10_000, ownerId: randomUUID });
  let release;
  let entered;
  const didEnter = new Promise((resolve) => { entered = resolve; });
  const blocked = new Promise((resolve) => { release = resolve; });
  const first = adapter.runExclusive({ jobId: 'backup-daily', mode: 'backup' }, async (fence) => {
    assert.equal(fence.generation, 1);
    entered();
    await blocked;
    await fence.assertCurrent();
    return 'done';
  });
  await didEnter;
  assert.equal(await adapter.runExclusive({ jobId: 'backup-daily', mode: 'backup' }, async () => 'duplicate'), null);
  release();
  assert.equal(await first, 'done');
  assert.equal(await adapter.runExclusive({ jobId: 'backup-daily', mode: 'backup' }, async (fence) => fence.generation), 2);
});

test('expired lease can be recovered and old worker is fenced after takeover', async () => {
  const store = memoryCasStore();
  let time = 1_000;
  const adapter = createBackupWorkerLeaseAdapter({ store, leaseMs: 300, heartbeatMs: 100, now: () => time, ownerId: randomUUID });
  let release;
  let entered;
  const didEnter = new Promise((resolve) => { entered = resolve; });
  const blocked = new Promise((resolve) => { release = resolve; });
  let staleFence;
  const oldWorker = adapter.runExclusive({ jobId: 'restore-manual', mode: 'restore' }, async (fence) => {
    staleFence = fence;
    entered();
    await blocked;
    return 'old';
  });
  await didEnter;
  time += 301;
  const generation = await adapter.runExclusive({ jobId: 'restore-manual', mode: 'restore' }, async (fence) => {
    assert.equal(fence.generation, 2);
    return fence.generation;
  });
  assert.equal(generation, 2);
  await assert.rejects(staleFence.assertCurrent(), /lease adapter is invalid/);
  let staleMutationRan = false;
  await assert.rejects(staleFence.commit(async () => { staleMutationRan = true; }), /lease adapter is invalid/);
  assert.equal(staleMutationRan, false, 'stale generation cannot enter an atomic fenced mutation');
  release();
  await assert.rejects(oldWorker, /lease adapter is invalid/);
});

test('lease expires at its exact deadline and can be taken over', async () => {
  const store = memoryCasStore();
  let time = 2_000;
  const adapter = createBackupWorkerLeaseAdapter({ store, leaseMs: 300, heartbeatMs: 100, now: () => time, ownerId: randomUUID });
  let release;
  let entered;
  const didEnter = new Promise((resolve) => { entered = resolve; });
  const blocked = new Promise((resolve) => { release = resolve; });
  const oldWorker = adapter.runExclusive({ jobId: 'backup-deadline', mode: 'backup' }, async () => {
    entered();
    await blocked;
  });
  await didEnter;
  time = 2_300;
  assert.equal(await adapter.runExclusive({ jobId: 'backup-deadline', mode: 'backup' }, async (fence) => fence.generation), 2);
  release();
  await assert.rejects(oldWorker, /lease adapter is invalid/);
});

test('unsafe lease expiry arithmetic fails before persisting a lease', async () => {
  const base = memoryCasStore();
  let writes = 0;
  const store = {
    read: (...args) => base.read(...args),
    runIfCurrent: (...args) => base.runIfCurrent(...args),
    async writeIfVersion(...args) {
      writes += 1;
      return base.writeIfVersion(...args);
    },
  };
  const adapter = createBackupWorkerLeaseAdapter({
    store,
    leaseMs: 300,
    heartbeatMs: 100,
    now: () => Number.MAX_SAFE_INTEGER - 100,
    ownerId: randomUUID,
  });
  await assert.rejects(adapter.runExclusive({ jobId: 'backup-clock-range', mode: 'backup' }, async () => true), /lease adapter is invalid/);
  assert.equal(writes, 0, 'invalid expiresAt arithmetic must not create a durable lease record');

  const heartbeatBase = memoryCasStore();
  let heartbeatWrites = 0;
  let time = 10_000;
  const heartbeatStore = {
    read: (...args) => heartbeatBase.read(...args),
    runIfCurrent: (...args) => heartbeatBase.runIfCurrent(...args),
    async writeIfVersion(...args) {
      heartbeatWrites += 1;
      return heartbeatBase.writeIfVersion(...args);
    },
  };
  const heartbeatAdapter = createBackupWorkerLeaseAdapter({ store: heartbeatStore, leaseMs: 300, heartbeatMs: 100, now: () => time, ownerId: randomUUID });
  await heartbeatAdapter.runExclusive({ jobId: 'backup-clock-heartbeat', mode: 'backup' }, async (fence) => {
    time = Number.MAX_SAFE_INTEGER - 100;
    await assert.rejects(fence.heartbeat(), /lease adapter is invalid/);
    time = 10_001;
    await fence.assertCurrent();
  });
  assert.equal(heartbeatWrites, 2, 'failed renewal must not persist; only acquire and release write');
});

test('fenced commit is linearized against an expired lease takeover', async () => {
  const store = memoryCasStore();
  let time = 10_000;
  const adapter = createBackupWorkerLeaseAdapter({ store, leaseMs: 300, heartbeatMs: 100, now: () => time, ownerId: randomUUID });
  let releaseMutation;
  let enteredMutation;
  const mutationEntered = new Promise((resolve) => { enteredMutation = resolve; });
  const mutationGate = new Promise((resolve) => { releaseMutation = resolve; });
  const order = [];
  const first = adapter.runExclusive({ jobId: 'backup-atomic', mode: 'backup' }, async (fence) => {
    await fence.commit(async () => {
      order.push('mutation-entered-under-fence');
      enteredMutation();
      await mutationGate;
      order.push('mutation-committed');
    });
  });
  await mutationEntered;
  time += 301;
  let takeoverEntered = false;
  const second = adapter.runExclusive({ jobId: 'backup-atomic', mode: 'backup' }, async (fence) => {
    takeoverEntered = true;
    order.push(`takeover-${fence.generation}`);
    return fence.generation;
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(takeoverEntered, false, 'lease generation cannot advance while a fenced mutation owns the serialization lock');
  releaseMutation();
  await assert.rejects(first, /lease adapter is invalid/);
  assert.equal(await second, 2);
  assert.deepEqual(order, ['mutation-entered-under-fence', 'mutation-committed', 'takeover-2']);
});

test('heartbeat renews a long operation and malformed lease records fail closed', async () => {
  const store = memoryCasStore();
  const adapter = createBackupWorkerLeaseAdapter({ store, leaseMs: 300, heartbeatMs: 100, ownerId: randomUUID });
  const result = await adapter.runExclusive({ jobId: 'retention-daily', mode: 'retention' }, async (fence) => {
    await new Promise((resolve) => setTimeout(resolve, 380));
    await fence.assertCurrent();
    return true;
  });
  assert.equal(result, true);
  const corrupt = {
    async read() { return { body: Buffer.from('{"jobId":"retention-daily","generation":1,"leaseId":null,"ownerId":null,"expiresAt":0}'), version: 'v1', sha256: '0'.repeat(64) }; },
    async writeIfVersion() { return true; },
    async runIfCurrent(_token, action) { return action(); },
  };
  const guarded = createBackupWorkerLeaseAdapter({ store: corrupt, leaseMs: 900, heartbeatMs: 300 });
  await assert.rejects(guarded.runExclusive({ jobId: 'retention-daily', mode: 'retention' }, async () => true), /lease adapter is invalid/);
});
