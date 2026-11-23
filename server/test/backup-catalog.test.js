import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import {
  applyBackupArtifactCatalogEvent,
  createBackupArtifactCatalogAdapter,
  issueBackupKeyRetirementEvidence,
  persistBackupArtifactCatalogEvent,
  planBackupArtifactRetention,
} from '../db/backup-catalog.js';
import { parseBackupEncryptionKeyRing, assertBackupEncryptionKeyRingTransition } from '../db/backup-keyring.js';

const NOW = Date.parse('2026-10-29T12:00:00.000Z');
const at = (offsetMs) => new Date(NOW + offsetMs).toISOString();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const catalog = (snapshot) => createBackupArtifactCatalogAdapter({
  async readSnapshot() { return snapshot; },
  async compareAndSwapSnapshot() { return true; },
});
const catalogFailure = () => createBackupArtifactCatalogAdapter({
  async readSnapshot() { throw new Error('private object path'); },
  async compareAndSwapSnapshot() { return true; },
});

function snapshot(overrides = {}) {
  return {
    snapshotId: id(1), revision: 8, capturedAt: at(-1000), complete: true, writerSetComplete: true,
    writers: [{ id: 'worker-a', status: 'active', activeKeyId: 'backup-v2', observedAt: at(-2000) }],
    artifacts: [
      { id: id(2), keyId: 'backup-v1', status: 'deleted', createdAt: at(-86_400_000), retentionUntil: at(-3600_000), byteSize: 1024, sha256: 'a'.repeat(64), objectVersion: 'version-old' },
      { id: id(3), keyId: 'backup-v2', status: 'available', createdAt: at(-3600_000), retentionUntil: at(86_400_000), byteSize: 2048, sha256: 'b'.repeat(64), objectVersion: 'version-current' },
    ],
    ...overrides,
  };
}

function keyRing(activeKeyId, entries) {
  return parseBackupEncryptionKeyRing(JSON.stringify({
    activeKeyId,
    keys: Object.fromEntries(entries.map(([keyId, key]) => [keyId, key.toString('base64url')])),
  }));
}

test('backup retention plans only expired available or pending-delete artifacts', () => {
  const value = snapshot({ artifacts: [
    { id: id(2), keyId: 'backup-v1', status: 'available', createdAt: at(-86_400_000), retentionUntil: at(-3600_000), byteSize: 1, sha256: 'a'.repeat(64), objectVersion: 'version-1' },
    { id: id(3), keyId: 'backup-v1', status: 'deletion_pending', createdAt: at(-86_400_000), retentionUntil: at(-3600_000), byteSize: 1, sha256: 'b'.repeat(64), objectVersion: 'version-2' },
    { id: id(4), keyId: 'backup-v2', status: 'available', createdAt: at(-3600_000), retentionUntil: at(86_400_000), byteSize: 1, sha256: 'c'.repeat(64), objectVersion: 'version-3' },
    { id: id(5), keyId: 'backup-v1', status: 'deleted', createdAt: at(-86_400_000), retentionUntil: at(-3600_000), byteSize: 1, sha256: 'd'.repeat(64), objectVersion: 'version-4' },
  ] });
  assert.deepEqual(planBackupArtifactRetention(value, { now: NOW }), {
    snapshotId: id(1), revision: 8,
    deletionCandidates: [id(2)],
    retryCandidates: [id(3)],
  });
});

