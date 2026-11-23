import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import { createBackupArtifactCatalogAdapter } from '../db/backup-catalog.js';
import { encryptBackupArtifact } from '../db/backup-envelope.js';
import { parseBackupEncryptionKeyRing } from '../db/backup-keyring.js';
import { createAgencyScopedBackupRestoreTarget, createDisposableBackupRestoreTarget, runBackupRestoreWorker } from '../db/backup-restore-worker.js';
import { createBackupRestoreSessionLedgerAdapter } from '../db/backup-restore-session-ledger.js';

const NOW = Date.parse('2026-10-29T12:00:00.000Z');
const artifactId = '00000000-0000-4000-8000-000000000201';
const fingerprint = (value) => createHash('sha256').update(value).digest('hex');

function createMemoryRestoreSessionLedger({ onRegister } = {}) {
  const records = new Map();
  return createBackupRestoreSessionLedgerAdapter({
    async registerIntent(record) {
      const prior = records.get(record.sessionId);
      if (prior && JSON.stringify(prior.intent) !== JSON.stringify(record)) return false;
      if (!prior) records.set(record.sessionId, { intent: record, sessionHandle: null, removedAt: null });
      onRegister?.(record);
      return true;
    },
    async markPrepared({ sessionId, sessionHandle }) {
      const record = records.get(sessionId);
      if (!record || record.removedAt) return false;
      if (record.sessionHandle && record.sessionHandle !== sessionHandle) return false;
      record.sessionHandle = sessionHandle;
      return true;
    },
    async listExpired({ agencyId, databaseResourceId, now, limit }) {
      return [...records.values()].filter((record) => !record.removedAt
        && record.intent.agencyId === agencyId && record.intent.databaseResourceId === databaseResourceId
        && Date.parse(record.intent.expiresAt) <= Date.parse(now)).slice(0, limit).map((record) => ({
        ...record.intent, sessionHandle: record.sessionHandle,
      }));
    },
    async markRemoved({ sessionId, removedAt }) {
      const record = records.get(sessionId);
      if (!record) return false;
      record.removedAt ??= removedAt;
      return true;
    },
  });
}

function fixture({ status = 'available', corrupt = false, envelopeKeyId = 'backup-v2', alterCatalogArtifact } = {}) {
  const keyBytes = { 'backup-v2': randomBytes(32), 'backup-v1': randomBytes(32) };
  const keyRing = parseBackupEncryptionKeyRing(JSON.stringify({
    activeKeyId: 'backup-v2', keys: Object.fromEntries(Object.entries(keyBytes).map(([id, key]) => [id, key.toString('base64url')])),
  }));
  const dump = Buffer.from('synthetic pg dump content');
  const envelope = encryptBackupArtifact(dump, { keyId: envelopeKeyId, key: keyBytes[envelopeKeyId] });
  const sha256 = fingerprint(envelope);
  const metadata = {
    artifactId, keyId: 'backup-v2', createdAt: new Date(NOW - 1000).toISOString(),
    retentionUntil: new Date(NOW + 60_000).toISOString(), byteSize: envelope.length, sha256,
  };
  const version = 'object-version-restore';
  const catalogArtifact = {
    id: artifactId, keyId: metadata.keyId, status, createdAt: metadata.createdAt,
    retentionUntil: metadata.retentionUntil, byteSize: metadata.byteSize,
    sha256: corrupt ? 'f'.repeat(64) : metadata.sha256, objectVersion: version,
  };
  alterCatalogArtifact?.(catalogArtifact);
  const catalog = createBackupArtifactCatalogAdapter({
    async readSnapshot() {
      return {
        snapshotId: '00000000-0000-4000-8000-000000000202', revision: 2,
        capturedAt: new Date(NOW).toISOString(), complete: true, writerSetComplete: true,
        writers: [{ id: 'backup-writer', status: 'stopped', activeKeyId: 'backup-v2', observedAt: new Date(NOW).toISOString() }],
        artifacts: [catalogArtifact],
      };
    },
    async compareAndSwapSnapshot() { return false; },
  });
  const storage = createBackupArtifactStorageAdapter({
    async read() { return { body: Buffer.from(envelope), metadata, version }; },
    async putIfAbsent() { return false; },
    async removeIfUnchanged({ objectVersion, sha256: digest }) { return { deleted: false, objectVersion, sha256: digest }; },
    async inspectVersion({ objectVersion, sha256: digest }) { return { status: 'present', objectVersion, sha256: digest }; },
  });
  dump.fill(0);
  return { catalog, storage, keyRing, envelope };
}

