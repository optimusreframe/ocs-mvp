import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { parseBackupWorkerCliArguments, runBackupWorkerCli } from '../db/backup-worker-cli.js';
import { createBackupWorkerLeaseAdapter } from '../db/backup-worker-lease.js';
import { assertBackupWorkerCompositionScope, createBackupWorkerComposition } from '../db/backup-worker-composition.js';
import { createBackupArtifactCatalogAdapter } from '../db/backup-catalog.js';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';
import { createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';
import { parseBackupEncryptionKeyRing } from '../db/backup-keyring.js';
import { createAgencyScopedBackupRestoreTarget } from '../db/backup-restore-worker.js';
import { createBackupRestoreSessionLedgerAdapter } from '../db/backup-restore-session-ledger.js';
import { registerBackupWorkerRuntimeLease } from '../db/backup-worker-runtime-config.js';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const agencyScope = Object.freeze({ agencyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', deploymentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', databaseResourceId: 'db-agency-demo' });

function io() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (value) => { out += value; } },
    stderr: { write: (value) => { err += value; } },
    read: () => ({ out, err }),
  };
}

function createRestoreSessionLedger() {
  const sessions = new Map();
  return createBackupRestoreSessionLedgerAdapter({
    async registerIntent(record) { sessions.set(record.sessionId, { ...record, sessionHandle: null, removedAt: null }); return true; },
    async markPrepared({ sessionId, sessionHandle }) { const record = sessions.get(sessionId); if (!record) return false; record.sessionHandle = sessionHandle; return true; },
    async listExpired() { return []; },
    async markRemoved({ sessionId, removedAt }) { const record = sessions.get(sessionId); if (!record) return false; record.removedAt = removedAt; return true; },
  });
}