test('catalog lifecycle requires expiry and matching delete version/hash before key retirement evidence', async () => {
  let state = snapshot({ artifacts: [], writers: [{ id: 'worker-a', status: 'stopped', activeKeyId: 'backup-v2', observedAt: at(-2000) }] });
  state = applyBackupArtifactCatalogEvent(state, {
    type: 'artifact_recorded',
    artifact: { id: id(9), keyId: 'backup-v1', status: 'available', createdAt: at(0), retentionUntil: at(3_600_000), byteSize: 100, sha256: 'e'.repeat(64), objectVersion: 'object-v9' },
  }, { now: NOW });
  assert.equal(state.revision, 9);
  assert.throws(() => applyBackupArtifactCatalogEvent(state, {
    type: 'artifact_delete_started', artifactId: id(9), objectVersion: 'object-v9',
  }, { now: NOW + 1000 }), /catalog contract is invalid/);
  state = applyBackupArtifactCatalogEvent(state, {
    type: 'artifact_delete_started', artifactId: id(9), objectVersion: 'object-v9',
  }, { now: NOW + 3_600_000 });
  assert.equal(state.artifacts[0].status, 'deletion_pending');
  const deletion = createBackupArtifactStorageAdapter({
    async read() { return null; }, async putIfAbsent() { return true; },
    async removeIfUnchanged({ objectVersion, sha256 }) { return { deleted: true, objectVersion, sha256 }; },
    async inspectVersion() { return { status: 'absent' }; },
  });
  const receipt = await deletion.removeIfUnchanged({ artifactId: id(9), objectVersion: 'object-v9', sha256: 'e'.repeat(64) });
  assert.throws(() => applyBackupArtifactCatalogEvent(state, {
    type: 'artifact_delete_confirmed', artifactId: id(9), objectVersion: 'replaced-version', sha256: 'e'.repeat(64), receipt,
  }, { now: NOW + 3_601_000 }), /catalog contract is invalid/);
  assert.throws(() => applyBackupArtifactCatalogEvent(state, {
    type: 'artifact_delete_confirmed', artifactId: id(9), objectVersion: 'object-v9', sha256: 'e'.repeat(64),
  }, { now: NOW + 3_601_000 }), /catalog contract is invalid/);
  let stored = state;
  const durableCatalog = createBackupArtifactCatalogAdapter({
    async readSnapshot() { return structuredClone(stored); },
    async compareAndSwapSnapshot(expectedRevision, next) {
      if (stored.revision !== expectedRevision) return false;
      stored = structuredClone(next);
      return true;
    },
  });
  state = await persistBackupArtifactCatalogEvent({ catalog: durableCatalog, event: {
    type: 'artifact_delete_confirmed', artifactId: id(9), objectVersion: 'object-v9', sha256: 'e'.repeat(64), receipt,
  }, now: NOW + 3_601_000 });
  assert.equal(state.artifacts[0].status, 'deleted');
  await assert.rejects(persistBackupArtifactCatalogEvent({ catalog: durableCatalog, event: {
    type: 'artifact_delete_confirmed', artifactId: id(9), objectVersion: 'object-v9', sha256: 'e'.repeat(64), receipt,
  }, now: NOW + 3_602_000 }), /catalog contract is invalid/);
  const evidence = await issueBackupKeyRetirementEvidence({ catalog: durableCatalog, keyIds: ['backup-v1'], now: NOW + 3_601_001 });
  assert.equal(evidence.revision, state.revision);
});

test('catalog persistence requires injected atomic CAS and reports conflicts without retrying unsafe writes', async () => {
  const initial = snapshot();
  let stored = structuredClone(initial);
  const event = { type: 'writer_observed', writer: { id: 'worker-b', status: 'stopped', activeKeyId: 'backup-v2', observedAt: at(0) } };
  const adapter = createBackupArtifactCatalogAdapter({
    async readSnapshot() { return structuredClone(stored); },
    async compareAndSwapSnapshot(expectedRevision, next) {
      assert.equal(expectedRevision, initial.revision);
      stored = structuredClone(next);
      return true;
    },
  });
  const committed = await persistBackupArtifactCatalogEvent({ catalog: adapter, event, now: NOW });
  assert.equal(committed.revision, initial.revision + 1);
  assert.equal(stored.writers.find((writer) => writer.id === 'worker-b').status, 'stopped');
  await assert.rejects(persistBackupArtifactCatalogEvent({
    catalog: createBackupArtifactCatalogAdapter({
      async readSnapshot() { return structuredClone(initial); }, async compareAndSwapSnapshot() { return false; },
    }), event, now: NOW,
  }), /changed; retry from a fresh snapshot/);
  await assert.rejects(persistBackupArtifactCatalogEvent({
    catalog: { kind: 'backup-artifact-catalog', async readSnapshot() { return structuredClone(stored); }, async compareAndSwapSnapshot() { return true; } }, event, now: NOW,
  }), /catalog contract is invalid/);
  await assert.rejects(issueBackupKeyRetirementEvidence({
    catalog: { kind: 'backup-artifact-catalog', async readSnapshot() { return structuredClone(initial); }, async compareAndSwapSnapshot() { return true; } },
    keyIds: ['backup-v1'], now: NOW,
  }), /catalog contract is invalid/);
});

