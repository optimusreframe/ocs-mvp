import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  BACKUP_CATALOG_OBJECT_KEY,
  createObjectStoreBackupCatalogAdapter,
  initializeObjectStoreBackupCatalog,
} from '../db/backup-catalog-object-store.js';
import { persistBackupArtifactCatalogEvent } from '../db/backup-catalog.js';

const NOW = Date.parse('2026-10-29T12:00:00.000Z');
const at = (offset) => new Date(NOW + offset).toISOString();
const id = '00000000-0000-4000-8000-000000000001';

function initialSnapshot() {
  return {
    snapshotId: id, revision: 1, capturedAt: at(0), complete: true, writerSetComplete: true,
    writers: [{ id: 'backup-worker', status: 'stopped', activeKeyId: 'backup-v1', observedAt: at(0) }],
    artifacts: [],
  };
}

function createObjectStore() {
  const objects = new Map();
  let sequence = 0;
  let nextFault = null;
  return {
    objects,
    failNext(mode) { nextFault = mode; },
    async read({ key }) {
      const object = objects.get(key);
      if (!object) return null;
      if (nextFault === 'read-corrupt') {
        nextFault = null;
        return { ...object, body: Buffer.from(object.body), sha256: '0'.repeat(64) };
      }
      if (nextFault === 'read-throw') {
        nextFault = null;
        throw new Error('private bucket failure');
      }
      return { ...object, body: Buffer.from(object.body) };
    },
    async writeIfVersion({ key, expectedVersion, body, sha256 }) {
      const prior = objects.get(key);
      if ((prior?.version ?? null) !== expectedVersion) return false;
      if (sha256 !== createHash('sha256').update(body).digest('hex')) throw new Error('incorrect digest');
      const object = { body: Buffer.from(body), sha256, version: `object-version-${++sequence}` };
      objects.set(key, object);
      if (nextFault === 'write-committed-then-throw') {
        nextFault = null;
        throw new Error('ambiguous write result');
      }
      if (nextFault === 'write-throw') {
        nextFault = null;
        objects.delete(key);
        if (prior) objects.set(key, prior);
        throw new Error('private bucket failure');
      }
      return true;
    },
  };
}

function writerEvent(name, now) {
  return { type: 'writer_observed', writer: { id: name, status: 'stopped', activeKeyId: 'backup-v1', observedAt: new Date(now).toISOString() } };
}

test('object-store catalog bootstraps once and survives adapter reconstruction', async () => {
  const store = createObjectStore();
  const first = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  assert.equal(await initializeObjectStoreBackupCatalog(first, initialSnapshot()), true);
  assert.equal(await initializeObjectStoreBackupCatalog(first, initialSnapshot()), false);
  assert.deepEqual([...store.objects.keys()], [BACKUP_CATALOG_OBJECT_KEY]);
  assert.equal((await first.readSnapshot()).revision, 1);
  const restarted = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  assert.equal((await restarted.readSnapshot()).revision, 1);
});

test('object-store catalog uses immutable-version CAS for updates and stale writes', async () => {
  const store = createObjectStore();
  const catalog = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  await initializeObjectStoreBackupCatalog(catalog, initialSnapshot());
  const next = await persistBackupArtifactCatalogEvent({ catalog, event: writerEvent('worker-next', NOW + 1000), now: NOW + 1000 });
  assert.equal(next.revision, 2);
  const staleWrite = await catalog.compareAndSwapSnapshot(1, { ...next, revision: 3 });
  assert.equal(staleWrite, false);
  assert.equal((await catalog.readSnapshot()).revision, 2);
  const before = store.objects.get(BACKUP_CATALOG_OBJECT_KEY).version;
  await persistBackupArtifactCatalogEvent({ catalog, event: writerEvent('worker-third', NOW + 2000), now: NOW + 2000 });
  assert.notEqual(store.objects.get(BACKUP_CATALOG_OBJECT_KEY).version, before);
});

test('object-store catalog detects corruption, sanitizes provider errors, and preserves ambiguous commit recovery', async () => {
  const store = createObjectStore();
  const catalog = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  await initializeObjectStoreBackupCatalog(catalog, initialSnapshot());
  store.failNext('read-corrupt');
  await assert.rejects(catalog.readSnapshot(), /contract is invalid or unavailable/);
  store.failNext('read-throw');
  await assert.rejects(catalog.readSnapshot(), (error) => {
    assert.match(error.message, /contract is invalid or unavailable/);
    assert.doesNotMatch(error.message, /private bucket failure/);
    return true;
  });
  store.failNext('write-committed-then-throw');
  await assert.rejects(persistBackupArtifactCatalogEvent({ catalog, event: writerEvent('worker-ambiguous', NOW + 1000), now: NOW + 1000 }), /catalog contract is invalid or incomplete/);
  const recovered = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  const afterAmbiguous = await recovered.readSnapshot();
  assert.equal(afterAmbiguous.revision, 2);
  assert.equal(afterAmbiguous.writers.some((writer) => writer.id === 'worker-ambiguous'), true);
  await persistBackupArtifactCatalogEvent({ catalog: recovered, event: writerEvent('worker-retry', NOW + 2000), now: NOW + 2000 });
  assert.equal((await recovered.readSnapshot()).revision, 3);
});

test('object-store catalog rejects missing and malformed provider objects before use', async () => {
  assert.throws(() => createObjectStoreBackupCatalogAdapter({ objectStore: { read: async () => null } }), /contract is invalid/);
  const store = createObjectStore();
  const catalog = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  await assert.rejects(catalog.readSnapshot(), /contract is invalid or unavailable/);
  store.objects.set(BACKUP_CATALOG_OBJECT_KEY, { body: Buffer.from('{}'), sha256: '0'.repeat(64), version: 'bad-version' });
  await assert.rejects(catalog.readSnapshot(), /contract is invalid or unavailable/);
});
