import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createBackupArtifactCatalogAdapter, persistBackupArtifactCatalogEvent } from '../db/backup-catalog.js';
import { createObjectStoreBackupCatalogAdapter, initializeObjectStoreBackupCatalog } from '../db/backup-catalog-object-store.js';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import { parseBackupEncryptionKeyRing } from '../db/backup-keyring.js';
import { runBackupWorker } from '../db/backup-worker.js';

const BASE = Date.parse('2026-10-29T12:00:00.000Z');
const artifactId = '00000000-0000-4000-8000-000000000001';

function keyRing() {
  return parseBackupEncryptionKeyRing(JSON.stringify({ activeKeyId: 'backup-v1', keys: { 'backup-v1': randomBytes(32).toString('base64url') } }));
}

function catalogFixture() {
  let state = {
    snapshotId: '00000000-0000-4000-8000-000000000002', revision: 1,
    capturedAt: new Date(BASE).toISOString(), complete: true, writerSetComplete: true,
    writers: [{ id: 'worker-1', status: 'stopped', activeKeyId: 'backup-v1', observedAt: new Date(BASE).toISOString() }],
    artifacts: [],
  };
  return createBackupArtifactCatalogAdapter({
    async readSnapshot() { return structuredClone(state); },
    async compareAndSwapSnapshot(expectedRevision, next) {
      if (state.revision !== expectedRevision) return false;
      state = structuredClone(next);
      return true;
    },
  });
}

function objectStoreFixture({ mutateMetadata } = {}) {
  const objects = new Map();
  let sequence = 0;
  let failAfterCommit = false;
  return {
    objects,
    failNextAfterCommit() { failAfterCommit = true; },
    adapter: createBackupArtifactStorageAdapter({
      async read({ artifactId: id }) {
        const object = objects.get(id);
        return object ? { body: Buffer.from(object.body), metadata: structuredClone(object.metadata), version: object.version } : null;
      },
      async putIfAbsent({ artifactId: id, body, metadata }) {
        if (objects.has(id)) return false;
        const storedMetadata = structuredClone(metadata);
        mutateMetadata?.(storedMetadata);
        objects.set(id, { body: Buffer.from(body), metadata: storedMetadata, version: `storage-v${++sequence}` });
        if (failAfterCommit) { failAfterCommit = false; throw new Error('simulated ambiguous object write'); }
        return true;
      },
      async removeIfUnchanged({ artifactId: id, objectVersion, sha256 }) {
        const object = objects.get(id);
        if (!object) return { deleted: true, objectVersion, sha256 };
        if (object.version !== objectVersion || object.metadata.sha256 !== sha256) {
          return { deleted: false, objectVersion: object.version, sha256: object.metadata.sha256 };
        }
        objects.delete(id);
        return { deleted: true, objectVersion, sha256 };
      },
      async inspectVersion({ artifactId: id, objectVersion }) {
        const object = objects.get(id);
        if (!object || object.version !== objectVersion) return { status: 'absent' };
        return { status: 'present', objectVersion: object.version, sha256: object.metadata.sha256 };
      },
    }),
  };
}

function storeBackedCatalogFixture() {
  const objects = new Map();
  let sequence = 0;
  const store = {
    async read({ key }) {
      const value = objects.get(key);
      return value ? { ...value, body: Buffer.from(value.body) } : null;
    },
    async writeIfVersion({ key, expectedVersion, body, sha256 }) {
      const previous = objects.get(key);
      if ((previous?.version ?? null) !== expectedVersion) return false;
      objects.set(key, { body: Buffer.from(body), sha256, version: `catalog-v${++sequence}` });
      return true;
    },
  };
  const catalog = createObjectStoreBackupCatalogAdapter({ objectStore: store });
  return initializeObjectStoreBackupCatalog(catalog, {
    snapshotId: '00000000-0000-4000-8000-000000000003', revision: 1,
    capturedAt: new Date(BASE).toISOString(), complete: true, writerSetComplete: true,
    writers: [{ id: 'worker-1', status: 'stopped', activeKeyId: 'backup-v1', observedAt: new Date(BASE).toISOString() }],
    artifacts: [],
  }).then(() => ({ catalog, objects }));
}