test('restore worker authenticates and verifies a catalogued backup before using disposable target', async () => {
  const { catalog, storage, keyRing, envelope } = fixture();
  let receivedDump;
  let verifiedRestore;
  const target = createDisposableBackupRestoreTarget({
    async restore({ artifactId: requestedId, dump }) {
      assert.equal(requestedId, artifactId);
      receivedDump = dump;
      return 'scratch-restore-1';
    },
    async verify({ restoreHandle }) {
      verifiedRestore = restoreHandle;
      return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 83, rowCount: 301 };
    },
  });
  const result = await runBackupRestoreWorker({ artifactId, storage, catalog, keyRing, target });
  assert.deepEqual(result, {
    artifactId, objectVersion: 'object-version-restore', sha256: fingerprint(envelope),
    tableCount: 83, rowCount: 301, schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), restored: true,
  });
  assert.equal(verifiedRestore, 'scratch-restore-1');
  assert.equal(receivedDump.every((byte) => byte === 0), true, 'decrypted bytes are cleared when restore finishes');
});

test('restore worker refuses deleted, mismatched, unbranded, or non-disposable target configurations', async () => {
  const deleted = fixture({ status: 'deleted' });
  const target = createDisposableBackupRestoreTarget({ async restore() { return 'scratch-restore'; }, async verify() {
    return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 1 };
  } });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...deleted, target }), /restore worker target or artifact/);
  const mismatch = fixture({ corrupt: true });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...mismatch, target }), /restore worker target or artifact/);
  const valid = fixture();
  await assert.rejects(runBackupRestoreWorker({
    artifactId, ...valid,
    target: { kind: 'disposable-backup-restore-target', async restore() { return 'scratch'; }, async verify() { return {}; } },
  }), /restore worker target or artifact/);
  assert.throws(() => createDisposableBackupRestoreTarget({
    scope: 'production', async restore() { return 'production-db'; }, async verify() { return {}; },
  }), /restore worker target or artifact/);
});

test('restore worker rejects a key identifier that differs between authenticated envelope and metadata', async () => {
  const mismatched = fixture({ envelopeKeyId: 'backup-v1' });
  let targetCalled = false;
  const target = createDisposableBackupRestoreTarget({
    async restore() { targetCalled = true; return 'scratch'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 1 }; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...mismatched, target }), /restore worker target or artifact/);
  assert.equal(targetCalled, false, 'no decrypted bytes reach the disposable restore target');
});

test('restore worker binds every catalog metadata field to the object before using its target', async () => {
  const alterCatalogArtifact = [
    (artifact) => { artifact.keyId = 'backup-v1'; },
    (artifact) => { artifact.createdAt = new Date(NOW - 2_000).toISOString(); },
    (artifact) => { artifact.retentionUntil = new Date(NOW + 120_000).toISOString(); },
    (artifact) => { artifact.byteSize += 1; },
    (artifact) => { artifact.sha256 = 'c'.repeat(64); },
    (artifact) => { artifact.objectVersion = 'different-object-version'; },
  ];
  for (const alter of alterCatalogArtifact) {
    const mismatched = fixture({ alterCatalogArtifact: alter });
    let targetCalled = false;
    const target = createDisposableBackupRestoreTarget({
      async restore() { targetCalled = true; return 'scratch'; },
      async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 1 }; },
    });
    await assert.rejects(runBackupRestoreWorker({ artifactId, ...mismatched, target }), /restore worker target or artifact/);
    assert.equal(targetCalled, false, 'a mismatched catalog row never reaches the restore target');
  }
});

test('restore worker rejects bad verification summaries and sanitizes restore adapter errors', async () => {
  const valid = fixture();
  const badTarget = createDisposableBackupRestoreTarget({
    async restore() { return 'scratch-restore-2'; },
    async verify() { return { schemaFingerprint: 'bad', recordFingerprint: 'b'.repeat(64), tableCount: 83, rowCount: 301 }; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...valid, target: badTarget }), /restore worker target or artifact/);
  const failing = createDisposableBackupRestoreTarget({
    async restore() { throw new Error('postgres://secret@customer-db'); },
    async verify() { return {}; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...fixture(), target: failing }), (error) => {
    assert.match(error.message, /restore worker target or artifact/);
    assert.doesNotMatch(error.message, /secret|customer-db/);
    return true;
  });
});

