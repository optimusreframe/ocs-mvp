import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { once } from 'node:events';
import test from 'node:test';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import { createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';
import { issueBackupKeyRetirementEvidence } from '../db/backup-catalog.js';
import { createObjectStoreBackupCatalogAdapter, initializeObjectStoreBackupCatalog } from '../db/backup-catalog-object-store.js';
import { assertBackupEncryptionKeyRingTransition, parseBackupEncryptionKeyRing } from '../db/backup-keyring.js';
import { runBackupWorker } from '../db/backup-worker.js';
import { runBackupRetentionWorker } from '../db/backup-retention-worker.js';
import { createBackupWorkerLeaseAdapter } from '../db/backup-worker-lease.js';
import { createPersistentBackupObjectStore } from './fixtures/persistent-backup-object-store.js';

const execFileAsync = promisify(execFile);
const child = new URL('./backup-catalog-persistent-child.js', import.meta.url);
const leaseChild = new URL('./backup-worker-lease-child.js', import.meta.url);
const fixtureArtifactId = '00000000-0000-4000-8000-000000000010';

async function tempRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-backup-persist-'));
  await chmod(root, 0o700);
  return root;
}

async function init(root) {
  const store = await createPersistentBackupObjectStore(root);
  const catalog = createObjectStoreBackupCatalogAdapter({ objectStore: store.catalogStore });
  const now = Date.now();
  await initializeObjectStoreBackupCatalog(catalog, {
    snapshotId: '00000000-0000-4000-8000-000000000011', revision: 1,
    capturedAt: new Date(now).toISOString(), complete: true, writerSetComplete: true,
    writers: [{ id: 'bootstrap', status: 'stopped', activeKeyId: 'backup-v1', observedAt: new Date(now).toISOString() }],
    artifacts: [],
  });
  return { store, catalog, now };
}

async function runChild(root, operation, writerId, artifactId) {
  const env = { ...process.env };
  if (artifactId) env.OCS_BACKUP_FIXTURE_ARTIFACT_ID = artifactId;
  else delete env.OCS_BACKUP_FIXTURE_ARTIFACT_ID;
  return execFileAsync(process.execPath, [child.pathname, root, operation, ...(writerId ? [writerId] : [])], { env, timeout: 10_000, maxBuffer: 1024 * 1024 });
}

