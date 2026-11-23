import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import { createBackupArtifactCatalogAdapter } from '../db/backup-catalog.js';
import { createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';
import { runBackupRetentionWorker } from '../db/backup-retention-worker.js';

const NOW = Date.parse('2026-10-29T12:00:00.000Z');
const ID_A = '00000000-0000-4000-8000-000000000101';
const ID_B = '00000000-0000-4000-8000-000000000102';
const bytesA = Buffer.from('synthetic encrypted backup A');
const bytesB = Buffer.from('synthetic encrypted backup B');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const time = (offset) => new Date(NOW + offset).toISOString();

function retentionGuard(allowed = true) {
  return createPostgresRetentionObjectGuard({ database: { async connect() {
    return {
      async query(sql) { return sql.includes('retention_unheld') ? { rows: [{ allowed }] } : { rows: [] }; },
      release() {},
    };
  } } });
}

function initialCatalog(artifacts = [], { onWrite } = {}) {
  let state = {
    snapshotId: '00000000-0000-4000-8000-000000000100', revision: 3,
    capturedAt: time(-1000), complete: true, writerSetComplete: true,
    writers: [{ id: 'backup-worker', status: 'stopped', activeKeyId: 'backup-v2', observedAt: time(-2000) }],
    artifacts,
  };
  return {
    get state() { return structuredClone(state); },
    adapter: createBackupArtifactCatalogAdapter({
      async readSnapshot() { return structuredClone(state); },
      async compareAndSwapSnapshot(expectedRevision, next) {
        if (state.revision !== expectedRevision) return false;
        state = structuredClone(next);
        onWrite?.(structuredClone(state));
        return true;
      },
    }),
  };
}

function fixtureArtifact(id, bytes, version, retentionUntil = time(-1)) {
  return {
    id, keyId: 'backup-v1', status: 'available', createdAt: time(-86_400_000), retentionUntil,
    byteSize: bytes.length, sha256: hash(bytes), objectVersion: version,
  };
}

function storageFixture(entries, { beforeDelete, inspect } = {}) {
  const values = new Map(entries.map(({ id, bytes, version, metadata = fixtureArtifact(id, bytes, version) }) => [id, {
    bytes: Buffer.from(bytes), version, metadata,
  }]));
  return {
    values,
    adapter: createBackupArtifactStorageAdapter({
      async read({ artifactId }) {
        const item = values.get(artifactId);
        return item ? { body: Buffer.from(item.bytes), metadata: {
          artifactId, keyId: item.metadata.keyId, createdAt: item.metadata.createdAt,
          retentionUntil: item.metadata.retentionUntil, byteSize: item.bytes.length, sha256: hash(item.bytes),
        }, version: item.version } : null;
      },
      async putIfAbsent() { return false; },
      async removeIfUnchanged({ artifactId, objectVersion, sha256 }) {
        if (beforeDelete) await beforeDelete({ artifactId, objectVersion, sha256, values });
        const item = values.get(artifactId);
        if (!item || item.version !== objectVersion || hash(item.bytes) !== sha256) {
          return { deleted: false, objectVersion: item?.version ?? objectVersion, sha256: item ? hash(item.bytes) : sha256 };
        }
        values.delete(artifactId);
        return { deleted: true, objectVersion, sha256 };
      },
      async inspectVersion({ artifactId, objectVersion }) {
        if (inspect) return inspect({ artifactId, objectVersion, values });
        const item = values.get(artifactId);
        if (!item || item.version !== objectVersion) return { status: 'absent' };
        return { status: 'present', objectVersion: item.version, sha256: hash(item.bytes) };
      },
    }),
  };
}

test('retention worker persists pending before exact delete and consumes receipt when committing deletion', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'object-v1')]);
  const storage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }]);
  const result = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, guard: retentionGuard(), now: () => NOW });
  assert.deepEqual(result, { examined: 1, deleted: 1, pending: 0, skipped: 0, failed: 0, hasMore: false });
  assert.equal(catalog.state.artifacts[0].status, 'deleted');
  assert.equal(storage.values.has(ID_A), false);
});

test('retention timeout remains pending and is safely retried after exact version inspection', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'object-v1')]);
  const storage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }], {
    beforeDelete() { throw new Error('storage timeout before delete'); },
  });
  const first = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, guard: retentionGuard(), now: () => NOW });
  assert.equal(first.failed, 1);
  assert.equal(catalog.state.artifacts[0].status, 'deletion_pending');
  const normalStorage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }]);
  const retry = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: normalStorage.adapter, guard: retentionGuard(), now: () => NOW });
  assert.equal(retry.deleted, 1);
  assert.equal(catalog.state.artifacts[0].status, 'deleted');
});

test('retention recovers a delete that succeeded before its response timed out', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'object-v1')]);
  const storage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }], {
    beforeDelete({ values }) { values.delete(ID_A); throw new Error('delete committed; response timed out'); },
  });
  const result = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, guard: retentionGuard(), now: () => NOW });
  assert.equal(result.deleted, 1);
  assert.equal(catalog.state.artifacts[0].status, 'deleted');
  assert.equal(storage.values.has(ID_A), false);
});