function workerOptions({ source, storage, catalog, ring = keyRing(), now = () => BASE, overrides = {} }) {
  return {
    source,
    storage,
    catalog,
    keyRing: ring,
    writerId: 'backup-worker-1',
    artifactId,
    retentionMs: 3_600_000,
    now,
    ...overrides,
  };
}

test('backup worker encrypts, verifies, catalogs and releases its writer using injected synthetic adapters', async () => {
  const catalog = catalogFixture();
  const storage = objectStoreFixture();
  const original = Buffer.from('synthetic PostgreSQL dump; no customer data');
  let sourceCalls = 0;
  const result = await runBackupWorker(workerOptions({
    catalog,
    storage: storage.adapter,
    source: { kind: 'backup-source', async createDump({ maxBytes }) { sourceCalls += 1; assert.equal(maxBytes, 256 * 1024 * 1024); return original; } },
  }));
  const snapshot = await catalog.readSnapshot();
  assert.equal(sourceCalls, 1);
  assert.equal(result.recovered, false);
  assert.equal(result.keyId, 'backup-v1');
  assert.equal(snapshot.artifacts.length, 1);
  assert.equal(snapshot.artifacts[0].status, 'available');
  assert.equal(snapshot.writers.find((writer) => writer.id === 'backup-worker-1').status, 'stopped');
  assert.equal(original.every((byte) => byte === 0), true, 'source plaintext buffer is scrubbed');
  const stored = storage.objects.get(artifactId);
  assert.notEqual(stored.body.toString('utf8'), 'synthetic PostgreSQL dump; no customer data');
  assert.equal(stored.metadata.sha256, result.sha256);
});

test('backup worker recovers an object write that committed before a timeout without taking another dump', async () => {
  const catalog = catalogFixture();
  const storage = objectStoreFixture();
  const ring = keyRing();
  storage.failNextAfterCommit();
  let sourceCalls = 0;
  const source = { kind: 'backup-source', async createDump() { sourceCalls += 1; return Buffer.from('stable synthetic dump'); } };
  await assert.rejects(runBackupWorker(workerOptions({ catalog, storage: storage.adapter, source, ring })), /worker dependencies or artifact state/);
  const recovered = await runBackupWorker(workerOptions({ catalog, storage: storage.adapter, source, ring, now: () => BASE + 2000 }));
  const snapshot = await catalog.readSnapshot();
  assert.equal(sourceCalls, 1);
  assert.equal(recovered.recovered, true);
  assert.equal(snapshot.artifacts.length, 1);
  assert.equal(snapshot.writers.find((writer) => writer.id === 'backup-worker-1').status, 'stopped');
});

test('backup worker rejects a recovered envelope whose authenticated key ID differs from metadata', async () => {
  const catalog = catalogFixture();
  const storage = objectStoreFixture();
  const ring = keyRing();
  storage.failNextAfterCommit();
  const source = { kind: 'backup-source', async createDump() { return Buffer.from('stable synthetic dump'); } };
  await assert.rejects(runBackupWorker(workerOptions({ catalog, storage: storage.adapter, source, ring })), /worker dependencies or artifact state/);
  storage.objects.get(artifactId).metadata.keyId = 'backup-v2';
  await assert.rejects(runBackupWorker(workerOptions({ catalog, storage: storage.adapter, source, ring, now: () => BASE + 2000 })), /worker dependencies or artifact state/);
  assert.equal((await catalog.readSnapshot()).artifacts.length, 0, 'mismatched metadata is not admitted into the catalog');
});

test('backup worker rejects storage metadata changed after an otherwise valid object write', async () => {
  const catalog = catalogFixture();
  const storage = objectStoreFixture({
    mutateMetadata(metadata) { metadata.createdAt = new Date(BASE + 60_000).toISOString(); },
  });
  let sourceCalls = 0;
  const source = { kind: 'backup-source', async createDump() { sourceCalls += 1; return Buffer.from('synthetic metadata binding dump'); } };
  await assert.rejects(runBackupWorker(workerOptions({ catalog, storage: storage.adapter, source })), /worker dependencies or artifact state/);
  assert.equal(sourceCalls, 1);
  assert.equal((await catalog.readSnapshot()).artifacts.length, 0, 'metadata that differs from the just-written values is not catalogued');
});