function createMemoryLease({ now = Date.now } = {}) {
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
  return createBackupWorkerLeaseAdapter({ ownerId: randomUUID, now, leaseMs: 900, heartbeatMs: 300, store: {
    async read({ jobId }) {
      const value = records.get(jobId);
      return value ? { ...value, body: Buffer.from(value.body) } : null;
    },
    async writeIfVersion({ jobId, expectedVersion, body, sha256 }) {
      return runLocked(jobId, async () => {
        const current = records.get(jobId);
        if ((current?.version ?? null) !== expectedVersion) return false;
        if (createHash('sha256').update(body).digest('hex') !== sha256) throw new Error('invalid test digest');
        records.set(jobId, { body: Buffer.from(body), sha256, version: `lease-v${++revision}` });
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
  } });
}

function createSyntheticComposition(lease, { backupNow = Date.now, onSource, onUpload, onRestore, onClose = () => {} } = {}) {
  const now = backupNow;
  const current = new Date(now()).toISOString();
  let snapshot = { snapshotId: randomUUID(), revision: 1, capturedAt: current, complete: true, writerSetComplete: true,
    writers: [{ id: 'bootstrap', status: 'stopped', activeKeyId: 'key_demo_1', observedAt: current }], artifacts: [] };
  const catalog = createBackupArtifactCatalogAdapter({
    async readSnapshot() { return snapshot; },
    async compareAndSwapSnapshot(expectedRevision, next) {
      if (snapshot.revision !== expectedRevision) return false;
      snapshot = next;
      return true;
    },
  });
  const objects = new Map();
  let objectVersion = 0;
  const storage = createBackupArtifactStorageAdapter({
    async read({ artifactId }) {
      const value = objects.get(artifactId);
      return value ? { ...value, body: Buffer.from(value.body) } : null;
    },
    async putIfAbsent({ artifactId, body, metadata }) {
      if (objects.has(artifactId)) return false;
      onUpload?.();
      objects.set(artifactId, { body: Buffer.from(body), metadata, version: `object-${++objectVersion}` });
      return true;
    },
    async removeIfUnchanged({ artifactId, objectVersion: version, sha256 }) {
      const value = objects.get(artifactId);
      if (!value || value.version !== version || value.metadata.sha256 !== sha256) return { deleted: false, objectVersion: value?.version ?? version, sha256: value?.metadata.sha256 ?? sha256 };
      objects.delete(artifactId);
      return { deleted: true, objectVersion: version, sha256 };
    },
    async inspectVersion({ artifactId, objectVersion: version }) {
      const value = objects.get(artifactId);
      return value?.version === version ? { status: 'present', objectVersion: value.version, sha256: value.metadata.sha256 } : { status: 'absent' };
    },
  });
  const keyRing = parseBackupEncryptionKeyRing(JSON.stringify({ activeKeyId: 'key_demo_1', keys: { key_demo_1: randomBytes(32).toString('base64url') } }));
  return createBackupWorkerComposition({
    lease,
    close: onClose,
    backup: { source: { kind: 'backup-source', async createDump(input) {
      const override = onSource?.(input?.signal);
      if (override !== undefined) return override;
      return Buffer.from('synthetic backup bytes');
    } }, storage, catalog, keyRing, writerId: 'synthetic-cli', retentionMs: 3_600_000, now },
    retention: { storage, catalog, guard: createPostgresRetentionObjectGuard({ database: { async connect() { return { async query(sql) { return sql.includes('retention_unheld') ? { rows: [{ allowed: true }] } : { rows: [] }; }, release() {} }; } } }), now },
    restore: { storage, catalog, keyRing, scope: agencyScope, sessionLedger: createRestoreSessionLedger(), sessionTtlMs: 300_000, now: Date.now, target: createAgencyScopedBackupRestoreTarget({
      ...agencyScope,
      async prepare({ sessionId }) { return sessionId; },
      async restore({ signal }) { onRestore?.(signal); return 'scratch'; },
      async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 1 }; },
      async cleanup({ sessionId, sessionHandle }) { return { removed: sessionHandle === sessionId }; },
    }) },
  });
}

test('backup worker composition exposes only a signed-scope check and rejects another agency resource', () => {
  const composition = createSyntheticComposition(createMemoryLease());
  assert.doesNotThrow(() => assertBackupWorkerCompositionScope(composition, agencyScope));
  assert.throws(() => assertBackupWorkerCompositionScope(composition, {
    ...agencyScope, databaseResourceId: 'db-another-agency',
  }));
  assert.throws(() => assertBackupWorkerCompositionScope(Object.freeze({ ...composition }), agencyScope));
});

test('CLI parser accepts only the closed worker command shapes', () => {
  assert.deepEqual(parseBackupWorkerCliArguments(['backup', '--artifact-id', id]), { mode: 'backup', artifactId: id });
  assert.deepEqual(parseBackupWorkerCliArguments(['restore', '--artifact-id', id]), { mode: 'restore', artifactId: id });
  assert.deepEqual(parseBackupWorkerCliArguments(['retention', '--batch-size', '10']), { mode: 'retention', batchSize: 10 });
  assert.deepEqual(parseBackupWorkerCliArguments(['--help']), { help: true });
  for (const argv of [[], ['backup'], ['backup', '--artifact-id', id, '--x', 'y'], ['retention', '--batch-size', '1001'], ['backup', '--artifact-id', `${id}\n`]]) {
    assert.throws(() => parseBackupWorkerCliArguments(argv));
  }
});

test('help and disabled runtime never resolve a composition', async () => {
  const helpIO = io();
  let resolved = false;
  assert.equal(await runBackupWorkerCli({ argv: ['--help'], resolveComposition: () => { resolved = true; }, ...helpIO }), 0);
  assert.match(helpIO.read().out, /separate process/);
  const disabledIO = io();
  assert.equal(await runBackupWorkerCli({ argv: ['backup', '--artifact-id', id], env: { OCS_RUNTIME: 'local-development', OCS_BACKUP_WORKER_ENABLED: '1' }, resolveComposition: () => { resolved = true; }, ...disabledIO }), 78);
  assert.equal(resolved, false);
  assert.match(disabledIO.read().err, /disabled/);
});

test('direct production mode without an explicit composition stays closed', async () => {
  const streams = io();
  assert.equal(await runBackupWorkerCli({ argv: ['backup', '--artifact-id', id], env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' }, ...streams }), 78);
  assert.match(streams.read().err, /no database, key provider, or storage service was contacted/);
});

test('an already aborted backup command does not resolve or open its composition', async () => {
  const streams=io();const controller=new AbortController();controller.abort('SIGTERM');let resolved=false;
  const code=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},signal:controller.signal,resolveComposition:async()=>{resolved=true;return createSyntheticComposition(createMemoryLease())},...streams});
  assert.equal(code,130);assert.equal(resolved,false);assert.match(streams.read().err,/stopped before preparing/);
});

test('a shutdown signal during backup composition preparation closes it before starting work',async()=>{
  const streams=io();const controller=new AbortController();let closes=0,sources=0;
  const code=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},signal:controller.signal,...streams,
    resolveComposition:async({signal})=>{assert.equal(signal,controller.signal);const composition=createSyntheticComposition(createMemoryLease(),{onSource:()=>{sources++},onClose:()=>{closes++}});controller.abort('SIGTERM');return composition}});
  assert.equal(code,130);assert.equal(sources,0);assert.equal(closes,1);assert.match(streams.read().err,/stopped before starting a job/);
});

