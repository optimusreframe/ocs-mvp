import assert from 'node:assert/strict';
import test from 'node:test';
import { createAgencyScopedBackupRestoreTarget } from '../db/backup-restore-worker.js';
import { createBackupRestoreSessionLedgerAdapter } from '../db/backup-restore-session-ledger.js';
import { runBackupRestoreSessionReconcilerWorker } from '../db/backup-restore-session-reconciler-worker.js';
import { createSyntheticTargetProvider, signedTargetLeaseFields } from './backup-restore-target-provider-fixture.js';

const scope = {
  agencyId: '11111111-1111-4111-8111-111111111111',
  deploymentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  databaseResourceId: 'db-agency-a',
};
const artifactId = '44444444-4444-4444-8444-444444444444';
const timestamp = Date.parse('2026-11-04T12:00:00.000Z');

function createLedger(rows = new Map(), { listExpired = undefined } = {}) {
  return createBackupRestoreSessionLedgerAdapter({
    async registerIntent(record) {
      const prior = rows.get(record.sessionId);
      if (prior && JSON.stringify(prior.intent) !== JSON.stringify(record)) return false;
      if (!prior) rows.set(record.sessionId, { intent: record, sessionHandle: null, removedAt: null });
      return true;
    },
    async markPrepared({ sessionId, sessionHandle }) {
      const row = rows.get(sessionId);
      if (!row || row.removedAt) return false;
      row.sessionHandle = sessionHandle;
      return true;
    },
    async listExpired(input) {
      if (listExpired) return listExpired(input);
      return [...rows.values()].filter((row) => !row.removedAt
        && row.intent.agencyId === input.agencyId && row.intent.deploymentId === input.deploymentId
        && row.intent.databaseResourceId === input.databaseResourceId
        && Date.parse(row.intent.expiresAt) <= Date.parse(input.now))
        .slice(0, input.limit)
        .map(({ intent, sessionHandle }) => ({ ...intent, sessionHandle }));
    },
    async markRemoved({ sessionId, removedAt }) {
      const row = rows.get(sessionId);
      if (!row) return false;
      row.removedAt ??= removedAt;
      return true;
    },
  });
}

function createTarget(cleanup) {
  return createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare() { throw new Error('not used'); },
    async restore() { throw new Error('not used'); },
    async verify() { throw new Error('not used'); },
    cleanup,
  });
}

test('reconciler worker drains bounded pages without sleeping and returns safe aggregate counters on shutdown', async () => {
  const rows = new Map();
  const ledger = createLedger(rows);
  const ids = Array.from({ length: 3 }, (_, index) => `33333333-3333-4333-8333-33333333333${index}`);
  for (const sessionId of ids) {
    await ledger.registerIntent({ sessionId, ...scope, artifactId, expiresAt: '2026-11-04T11:59:00.000Z' });
    await ledger.markPrepared({ sessionId, sessionHandle: `scratch-${sessionId}` });
  }
  const controller = new AbortController();
  const output = [];
  let cleanupCalls = 0;
  const target = createTarget(async () => {
    cleanupCalls += 1;
    if (cleanupCalls === 3) controller.abort();
    return { removed: true };
  });
  const result = await runBackupRestoreSessionReconcilerWorker({
    ledger, target, scope, signal: controller.signal, intervalMs: 1_000, batchSize: 2,
    now: () => timestamp, onResult: (event) => output.push(event),
  });
  assert.deepEqual(result, { status: 'stopped', examined: 3, removed: 3 });
  assert.equal(cleanupCalls, 3);
  assert.deepEqual(output.map(({ status, examined, removed }) => ({ status, examined, removed })), [
    { status: 'completed', examined: 2, removed: 2 },
    { status: 'stopped', examined: 1, removed: 1 },
  ]);
  assert.ok(output.every(({ durationMs }) => Number.isSafeInteger(durationMs) && durationMs >= 0));
  assert.ok([...rows.values()].every((row) => row.removedAt));
});