test('persistent emulator survives a real child-process restart with catalog and artifact integrity', async () => {
  const root = await tempRoot();
  try {
    const { store, catalog } = await init(root);
    const storage = createBackupArtifactStorageAdapter(store.artifactOperations);
    const ring = parseBackupEncryptionKeyRing(JSON.stringify({ activeKeyId: 'backup-v1', keys: { 'backup-v1': randomBytes(32).toString('base64url') } }));
    const plaintext = Buffer.from('synthetic database dump; no customer data');
    const result = await runBackupWorker({
      source: { kind: 'backup-source', async createDump() { return plaintext; } },
      storage,
      catalog,
      keyRing: ring,
      writerId: 'worker-persistent',
      artifactId: fixtureArtifactId,
      retentionMs: 3_600_000,
      now: Date.now,
    });
    assert.equal(plaintext.every((byte) => byte === 0), true);
    const object = await storage.read({ artifactId: fixtureArtifactId });
    const childResult = await runChild(root, 'inspect', null, fixtureArtifactId);
    const restored = JSON.parse(childResult.stdout);
    assert.equal(restored.revision, result.catalogRevision + 1, 'writer shutdown is durable as a final catalog revision');
    assert.equal(restored.artifactCount, 1);
    assert.equal(restored.artifactVersion, object.version);
    assert.equal(restored.artifactHash, result.sha256);
    assert.ok(restored.writers.includes('worker-persistent'));

    const recorded = (await catalog.readSnapshot()).artifacts[0];
    const expiredAt = Date.parse(recorded.retentionUntil);
    const guard = createPostgresRetentionObjectGuard({ database: { async connect() { return { async query(sql) { return sql.includes('retention_unheld') ? { rows: [{ allowed: true }] } : { rows: [] }; }, release() {} }; } } });
    const retention = await runBackupRetentionWorker({ catalog, storage, guard, now: () => expiredAt });
    assert.equal(retention.deleted, 1);
    const retirementEvidence = await issueBackupKeyRetirementEvidence({ catalog, keyIds: ['backup-v1'], now: expiredAt + 2 });
    const promoted = parseBackupEncryptionKeyRing(JSON.stringify({ activeKeyId: 'backup-v2', keys: { 'backup-v2': randomBytes(32).toString('base64url') } }));
    assert.deepEqual(assertBackupEncryptionKeyRingTransition(ring, promoted, { retirementEvidence, now: expiredAt + 2 }).retiredKeyIds, ['backup-v1']);
    const postDeleteChild = JSON.parse((await runChild(root, 'inspect', null, fixtureArtifactId)).stdout);
    assert.equal(postDeleteChild.artifactVersion, null, 'the deleted object is absent after a new process opens the store');
    assert.equal((await catalog.readSnapshot()).artifacts[0].status, 'deleted');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('persistent catalog serializes concurrent processes with compare-and-swap instead of losing a writer update', async () => {
  const root = await tempRoot();
  try {
    await init(root);
    const results = await Promise.all([
      runChild(root, 'write-writer', 'worker-child-a').then((result) => ({ ok: true, output: result.stdout }), (error) => ({ ok: false, error })),
      runChild(root, 'write-writer', 'worker-child-b').then((result) => ({ ok: true, output: result.stdout }), (error) => ({ ok: false, error })),
    ]);
    assert.equal(results.filter((result) => result.ok).length, 2, JSON.stringify(results));
    const final = JSON.parse((await runChild(root, 'inspect')).stdout);
    assert.equal(final.revision, 3);
    assert.ok(final.writers.includes('worker-child-a'));
    assert.ok(final.writers.includes('worker-child-b'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('persistent worker lease recovers after a killed process and advances its fencing generation', async () => {
  const root = await tempRoot();
  let processHandle;
  try {
    await createPersistentBackupObjectStore(root);
    processHandle = spawn(process.execPath, [leaseChild.pathname, root, 'hold'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const firstGeneration = await new Promise((resolve, reject) => {
      processHandle.once('error', reject);
      processHandle.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim())));
      processHandle.stderr.once('data', (chunk) => reject(new Error(String(chunk))));
    });
    assert.equal(firstGeneration, 1);
    processHandle.kill('SIGKILL');
    await once(processHandle, 'exit');
    await new Promise((resolve) => setTimeout(resolve, 350));
    const recovered = await execFileAsync(process.execPath, [leaseChild.pathname, root, 'acquire'], { timeout: 5_000 });
    assert.equal(Number(recovered.stdout.trim()), 2);
    const persistent = await createPersistentBackupObjectStore(root);
    const lease = createBackupWorkerLeaseAdapter({ store: persistent.leaseStore, leaseMs: 900, heartbeatMs: 300 });
    assert.equal(await lease.runExclusive({ jobId: 'crash-recovery', mode: 'backup' }, async () => 'duplicate'), 'duplicate');
  } finally {
    if (processHandle && processHandle.exitCode === null) processHandle.kill('SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
});

test('persistent emulator refuses unsafe roots and never follows a catalog symlink', async () => {
  const parent = await tempRoot();
  const target = await tempRoot();
  try {
    const unsafe = path.join(parent, 'unsafe');
    await import('node:fs/promises').then(({ mkdir }) => mkdir(unsafe, { mode: 0o755 }));
    await chmod(unsafe, 0o755);
    await assert.rejects(createPersistentBackupObjectStore(unsafe), /emulator contract is invalid/);
    const { store } = await init(target);
    const catalogPath = path.join(target, 'catalog', 'index.object');
    await rm(catalogPath);
    await symlink(path.join(target, 'outside'), catalogPath);
    await assert.rejects(store.catalogStore.read({ key: 'ocs/backups/catalog/index.json' }));
  } finally {
    await rm(parent, { recursive: true, force: true });
    await rm(target, { recursive: true, force: true });
  }
});