test('backup shutdown reaches dump creation and prevents artifact upload after cancellation',async()=>{
  const streams=io();const controller=new AbortController();let uploaded=false;let receivedSignal;
  const composition=createSyntheticComposition(createMemoryLease(),{onSource(signal){receivedSignal=signal;controller.abort('SIGTERM');},onUpload(){uploaded=true;}});
  const result=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},signal:controller.signal,...streams,resolveComposition:async()=>composition});
  assert.equal(result,130);assert.equal(receivedSignal,controller.signal);assert.equal(uploaded,false,'an aborted dump is never published');
  assert.equal(streams.read().out,'');assert.match(streams.read().err,/stopped cooperatively/);
});

test('a shutdown signal reaches restore adapters and exits as a cooperative interruption', async () => {
  const lease = createMemoryLease();
  const controller = new AbortController();
  const composition = createSyntheticComposition(lease, { onRestore(signal) { assert.equal(signal, controller.signal); controller.abort('SIGTERM'); } });
  const backupIO = io();
  assert.equal(await runBackupWorkerCli({ argv: ['backup', '--artifact-id', id], env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' }, ...backupIO, resolveComposition: async () => composition }), 0);
  const restoreIO = io();
  const result = await runBackupWorkerCli({ argv: ['restore', '--artifact-id', id], env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' }, signal: controller.signal, ...restoreIO, resolveComposition: async () => composition });
  assert.equal(result, 130);
  assert.match(restoreIO.read().err, /stopped cooperatively/);
  assert.equal(restoreIO.read().out, '');
});

test('a shutdown during a completed backup effect exits as interrupted without hiding the durable artifact',async()=>{
  const controller=new AbortController();const streams=io();let uploaded=false;
  const composition=createSyntheticComposition(createMemoryLease(),{onUpload(){uploaded=true;controller.abort('SIGTERM');}});
  const result=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},signal:controller.signal,...streams,resolveComposition:async()=>composition});
  assert.equal(result,130);assert.equal(uploaded,true,'the in-flight storage write is allowed to finish its verified catalog transition');
  assert.equal(streams.read().out,'');assert.match(streams.read().err,/stopped cooperatively/);
});

test('backup runtime lease supervision releases the latest startup generation on SIGTERM', async () => {
  const streams = io();
  const controller = new AbortController();
  let closed = 0;
  const releases = [];
  const composition = createSyntheticComposition(createMemoryLease(), {
    onSource() { controller.abort('SIGTERM'); },
    onClose() { closed += 1; },
  });
  const lease = {
    agencyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    deploymentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    workerKind: 'backup', workerRuntimeId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    deploymentGeneration: 1, leaseId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', generation: 2, leaseDurationMs: 900,
  };
  registerBackupWorkerRuntimeLease(composition, {
    lease, heartbeatIntervalMs: 100, initialRemainingLeaseMs: 900,
    provider: {
      async renew(current) { return { ...current, generation: current.generation + 1 }; },
      async release(current) { releases.push(current.generation); return { released: true }; },
    },
  });
  const code = await runBackupWorkerCli({
    argv: ['backup', '--artifact-id', id],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    signal: controller.signal, resolveComposition: async () => composition, ...streams,
  });
  assert.equal(code, 130);
  assert.deepEqual(releases, [2]);
  assert.equal(closed, 1);
  assert.doesNotMatch(streams.read().out, /"status":"completed"/);
});

test('backup CLI invokes its process shutdown policy when a job ignores lease-loss cancellation', async () => {
  const streams = io();
  const lifecycle = [];
  const composition = createSyntheticComposition(createMemoryLease(), {
    onSource() { return new Promise(() => {}); },
    onClose() { lifecycle.push('closed'); },
  });
  registerBackupWorkerRuntimeLease(composition, {
    lease: {
      agencyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      deploymentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      workerKind: 'backup', workerRuntimeId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      deploymentGeneration: 1, leaseId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', generation: 2, leaseDurationMs: 900,
    },
    heartbeatIntervalMs: 300, initialRemainingLeaseMs: 900,
    provider: {
      async renew() { throw new Error('synthetic lease revoked'); },
      async release() { lifecycle.push('released'); return { released: true }; },
    },
  });
  const shutdownTimeouts = [];
  const result = await runBackupWorkerCli({
    argv: ['backup', '--artifact-id', id], env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    resolveComposition: async () => composition,
    shutdownTimeoutMs: 20,
    onShutdownTimeout(phase) { shutdownTimeouts.push(phase); lifecycle.push(`timeout:${phase}`); },
    ...streams,
  });
  assert.equal(result, 1);
  assert.deepEqual(shutdownTimeouts, ['run']);
  assert.deepEqual(lifecycle, ['closed', 'released', 'timeout:run']);
  assert.match(streams.read().err, /failed closed/);
});

test('successful synthetic run uses the sealed composition and emits only an allowlisted summary', async () => {
  const streams = io();
  let closes=0;
  const result = await runBackupWorkerCli({
    argv: ['backup', '--artifact-id', id],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    stdout: streams.stdout,
    stderr: streams.stderr,
    resolveComposition: async () => createSyntheticComposition(createMemoryLease(),{onClose:()=>{closes++}}),
  });
  assert.equal(result, 0);
  assert.equal(closes,1,'composition closes after the backup command');
  const output = streams.read().out;
  const summary=JSON.parse(output);
  assert.deepEqual(Object.keys(summary).sort(),['mode','recovered','status']);
  assert.equal(summary.mode,'backup');assert.equal(summary.status,'completed');
  assert.equal(summary.recovered,false);
  assert.doesNotMatch(output, new RegExp(id));
  assert.doesNotMatch(output, /byteSize|catalogRevision|sha256|objectVersion|keyId|\/Users\/|password|secret/);
});

test('successful restore output omits exact table and row counts', async () => {
  const composition = createSyntheticComposition(createMemoryLease());
  const backup = io();
  assert.equal(await runBackupWorkerCli({
    argv: ['backup', '--artifact-id', id],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    ...backup, resolveComposition: async () => composition,
  }), 0);
  const restore = io();
  assert.equal(await runBackupWorkerCli({
    argv: ['restore', '--artifact-id', id],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    ...restore, resolveComposition: async () => composition,
  }), 0);
  assert.deepEqual(JSON.parse(restore.read().out), { mode: 'restore', status: 'completed', restored: true });
  assert.doesNotMatch(restore.read().out, /tableCount|rowCount|schemaFingerprint|recordFingerprint/);
});

test('backup retention CLI emits bounded cycle observations without changing its summary contract', async () => {
  const streams = io();
  const result = await runBackupWorkerCli({
    argv: ['retention'],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    ...streams,
    resolveComposition: async () => createSyntheticComposition(createMemoryLease()),
  });
  assert.equal(result, 0);
  const { out, err } = streams.read();
  const summary = JSON.parse(out);
  assert.deepEqual(Object.keys(summary).sort(), ['mode', 'status']);
  assert.deepEqual(summary, { mode: 'retention', status: 'completed' });
  const observations = err.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  assert.deepEqual(observations.map(({ status }) => status), ['started', 'completed']);
  for (const event of observations) {
    assert.equal(event.component, 'ocs.retention');
    assert.equal(event.worker, 'backup-retention');
    assert.doesNotMatch(JSON.stringify(event), /agency|tenant|claim|artifact|sha256|objectVersion|stack|message|affectedCount|failedCount|examined|deleted|pending|skipped/i);
  }
  assert.ok(Number.isSafeInteger(observations[1].durationMs) && observations[1].durationMs >= 0);
});

test('backup retention failures emit only a bounded code and duration', async () => {
  const streams = io();
  const result = await runBackupWorkerCli({
    argv: ['retention'],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    ...streams,
    resolveComposition: async () => { throw new Error('private storage endpoint and credentials'); },
  });
  assert.equal(result, 1);
  const { err } = streams.read();
  const observations = err.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  assert.deepEqual(observations.map(({ status }) => status), ['started', 'failed']);
  assert.equal(observations[1].code, 'UNSPECIFIED');
  assert.ok(Number.isSafeInteger(observations[1].durationMs) && observations[1].durationMs >= 0);
  assert.doesNotMatch(err, /private storage endpoint|credentials/);
});

test('CLI composition propagates lease loss into the worker before its artifact write', async () => {
  const streams = io();
  let clock = 2_000_000_000_000;
  let uploaded = false;
  const result = await runBackupWorkerCli({
    argv: ['backup', '--artifact-id', id],
    env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' },
    ...streams,
    resolveComposition: async () => createSyntheticComposition(createMemoryLease({ now: () => clock }), {
      backupNow: () => 2_000_000_000_000,
      onSource() { clock += 301_000; },
      onUpload() { uploaded = true; },
    }),
  });
  assert.equal(result, 1);
  assert.equal(uploaded, false, 'a stale lease prevents storage mutation inside the composed worker');
  assert.match(streams.read().err, /failed closed/);
});

test('lease contention and bad composition fail closed with sanitised output', async () => {
  const blocked = io();
  const lease = createMemoryLease();
  let release;
  let entered;
  const didEnter = new Promise((resolve) => { entered = resolve; });
  const held = new Promise((resolve) => { release = resolve; });
  const holding = lease.runExclusive({ jobId: 'backup-retention', mode: 'retention' }, async () => {
    entered();
    await held;
  });
  await didEnter;
  assert.equal(await runBackupWorkerCli({
    argv: ['retention'], env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' }, ...blocked,
    resolveComposition: async () => createSyntheticComposition(lease),
  }), 75);
  assert.match(blocked.read().err, /Another worker holds/);
  release();
  await holding;

  const failed = io();
  assert.equal(await runBackupWorkerCli({ argv: ['restore', '--artifact-id', id], env: { OCS_RUNTIME: 'production', OCS_BACKUP_WORKER_ENABLED: '1' }, ...failed, resolveComposition: async () => { throw new Error('private provider token'); } }), 1);
  assert.match(failed.read().err, /failed closed/);
  assert.doesNotMatch(failed.read().err, /private provider token/);
});

test('composition is closed after a failed worker operation',async()=>{
  const streams=io();let closes=0;
  const result=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},...streams,resolveComposition:async()=>createSyntheticComposition(createMemoryLease(),{onSource:()=>{throw new Error('synthetic source failure')},onClose:()=>{closes++}})});
  assert.equal(result,1);assert.equal(closes,1);assert.match(streams.read().err,/failed closed/);
});

test('an invalid resolved backup composition is closed when possible',async()=>{
  const streams=io();let closes=0;
  const result=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},...streams,
    resolveComposition:async()=>({close:async()=>{closes++}})});
  assert.equal(result,1);assert.equal(closes,1);assert.match(streams.read().err,/failed closed/);
});

test('a composition close failure suppresses the success summary and returns failure',async()=>{
  const streams=io();
  const result=await runBackupWorkerCli({argv:['backup','--artifact-id',id],env:{OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1'},...streams,
    resolveComposition:async()=>createSyntheticComposition(createMemoryLease(),{onClose:()=>{throw new Error('synthetic close failure')}})});
  assert.equal(result,1);assert.equal(streams.read().out,'');assert.match(streams.read().err,/did not close cleanly/);
});