test('shutdown during cleanup finishes that durable acknowledgement and leaves later sessions for next startup', async () => {
  const rows = new Map();
  const ledger = createLedger(rows);
  const ids = [
    '55555555-5555-4555-8555-555555555551',
    '55555555-5555-4555-8555-555555555552',
  ];
  for (const sessionId of ids) {
    await ledger.registerIntent({ sessionId, ...scope, artifactId, expiresAt: '2026-11-04T11:59:00.000Z' });
    await ledger.markPrepared({ sessionId, sessionHandle: `scratch-${sessionId}` });
  }
  const controller = new AbortController();
  let cleanupCalls = 0;
  const target = createTarget(async () => {
    cleanupCalls += 1;
    controller.abort();
    return { removed: true };
  });
  const result = await runBackupRestoreSessionReconcilerWorker({
    ledger, target, scope, signal: controller.signal, intervalMs: 1_000, batchSize: 10,
    now: () => timestamp,
  });
  assert.deepEqual(result, { status: 'stopped', examined: 1, removed: 1 });
  assert.equal(cleanupCalls, 1);
  assert.equal([...rows.values()].filter((row) => row.removedAt).length, 1);
});

test('worker reports allowlisted operational codes without reflecting provider error text', async () => {
  const controller = new AbortController();
  const ledger = createLedger(new Map(), {
    async listExpired() {
      const error = new Error('sensitive database host and credentials');
      error.code = 'ECONNRESET';
      throw error;
    },
  });
  const errors = [];
  const result = await runBackupRestoreSessionReconcilerWorker({
    ledger, target: createTarget(async () => ({ removed: true })), scope, signal: controller.signal,
    now: () => timestamp, onError(event) { errors.push(event); controller.abort(); },
  });
  assert.deepEqual(result, { status: 'stopped', examined: 0, removed: 0 });
  assert.equal(errors.length, 1);
  assert.equal(errors[0].status, 'failed');
  assert.equal(errors[0].code, 'UNSPECIFIED');
  assert.ok(Number.isSafeInteger(errors[0].durationMs) && errors[0].durationMs >= 0);
  assert.equal(JSON.stringify(errors).includes('sensitive'), false);
});

test('worker rejects unbounded polling options and returns immediately when already stopped', async () => {
  const controller = new AbortController();
  controller.abort();
  const ledger = createLedger();
  const target = createTarget(async () => ({ removed: true }));
  assert.deepEqual(await runBackupRestoreSessionReconcilerWorker({ ledger, target, scope, signal: controller.signal }), {
    status: 'stopped', examined: 0, removed: 0,
  });
  await assert.rejects(runBackupRestoreSessionReconcilerWorker({
    ledger, target, scope, signal: new AbortController().signal, batchSize: 501,
  }), /worker configuration is invalid/);
});

test('worker renews its target lease during idle polling and stops cleanly', async () => {
  let renewals = 0;
  const target = createTarget(async () => ({ removed: true }));
  const provider = createSyntheticTargetProvider({ scope,
    async openDedicatedTarget() {
      return {
        databaseResourceId: scope.databaseResourceId, target,
        ...signedTargetLeaseFields(scope, { leaseDurationMs: 1_000, onRenew: () => { renewals += 1; } }),
        async close() {},
      };
    },
  });
  const targetLease = await provider.open({ scope });
  const controller = new AbortController();
  let cycles = 0;
  const result = await runBackupRestoreSessionReconcilerWorker({
    ledger: createLedger(), target: targetLease.target, targetLease, scope, signal: controller.signal,
    intervalMs: 1_000, batchSize: 2, now: () => timestamp,
    onResult() { cycles += 1; if (cycles === 2) controller.abort(); },
  });
  assert.deepEqual(result, { status: 'stopped', examined: 0, removed: 0 });
  assert.equal(cycles, 2);
  assert.ok(renewals >= 2, 'lease is renewed before a second empty cycle and while waiting');
  await targetLease.close();
});