test('key retirement needs a fresh complete inventory, confirmed deletion, and writers on a new key', async () => {
  const oldKey = randomBytes(32);
  const currentKey = randomBytes(32);
  const previous = keyRing('backup-v1', [['backup-v1', oldKey], ['backup-v2', currentKey]]);
  const next = keyRing('backup-v2', [['backup-v2', currentKey]]);
  const evidence = await issueBackupKeyRetirementEvidence({ catalog: catalog(snapshot()), keyIds: ['backup-v1'], now: NOW });
  assert.deepEqual(evidence, { snapshotId: id(1), revision: 8, keyIds: ['backup-v1'], issuedAt: at(0) });
  assert.deepEqual(assertBackupEncryptionKeyRingTransition(previous, next, { retirementEvidence: evidence, now: NOW }), {
    status: 'compatible', activeKeyChanged: true, retiredKeyIds: ['backup-v1'],
  });
  assert.throws(() => assertBackupEncryptionKeyRingTransition(previous, next, { retirementEvidence: evidence, now: NOW }), /configuration is invalid/,
    'retirement evidence is single-use');
});

test('retirement evidence blocks incomplete/stale inventory, pending objects, and old active writers', async () => {
  const oldPending = snapshot({ artifacts: [
    { ...snapshot().artifacts[0], status: 'deletion_pending' },
  ] });
  const oldWriter = snapshot({ writers: [{ id: 'worker-a', status: 'active', activeKeyId: 'backup-v1', observedAt: at(-2000) }] });
  const incomplete = snapshot({ complete: false });
  const incompleteWriters = snapshot({ writerSetComplete: false });
  const staleWriter = snapshot({ writers: [{ id: 'worker-a', status: 'active', activeKeyId: 'backup-v2', observedAt: at(-120_000) }] });
  for (const value of [oldPending, oldWriter, incomplete, incompleteWriters, staleWriter]) {
    await assert.rejects(issueBackupKeyRetirementEvidence({ catalog: catalog(value), keyIds: ['backup-v1'], now: NOW }), /catalog contract is invalid/);
  }
  await assert.rejects(issueBackupKeyRetirementEvidence({ catalog: catalog(snapshot()), keyIds: ['backup-v1'], now: NOW + 120_000 }), /catalog contract is invalid/,
    'stale inventory cannot authorize later key removal');
});

test('retirement evidence cannot be forged, reused, expired, or applied to another key set', async () => {
  const evidence = await issueBackupKeyRetirementEvidence({ catalog: catalog(snapshot()), keyIds: ['backup-v1'], now: NOW });
  const oldKey = randomBytes(32);
  const nextKey = randomBytes(32);
  const previous = keyRing('backup-v1', [['backup-v1', oldKey], ['backup-v2', nextKey]]);
  const pruned = keyRing('backup-v2', [['backup-v2', nextKey]]);
  assert.throws(() => assertBackupEncryptionKeyRingTransition(previous, pruned, { retirementEvidence: { ...evidence }, now: NOW }), /configuration is invalid/);
  assert.throws(() => assertBackupEncryptionKeyRingTransition(previous, pruned, { retirementEvidence: evidence, now: NOW + 30_001 }), /configuration is invalid/);
  const wrongKeysetEvidence = await issueBackupKeyRetirementEvidence({ catalog: catalog(snapshot()), keyIds: ['backup-v1'], now: NOW });
  const anotherOldKey = randomBytes(32);
  const ringWithTwoRemoved = keyRing('backup-v2', [['backup-v2', nextKey]]);
  const ringBefore = keyRing('backup-v1', [['backup-v1', oldKey], ['backup-v0', anotherOldKey], ['backup-v2', nextKey]]);
  assert.throws(() => assertBackupEncryptionKeyRingTransition(ringBefore, ringWithTwoRemoved, { retirementEvidence: wrongKeysetEvidence, now: NOW }), /configuration is invalid/);
});

test('catalog adapter failures and malformed snapshots fail closed without exposing detail', async () => {
  await assert.rejects(issueBackupKeyRetirementEvidence({ catalog: catalogFailure(), keyIds: ['backup-v1'], now: NOW }), (error) => {
    assert.match(error.message, /catalog contract is invalid/);
    assert.doesNotMatch(error.message, /private object path/);
    return true;
  });
  await assert.rejects(issueBackupKeyRetirementEvidence({ catalog: catalog({ ...snapshot(), revision: 0 }), keyIds: ['backup-v1'], now: NOW }), /catalog contract is invalid/);
});
