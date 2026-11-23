import assert from 'node:assert/strict';
import test from 'node:test';
import { assertAgencyScopedBackupRestoreCleanupReceipt, createAgencyScopedBackupRestoreTarget } from '../db/backup-restore-worker.js';
import { createBackupRestoreSessionLedgerAdapter, reconcileExpiredBackupRestoreSessions } from '../db/backup-restore-session-ledger.js';
import { createSyntheticTargetProvider, signedTargetLeaseFields } from './backup-restore-target-provider-fixture.js';

const now = '2026-11-04T12:00:00.000Z';
const scopeA = { agencyId: '11111111-1111-4111-8111-111111111111', deploymentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', databaseResourceId: 'db-agency-a' };
const scopeB = { agencyId: '22222222-2222-4222-8222-222222222222', deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', databaseResourceId: 'db-agency-b' };
const sessionId = '33333333-3333-4333-8333-333333333333';
const artifactId = '44444444-4444-4444-8444-444444444444';

test('cleanup receipt is branded and bound to its artifact, session, and exact agency deployment resource', async () => {
  const target = createAgencyScopedBackupRestoreTarget({
    ...scopeA,
    async prepare() { throw new Error('not used'); }, async restore() { throw new Error('not used'); },
    async verify() { throw new Error('not used'); }, async cleanup() { return { removed: true }; },
  });
  const receipt = await target.cleanup({ artifactId, sessionId });
  assert.deepEqual(receipt, {
    artifactId, sessionId, agencyId: scopeA.agencyId, deploymentId: scopeA.deploymentId,
    databaseResourceId: scopeA.databaseResourceId, removed: true,
  });
  assert.equal(assertAgencyScopedBackupRestoreCleanupReceipt(receipt, { artifactId, sessionId, scope: scopeA }), true);
  assert.throws(() => assertAgencyScopedBackupRestoreCleanupReceipt({ ...receipt }, { artifactId, sessionId, scope: scopeA }), /worker target or artifact/);
  assert.throws(() => assertAgencyScopedBackupRestoreCleanupReceipt(receipt, { artifactId, sessionId: scopeA.agencyId, scope: scopeA }), /worker target or artifact/);
  assert.throws(() => assertAgencyScopedBackupRestoreCleanupReceipt(receipt, { artifactId, sessionId, scope: scopeB }), /worker target or artifact/);
});

function createPersistentFakeLedger(records, { failFirstRemoval = false } = {}) {
  let failures = failFirstRemoval ? 1 : 0;
  return createBackupRestoreSessionLedgerAdapter({
    async registerIntent(record) {
      const prior = records.get(record.sessionId);
      if (prior && JSON.stringify(prior.intent) !== JSON.stringify(record)) return false;
      if (!prior) records.set(record.sessionId, { intent: record, sessionHandle: null, removedAt: null });
      return true;
    },
    async markPrepared({ sessionId: id, sessionHandle }) {
      const record = records.get(id);
      if (!record || record.removedAt) return false;
      record.sessionHandle = sessionHandle;
      return true;
    },
    async listExpired({ agencyId, deploymentId, databaseResourceId, now: asOf, limit }) {
      return [...records.values()].filter((record) => !record.removedAt
        && record.intent.agencyId === agencyId && record.intent.deploymentId === deploymentId && record.intent.databaseResourceId === databaseResourceId
        && Date.parse(record.intent.expiresAt) <= Date.parse(asOf)).slice(0, limit).map(({ intent, sessionHandle }) => ({ ...intent, sessionHandle }));
    },
    async markRemoved({ sessionId: id, removedAt }) {
      if (failures > 0) { failures -= 1; return false; }
      const record = records.get(id);
      if (!record) return false;
      record.removedAt ??= removedAt;
      return true;
    },
  });
}

test('expired restore session is recovered after worker restart and cleanup is safe to repeat', async () => {
  const durableRows = new Map();
  const beforeCrash = createPersistentFakeLedger(durableRows);
  await beforeCrash.registerIntent({ sessionId, ...scopeA, artifactId, expiresAt: '2026-11-04T11:59:00.000Z' });
  await beforeCrash.markPrepared({ sessionId, sessionHandle: 'scratch-database-a' });

  // Reconstruct the adapter to model a fresh reconciler process after a worker crash.
  const afterRestart = createPersistentFakeLedger(durableRows, { failFirstRemoval: true });
  const physicallyRemoved = new Set();
  let cleanupAttempts = 0;
  const target = createAgencyScopedBackupRestoreTarget({
    ...scopeA,
    async prepare() { throw new Error('not used by reconciliation'); },
    async restore() { throw new Error('not used by reconciliation'); },
    async verify() { throw new Error('not used by reconciliation'); },
    async cleanup({ sessionId: id }) {
      cleanupAttempts += 1;
      physicallyRemoved.add(id);
      return { removed: true };
    },
  });

  await assert.rejects(reconcileExpiredBackupRestoreSessions({ ledger: afterRestart, target, scope: scopeA, now, limit: 10 }), /session ledger is invalid/);
  assert.equal(physicallyRemoved.has(sessionId), true, 'cleanup happened before the simulated durable acknowledgement failure');
  const recovered = await reconcileExpiredBackupRestoreSessions({ ledger: afterRestart, target, scope: scopeA, now, limit: 10 });
  assert.deepEqual(recovered, { examined: 1, removed: 1 });
  assert.equal(cleanupAttempts, 2, 'the second idempotent cleanup reconciles a lost acknowledgement');
  const replay = await reconcileExpiredBackupRestoreSessions({ ledger: afterRestart, target, scope: scopeA, now, limit: 10 });
  assert.deepEqual(replay, { examined: 0, removed: 0 });
});

test('reconciler is agency/resource scoped and rejects malformed or unbounded requests', async () => {
  const rows = new Map();
  const ledger = createPersistentFakeLedger(rows);
  await ledger.registerIntent({ sessionId, ...scopeA, artifactId, expiresAt: '2026-11-04T11:59:00.000Z' });
  let cleanupCalls = 0;
  const target = createAgencyScopedBackupRestoreTarget({
    ...scopeB,
    async prepare() { return sessionId; }, async restore() { return 'scratch'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup() { cleanupCalls += 1; return { removed: true }; },
  });
  const empty = await reconcileExpiredBackupRestoreSessions({ ledger, target, scope: scopeB, now, limit: 10 });
  assert.deepEqual(empty, { examined: 0, removed: 0 });
  assert.equal(cleanupCalls, 0);
  await assert.rejects(reconcileExpiredBackupRestoreSessions({ ledger, target, scope: scopeB, now, limit: 501 }), /session ledger is invalid/);
  await assert.rejects(reconcileExpiredBackupRestoreSessions({ ledger: {}, target, scope: scopeB, now, limit: 10 }), /session ledger is invalid/);
});

test('expired target lease after physical cleanup leaves the ledger pending for safe replay', async () => {
  const durableRows = new Map();
  const ledger = createPersistentFakeLedger(durableRows);
  await ledger.registerIntent({ sessionId, ...scopeA, artifactId, expiresAt: '2026-11-04T11:59:00.000Z' });
  await ledger.markPrepared({ sessionId, sessionHandle: 'scratch-database-a' });
  let clock = 0;
  let cleanupCalls = 0;
  const physicallyRemoved = new Set();
  const target = createAgencyScopedBackupRestoreTarget({
    ...scopeA,
    async prepare() { throw new Error('not used'); }, async restore() { throw new Error('not used'); },
    async verify() { throw new Error('not used'); },
    async cleanup({ sessionId: currentSessionId }) {
      cleanupCalls += 1;
      physicallyRemoved.add(currentSessionId);
      if (cleanupCalls === 1) clock = 1_001;
      return { removed: true };
    },
  });
  const provider = createSyntheticTargetProvider({ scope: scopeA,
    monotonicNow: () => clock,
    async openDedicatedTarget() {
      return {
        databaseResourceId: scopeA.databaseResourceId, target,
        ...signedTargetLeaseFields(scopeA, { leaseDurationMs: 1_000 }),
        async close() {},
      };
    },
  });
  const firstLease = await provider.open({ scope: scopeA });
  await assert.rejects(reconcileExpiredBackupRestoreSessions({
    ledger, target: firstLease.target, targetLease: firstLease, scope: scopeA, now, limit: 10,
  }), (error) => error.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST');
  assert.equal(physicallyRemoved.has(sessionId), true);
  assert.equal(durableRows.get(sessionId).removedAt, null, 'expired lease cannot acknowledge cleanup');
  await firstLease.close();

  const replacementLease = await provider.open({ scope: scopeA });
  const replay = await reconcileExpiredBackupRestoreSessions({
    ledger, target: replacementLease.target, targetLease: replacementLease, scope: scopeA, now, limit: 10,
  });
  assert.deepEqual(replay, { examined: 1, removed: 1 });
  assert.equal(cleanupCalls, 2, 'cleanup replay is safe after the lost acknowledgement');
  assert.ok(durableRows.get(sessionId).removedAt);
  await replacementLease.close();
});