test('restore worker checks the fence before passing decrypted bytes to its disposable target', async () => {
  let restored = false;
  const target = createDisposableBackupRestoreTarget({
    async restore() { restored = true; return 'scratch-fenced'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
  });
  await assert.rejects(runBackupRestoreWorker({
    artifactId,
    ...fixture(),
    target,
    fence: {
      async assertCurrent() {},
      async commit() { throw new Error('stale fencing generation'); },
    },
  }), /target or artifact is invalid/);
  assert.equal(restored, false);
});

test('restore worker pins dedicated targets to the requested agency database resource', async () => {
  const { catalog, storage, keyRing } = fixture();
  const scope = { agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', databaseResourceId: 'database-agency-a' };
  let called = false;
  let cleaned = false;
  const sessionLedger = createMemoryRestoreSessionLedger();
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare({ sessionId }) { return sessionId; },
    async restore() { called = true; return 'scratch-scoped'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup({ sessionId, sessionHandle }) { assert.ok(sessionId); assert.equal(sessionHandle, sessionId); cleaned = true; return { removed: true }; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, catalog, storage, keyRing, target, sessionLedger, sessionTtlMs: 60_000 }), /restore worker target or artifact/);
  await assert.rejects(runBackupRestoreWorker({
    artifactId, catalog, storage, keyRing, target, sessionLedger, sessionTtlMs: 60_000,
    scope: { ...scope, agencyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
  }), /restore worker target or artifact/);
  assert.equal(called, false);
  const result = await runBackupRestoreWorker({ artifactId, catalog, storage, keyRing, target, scope, sessionLedger, sessionTtlMs: 60_000 });
  assert.equal(result.restored, true);
  assert.equal(cleaned, true);
});

test('agency restore target cleanup runs after restore failure and failed cleanup blocks completion', async () => {
  const scope = { agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', databaseResourceId: 'database-agency-a' };
  let cleanupCalls = 0;
  const sessionLedger = createMemoryRestoreSessionLedger();
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare({ sessionId }) { return sessionId; },
    async restore() { throw new Error('synthetic restore failure'); },
    async verify() { throw new Error('verify must not run'); },
    async cleanup() { cleanupCalls += 1; return { removed: true }; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...fixture(), target, scope, sessionLedger, sessionTtlMs: 60_000 }), /restore worker target or artifact/);
  assert.equal(cleanupCalls, 1);
  const cleanupFailure = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare({ sessionId }) { return sessionId; },
    async restore() { return 'scratch-restore'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup() { return { removed: false }; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, ...fixture(), target: cleanupFailure, scope, sessionLedger, sessionTtlMs: 60_000 }), /restore worker target or artifact/);
});

test('restore worker propagates cooperative cancellation and clears decrypted bytes', async () => {
  const { catalog, storage, keyRing } = fixture();
  const controller = new AbortController();
  const scope = { agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', databaseResourceId: 'database-agency-a' };
  const sessionLedger = createMemoryRestoreSessionLedger();
  let receivedDump;
  let receivedSignal;
  let cleaned = false;
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare({ sessionId }) { return sessionId; },
    async restore({ dump, signal }) {
      receivedDump = dump;
      receivedSignal = signal;
      controller.abort('test cancellation');
      return 'scratch-cancelled';
    },
    async verify() { throw new Error('verify must not run after cancellation'); },
    async cleanup({ sessionId, sessionHandle }) { cleaned = sessionHandle === sessionId; return { removed: true }; },
  });
  await assert.rejects(runBackupRestoreWorker({ artifactId, catalog, storage, keyRing, target, scope, sessionLedger, sessionTtlMs: 60_000, signal: controller.signal }), (error) => {
    assert.equal(error.code, 'BACKUP_WORKER_INTERRUPTED');
    return true;
  });
  assert.equal(receivedSignal, controller.signal);
  assert.equal(receivedDump.every((byte) => byte === 0), true);
  assert.equal(cleaned, true, 'prepared isolated session is cleaned even after cancellation');
});

test('cancellation immediately after durable intent skips prepare and still reconciles cleanup', async () => {
  const { catalog, storage, keyRing } = fixture();
  const controller = new AbortController();
  const scope = { agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', databaseResourceId: 'database-agency-a' };
  let prepared = false;
  let cleaned = false;
  const sessionLedger = createMemoryRestoreSessionLedger({ onRegister() { controller.abort('cancel concurrently after intent'); } });
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare() { prepared = true; return 'should-not-prepare'; },
    async restore() { throw new Error('restore must not run'); },
    async verify() { throw new Error('verify must not run'); },
    async cleanup({ sessionId, sessionHandle }) { assert.ok(sessionId); assert.equal(sessionHandle, undefined); cleaned = true; return { removed: true }; },
  });
  await assert.rejects(runBackupRestoreWorker({
    artifactId, catalog, storage, keyRing, target, scope, sessionLedger, sessionTtlMs: 60_000, signal: controller.signal,
  }), (error) => error.code === 'BACKUP_WORKER_INTERRUPTED');
  assert.equal(prepared, false);
  assert.equal(cleaned, true);
});

test('cancellation during prepare persists the returned handle before idempotent cleanup', async () => {
  const { catalog, storage, keyRing } = fixture();
  const controller = new AbortController();
  const scope = { agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', databaseResourceId: 'database-agency-a' };
  const sessionLedger = createMemoryRestoreSessionLedger();
  let cleaned = false;
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare({ signal }) { assert.equal(signal, controller.signal); controller.abort('cancel while target prepares'); return 'prepared-before-cancel'; },
    async restore() { throw new Error('restore must not run'); },
    async verify() { throw new Error('verify must not run'); },
    async cleanup({ sessionId, sessionHandle }) { assert.ok(sessionId); assert.equal(sessionHandle, 'prepared-before-cancel'); cleaned = true; return { removed: true }; },
  });
  await assert.rejects(runBackupRestoreWorker({
    artifactId, catalog, storage, keyRing, target, scope, sessionLedger, sessionTtlMs: 60_000, signal: controller.signal,
  }), (error) => error.code === 'BACKUP_WORKER_INTERRUPTED');
  assert.equal(cleaned, true);
});