test('retention preserves a concurrent replacement while retiring the cataloged old version', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'old-version')]);
  const replacementBytes = Buffer.from('synthetic concurrent replacement');
  const replacement = {
    id: ID_A,
    bytes: replacementBytes,
    version: 'new-version',
    metadata: { ...fixtureArtifact(ID_A, replacementBytes, 'new-version') },
  };
  const storage = storageFixture([replacement], {
    inspect({ values, objectVersion }) {
      const current = values.get(ID_A);
      if (!current || current.version !== objectVersion) return { status: 'absent' };
      return { status: 'present', objectVersion: current.version, sha256: hash(current.bytes) };
    },
  });
  const result = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, guard: retentionGuard(), now: () => NOW });
  assert.equal(result.deleted, 1);
  assert.equal(catalog.state.artifacts[0].status, 'deleted');
  assert.equal(storage.values.get(ID_A).version, 'new-version');
});

test('retention worker bounds its batch and leaves non-expired artifacts untouched', async () => {
  const catalog = initialCatalog([
    fixtureArtifact(ID_A, bytesA, 'object-a'),
    fixtureArtifact(ID_B, bytesB, 'object-b', time(60_000)),
  ]);
  const storage = storageFixture([
    { id: ID_A, bytes: bytesA, version: 'object-a' },
    { id: ID_B, bytes: bytesB, version: 'object-b', metadata: fixtureArtifact(ID_B, bytesB, 'object-b', time(60_000)) },
  ]);
  const result = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, guard: retentionGuard(), now: () => NOW, batchSize: 1 });
  assert.deepEqual(result, { examined: 1, deleted: 1, pending: 0, skipped: 0, failed: 0, hasMore: false });
  assert.equal(catalog.state.artifacts.find((artifact) => artifact.id === ID_B).status, 'available');
  assert.equal(storage.values.has(ID_B), true);
});

test('retention worker checks the fence before deleting an expired object', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'object-v1')]);
  const storage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }]);
  let checks = 0;
  let commits = 0;
  const result = await runBackupRetentionWorker({
    catalog: catalog.adapter,
    storage: storage.adapter,
    guard: retentionGuard(),
    now: () => NOW,
    fence: {
      async assertCurrent() { checks += 1; },
      async commit(action) { commits += 1; if (commits === 2) throw new Error('stale fencing generation'); return action(); },
    },
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, pending: 0, skipped: 0, failed: 1, hasMore: false });
  assert.ok(checks > 0);
  assert.equal(catalog.state.artifacts[0].status, 'deletion_pending');
  assert.equal(storage.values.has(ID_A), true, 'fence loss stops deletion');
});

test('retention shutdown after marking deletion pending leaves bytes untouched for a later worker',async()=>{
  const controller=new AbortController();
  const catalog=initialCatalog([fixtureArtifact(ID_A,bytesA,'object-v1')],{onWrite(state){if(state.artifacts[0]?.status==='deletion_pending')controller.abort('SIGTERM');}});
  let deleteCalls=0;const storage=storageFixture([{id:ID_A,bytes:bytesA,version:'object-v1'}],{beforeDelete(){deleteCalls+=1;}});
  const result=await runBackupRetentionWorker({catalog:catalog.adapter,storage:storage.adapter,guard:retentionGuard(),now:()=>NOW,signal:controller.signal});
  assert.deepEqual(result,{examined:1,deleted:0,pending:0,skipped:1,failed:0,hasMore:true});
  assert.equal(deleteCalls,0,'shutdown before the irreversible conditional delete prevents the storage call');
  assert.equal(catalog.state.artifacts[0].status,'deletion_pending','the durable retry state is retained');
  assert.equal(storage.values.has(ID_A),true);
});

test('retention records a delete receipt if shutdown arrives during the irreversible storage call',async()=>{
  const controller=new AbortController();const catalog=initialCatalog([fixtureArtifact(ID_A,bytesA,'object-v1')]);
  const storage=storageFixture([{id:ID_A,bytes:bytesA,version:'object-v1'}],{beforeDelete(){controller.abort('SIGTERM');}});
  const result=await runBackupRetentionWorker({catalog:catalog.adapter,storage:storage.adapter,guard:retentionGuard(),now:()=>NOW,signal:controller.signal});
  assert.deepEqual(result,{examined:1,deleted:1,pending:0,skipped:0,failed:0,hasMore:false});
  assert.equal(catalog.state.artifacts[0].status,'deleted','a confirmed in-flight delete is recorded before the worker returns');
  assert.equal(storage.values.has(ID_A),false);
});

test('an active hold leaves the backup pending and does not delete bytes', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'object-v1')]);
  const storage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }]);
  const result = await runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, guard: retentionGuard(false), now: () => NOW });
  assert.deepEqual(result, { examined: 1, deleted: 0, pending: 0, skipped: 1, failed: 0, hasMore: false });
  assert.equal(catalog.state.artifacts[0].status, 'deletion_pending', 'the retry handle remains catalogued');
  assert.equal(storage.values.has(ID_A), true, 'an active tenant hold prevents global backup bytes from being removed');
});

test('backup expiry fails closed when no hold guard is supplied', async () => {
  const catalog = initialCatalog([fixtureArtifact(ID_A, bytesA, 'object-v1')]);
  const storage = storageFixture([{ id: ID_A, bytes: bytesA, version: 'object-v1' }]);
  await assert.rejects(() => runBackupRetentionWorker({ catalog: catalog.adapter, storage: storage.adapter, now: () => NOW }), /unavailable/);
  assert.equal(catalog.state.artifacts[0].status, 'available');
  assert.equal(storage.values.has(ID_A), true);
});