test('backup worker recovers catalog commit ambiguity and rejects catalog rows whose objects are missing', async () => {
  const { catalog } = await storeBackedCatalogFixture();
  let failCas = true;
  const underlyingRead = catalog.readSnapshot;
  const catalogWithAmbiguousCas = createBackupArtifactCatalogAdapter({
    async readSnapshot() { return underlyingRead(); },
    async compareAndSwapSnapshot(expected, next) {
      const committed = await catalog.compareAndSwapSnapshot(expected, next);
      if (committed && failCas) { failCas = false; throw new Error('write committed but response was lost'); }
      return committed;
    },
  });
  // Keep the test focused on an ambiguous object/catalog path with an explicit catalog adapter.
  const storage = objectStoreFixture();
  const result = await runBackupWorker(workerOptions({
    catalog: catalogWithAmbiguousCas,
    storage: storage.adapter,
    source: { kind: 'backup-source', async createDump() { return Buffer.from('synthetic ambiguous catalog dump'); } },
  }));
  assert.equal(result.recovered, false);
  assert.equal((await catalogWithAmbiguousCas.readSnapshot()).artifacts.length, 1);

  const mismatchedCatalog = catalogFixture();
  // An object without a matching catalog row is recoverable; a catalog row without bytes fails closed.
  const missingStorage = objectStoreFixture();
  const orphanEvent = { type: 'artifact_recorded', artifact: {
    id: artifactId, keyId: 'backup-v1', status: 'available', createdAt: new Date(BASE).toISOString(),
    retentionUntil: new Date(BASE + 3_600_000).toISOString(), byteSize: 50, sha256: 'a'.repeat(64), objectVersion: 'storage-v1',
  } };
  await persistBackupCatalogFixture(mismatchedCatalog, orphanEvent, BASE);
  await assert.rejects(runBackupWorker(workerOptions({
    catalog: mismatchedCatalog, storage: missingStorage.adapter,
    source: { kind: 'backup-source', async createDump() { return Buffer.from('should not run'); } },
  })), /worker dependencies or artifact state/);
});

async function persistBackupCatalogFixture(catalog, event, now) {
  await persistBackupArtifactCatalogEvent({ catalog, event, now });
}

test('backup worker refreshes active-writer heartbeat during a long injected dump', async () => {
  const catalog = catalogFixture();
  const storage = objectStoreFixture();
  let tick = BASE;
  const result = await runBackupWorker(workerOptions({
    catalog,
    storage: storage.adapter,
    now: () => { tick += 1; return tick; },
    overrides: { heartbeatIntervalMs: 5 },
    source: { kind: 'backup-source', async createDump() {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return Buffer.from('long synthetic dump');
    } },
  }));
  assert.equal(result.artifactId, artifactId);
  const snapshot = await catalog.readSnapshot();
  assert.ok(snapshot.revision >= 5, 'heartbeats are committed while dump generation is pending');
  assert.equal(snapshot.writers.find((writer) => writer.id === 'backup-worker-1').status, 'stopped');
});

test('backup worker checks lease fencing immediately before artifact upload', async () => {
  const catalog = catalogFixture();
  const storage = objectStoreFixture();
  let sourceCalls = 0;
  let commits = 0;
  const fence = {
    async assertCurrent() {},
    async commit(action) {
      commits += 1;
      if (commits === 2) throw new Error('stale fencing generation');
      return action();
    },
  };
  await assert.rejects(runBackupWorker(workerOptions({
    catalog,
    storage: storage.adapter,
    source: { kind: 'backup-source', async createDump() { sourceCalls += 1; return Buffer.from('synthetic fenced dump'); } },
    overrides: { fence },
  })), /dependencies or artifact state/);
  assert.equal(sourceCalls, 1);
  assert.equal(storage.objects.size, 0, 'an expired worker does not upload a backup object');
});
