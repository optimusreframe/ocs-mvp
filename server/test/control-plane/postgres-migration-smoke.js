import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import Fastify from 'fastify';
import { migrateControlPlaneDatabase } from '../../control-plane/migrate-control-plane.js';
import { createTenantRuntimeLeaseProvider } from '../../control-plane/runtime-lease-provider.js';
import { createTenantDeploymentControlPlaneRepository, createTenantResourceAttestationKeyIncidentChallenge, createTenantResourceAttestationKeyRecoveryChallenge, createTenantResourceAttestationKeyRotationChallenge, createTenantSigningKeyRotationChallenge, initializeTenantControlPlaneSigningKeyState, initializeTenantResourceAttestationKeyState } from '../../control-plane/tenant-deployment-repository.js';
import { collectProductionReleaseReadinessWithControlPlane } from '../../production-release-readiness.js';
import { createBackupRestoreSessionRepository } from '../../control-plane/backup-restore-session-repository.js';
import { createAgencyScopedBackupRestoreTarget, runBackupRestoreWorker } from '../../db/backup-restore-worker.js';
import { createBackupRestoreTargetLeaseChallenge } from '../../db/backup-restore-target-attestation.js';
import { createControlPlaneBackupRestoreTargetProviderAdapter } from '../../db/backup-restore-target-provider.js';
import { createBackupRestoreTargetProviderRegistry } from '../../db/backup-restore-target-provider-registry.js';
import { reconcileExpiredBackupRestoreSessions } from '../../db/backup-restore-session-ledger.js';
import { createBackupArtifactStorageAdapter } from '../../db/backup-artifact-storage.js';
import { createBackupArtifactCatalogAdapter } from '../../db/backup-catalog.js';
import { createBackupWorkerLeaseAdapter } from '../../db/backup-worker-lease.js';
import { createBackupWorkerComposition } from '../../db/backup-worker-composition.js';
import { createBackupWorkerCompositionRegistry, parseBackupWorkerRuntimeConfig, resolveRegisteredBackupWorkerComposition } from '../../db/backup-worker-runtime-config.js';
import { runBackupWorkerCli } from '../../db/backup-worker-cli.js';
import { encryptBackupArtifact } from '../../db/backup-envelope.js';
import { parseBackupEncryptionKeyRing } from '../../db/backup-keyring.js';
import { createPostgresRetentionObjectGuard } from '../../db/retention-object-guard.js';
import { createBackupRestoreSessionLedgerAdapter } from '../../db/backup-restore-session-ledger.js';
import { assertVerifiedTenantWorkerMatches, createTenantResourceReadinessChallenge, getTenantScannerSignatureProvenance, verifyTenantDeploymentManifestEnvelope } from '../../tenant-deployment-manifest.js';
import { assertProductionAgencyBinding } from '../../db/production-agency-binding.js';
import { provisionTenantRuntimeIdentityFromControlPlane } from '../../db/tenant-runtime-identity-control-plane-provisioner.js';
import { listenWithProductionShutdownHandlers } from '../../production-shutdown.js';
import { createProductionDatabasePool, PRODUCTION_DATABASE_STATEMENT_TIMEOUT_MS } from '../../production-database-pool.js';
import { runWithProductionRuntimeLease } from '../../runtime-lease-supervisor.js';
import { applyMigrationsFromDirectory } from '../../db/migration-runner.js';
import { migrationChecksum } from '../../db/migration-checksum.js';
import { assertProductionClamAvScannerMatchesTenantDeployment, createProductionClamAvScanner, isProductionClamAvScanner } from '../../documents/scanner.js';
import { createProductionPolicyExtractionResources } from '../../documents/policy-extraction-production-resources.js';
import { getAiModelProposal } from '../../../packages/ocs-domain/src/ai-model-catalog.js';
import { resolveApprovedAiModelUsageBinding, transitionAiModelApproval } from '../../../packages/ocs-domain/src/ai-model-approval.js';

const { Pool } = pg;
const image = 'postgres:17-alpine';
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const network = `ocs-control-plane-it-${suffix}`;
const container = `ocs-control-plane-pg-${suffix}`;
const migration = path.resolve('server/control-plane/migrations/001_tenant_deployment_registry.sql');
const signingKeyMigration = path.resolve('server/control-plane/migrations/002_signing_key_state.sql');
const resourceAttestationKeyMigration = path.resolve('server/control-plane/migrations/003_resource_attestation_key_lifecycle.sql');
const resourceAttestationIncidentMigration = path.resolve('server/control-plane/migrations/004_resource_attestation_key_incidents.sql');
const resourceAttestationRecoveryMigration = path.resolve('server/control-plane/migrations/005_resource_attestation_recovery_authority.sql');
const runtimeLeaseMigration = path.resolve('server/control-plane/migrations/006_runtime_lease_events.sql');
const backupRestoreSessionMigration = path.resolve('server/control-plane/migrations/007_backup_restore_sessions.sql');
const backupRestoreReconcilerMigration = path.resolve('server/control-plane/migrations/008_backup_restore_session_reconciler_worker.sql');
const providerSyncWorkerMigration = path.resolve('server/control-plane/migrations/009_provider_sync_worker.sql');
const documentBlobRetentionWorkerMigration = path.resolve('server/control-plane/migrations/010_document_blob_retention_worker.sql');
const docker = (args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
function createControlPlaneBackupComposition({ scope, onDumpStart = () => {}, onClose = () => {} } = {}) {
  let leaseRecord = null;
  let leaseRevision = 0;
  const leaseStore = {
    async read() { return leaseRecord ? { ...leaseRecord, body: Buffer.from(leaseRecord.body) } : null; },
    async writeIfVersion({ expectedVersion, body, sha256 }) {
      if ((leaseRecord?.version ?? null) !== expectedVersion) return false;
      leaseRecord = { body: Buffer.from(body), sha256, version: `backup-job-${++leaseRevision}` };
      return true;
    },
    async runIfCurrent({ jobId, generation, leaseId, ownerId }, action) {
      const record = leaseRecord && JSON.parse(leaseRecord.body.toString('utf8'));
      if (!record || record.jobId !== jobId || record.generation !== generation
        || record.leaseId !== leaseId || record.ownerId !== ownerId) throw new Error('stale backup job lease');
      return action();
    },
  };
  const lease = createBackupWorkerLeaseAdapter({ store: leaseStore, leaseMs: 900, heartbeatMs: 300 });
  const instant = new Date().toISOString();
  let catalogSnapshot = {
    snapshotId: randomUUID(), revision: 1, capturedAt: instant, complete: true, writerSetComplete: true,
    writers: [{ id: 'bootstrap', status: 'stopped', activeKeyId: 'key_demo_1', observedAt: instant }], artifacts: [],
  };
  const catalog = createBackupArtifactCatalogAdapter({
    async readSnapshot() { return catalogSnapshot; },
    async compareAndSwapSnapshot(expectedRevision, next) {
      if (catalogSnapshot.revision !== expectedRevision) return false;
      catalogSnapshot = next;
      return true;
    },
  });
  const storage = createBackupArtifactStorageAdapter({
    async read() { return null; }, async putIfAbsent() { return true; },
    async removeIfUnchanged({ objectVersion, sha256 }) { return { deleted: true, objectVersion, sha256 }; },
    async inspectVersion() { return { status: 'absent' }; },
  });
  const keyRing = parseBackupEncryptionKeyRing(JSON.stringify({
    activeKeyId: 'key_demo_1', keys: { key_demo_1: randomBytes(32).toString('base64url') },
  }));
  const guard = createPostgresRetentionObjectGuard({ database: {
    async connect() { return { async query() { return { rows: [{ allowed: true }] }; }, release() {} }; },
  } });
  const sessionLedger = createBackupRestoreSessionLedgerAdapter({
    async registerIntent() { return true; }, async markPrepared() { return true; },
    async listExpired() { return []; }, async markRemoved() { return true; },
  });
  return createBackupWorkerComposition({
    lease, close: onClose,
    backup: {
      source: { kind: 'backup-source', async createDump({ signal }) {
        onDumpStart();
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve(Buffer.from('synthetic backup')), { once: true }));
      } },
      storage, catalog, keyRing, writerId: 'backup-control-plane-smoke', retentionMs: 60_000, now: Date.now,
    },
    retention: { storage, catalog, guard, now: Date.now },
    restore: {
      storage, catalog, keyRing, target: {}, scope, sessionLedger, sessionTtlMs: 60_000, now: Date.now,
    },
  });
}
const percentile = (values, fraction) => {
  const sorted = [...values].sort((left, right) => left - right);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)].toFixed(3));
};

const ids = Object.freeze({
  agencyA: '11111111-1111-4111-8111-111111111111',
  agencyB: '22222222-2222-4222-8222-222222222222',
  deployment: '33333333-3333-4333-8333-333333333333',
  runtime: '44444444-4444-4444-8444-444444444444',
  worker: '55555555-5555-4555-8555-555555555555',
  event: '66666666-6666-4666-8666-666666666666',
  operation: '77777777-7777-4777-8777-777777777777',
});

let pool;
let repositoryPool;
let secondRepositoryPool;
let tenantPool;
let secondTenantPool;
let scannerIdentityPool;
let policyWorkerIdentityPool;
let policyExtractionIntegrationPool;
let tempDirectory;
let networkCreated = false;
let containerCreated = false;
const benchmarkPools = [];
const apiTenantPools = [];
const apiProcesses = [];
const additionalContainers = [];
const checks = [];
const measurements = {};
let tenantApiConfigs = [];
let startTenantApiForSmoke;
let tenantAppRolePassword;
const tenantApiSmokeClaimIds = {};

async function startDedicatedTenantApi(config) {
  const child = fork(path.resolve('server/control-plane/tenant-api-smoke-child.js'), [], {
    cwd: process.cwd(),
    env: { ...process.env, OCS_TENANT_API_SMOKE_CONFIG: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  apiProcesses.push(child);
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Dedicated tenant API ${config.label} did not become ready.`)), 30000);
    child.once('message', (message) => {
      clearTimeout(timeout);
      if (message?.type === 'ready' && typeof message.address === 'string' && Number.isInteger(message.pid)) resolve({ child, address: message.address, pid: message.pid, exited });
      else reject(new Error(`Dedicated tenant API ${config.label} failed: ${message?.message ?? 'unknown startup failure'}`));
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Dedicated tenant API ${config.label} exited before readiness (code ${code}).`));
    });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

async function stopDedicatedTenantApi(child) {
  if (!child?.connected) return;
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      finish();
    }, 10000);
    child.once('message', (message) => {
      if (message?.type !== 'closed') return;
      finish();
    });
    child.once('error', finish);
    child.once('exit', finish);
    try {
      child.send({ type: 'stop' }, (error) => { if (error) finish(); });
    } catch { finish(); }
  });
}

async function startLeasedTenantApiProcess(config) {
  const child = fork(path.resolve('server/test/control-plane/tenant-api-leased-smoke-child.js'), [], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH ?? '', OCS_RUNTIME: 'local-development', OCS_TENANT_LEASE_API_CONFIG: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  apiProcesses.push(child);
  let childStderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { childStderr = `${childStderr}${chunk}`.slice(-1200); });
  const messages = [];
  const waiters = new Map();
  let currentLease;
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  child.on('message', (message) => {
    messages.push(message);
    if (message?.lease) currentLease = message.lease;
    const waiter = waiters.get(message?.type);
    if (waiter) {
      waiters.delete(message.type);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    }
  });
  const waitFor = (type, timeoutMs = 10000) => {
    const existing = messages.find((message) => message?.type === type);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(type);
        const observed = messages.map(({ type: messageType, step }) => step ? `${messageType}:${step}` : messageType).join(',');
        reject(new Error(`Leased tenant API did not report ${type}; observed=${observed || 'none'}${childStderr ? `: ${childStderr.trim()}` : ''}`));
      }, timeoutMs);
      waiters.set(type, { resolve, reject, timer });
    });
  };
  const firstMessage = await Promise.race([waitFor('ready'), waitFor('error').then((message) => { throw new Error(`Leased tenant API startup failed for ${config.label}: ${message.message}`); })]);
  for (const waiter of waiters.values()) clearTimeout(waiter.timer);
  waiters.clear();
  assert.equal(firstMessage.type, 'ready');
  assert.equal(firstMessage.address.startsWith('http://127.0.0.1:'), true);
  return { child, ready: firstMessage, waitFor, exited, messages, currentLease: () => currentLease };
}

async function waitForCurrentProcessLease(provider, process, attempts = 30, intervalMs = 10) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const lease = process.currentLease();
    if (lease && await provider.assertCurrent(lease)) return lease;
    await delay(intervalMs);
  }
  return undefined;
}

try {
  // Fail instead of pulling an image or reaching a registry from this local-only smoke test.
  docker(['image', 'inspect', image]);
  docker(['network', 'create', network]);
  networkCreated = true;
  const password = randomBytes(24).toString('base64url');
  docker([
    'run', '--detach', '--rm', '--name', container, '--pull=never', '--network', network,
    '--publish', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
    '--health-cmd', 'pg_isready -U postgres', '--health-interval', '1s', '--health-timeout', '1s', '--health-retries', '30',
    '--env', `POSTGRES_PASSWORD=${password}`, image,
  ]);
  containerCreated = true;
  const published = docker(['port', container, '5432/tcp']);
  const portMatch = published.match(/^127\.0\.0\.1:(\d+)$/m);
  assert.ok(portMatch, 'PostgreSQL test port must bind only to loopback');
  const connectionString = `postgres://postgres:${password}@127.0.0.1:${portMatch[1]}/postgres`;
  pool = new Pool({ connectionString, max: 2 });

  let connected = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      await pool.query('SELECT 1');
      connected = true;
      break;
    } catch {
      await delay(500);
    }
  }
  assert.ok(connected, 'Disposable local PostgreSQL did not become ready');

  const statementTimeoutPool = new Pool({ connectionString, max: 1, statement_timeout: 25 });
  try {
    await assert.rejects(statementTimeoutPool.query('SELECT pg_sleep(0.1)'), (error) => error?.code === '57014');
  } finally {
    await statementTimeoutPool.end();
  }
  assert.equal(PRODUCTION_DATABASE_STATEMENT_TIMEOUT_MS, 10_000, 'the production pool uses the same PostgreSQL server-side timeout mechanism at its bounded default');
  checks.push('PostgreSQL server-side statement_timeout cancels an in-flight query; production pool sets a 10 second deadline');

  const first = await migrateControlPlaneDatabase({ pool });
  assert.deepEqual(first, { appliedCount: 10, backfilledCount: 0, migrationCount: 10 });
  const second = await migrateControlPlaneDatabase({ pool });
  assert.equal(second.appliedCount, 0);
  assert.equal(second.migrationCount, 10);
  checks.push('migrator applies once and safely replays');

  await pool.query("INSERT INTO ocs_control.resource_owners (resource_id,agency_id,resource_kind) VALUES ('db-agency-a',$1,'database'),('db-agency-b',$2,'database')", [ids.agencyA, ids.agencyB]);
  const manifest1 = Buffer.from(JSON.stringify({ resourceBindings: { database: 'db-agency-a' }, workerRuntimeIds: {} }));
  await pool.query("INSERT INTO ocs_control.tenant_deployments (deployment_id,agency_id,generation,status,runtime_id,public_origin,release_id,manifest_payload,manifest_signature,manifest_key_id,manifest_sha256) VALUES ($1,$2,1,'draft',$3,'https://agency-a.example.test','test-release',$4,$5,'test-key',$6)", [ids.deployment, ids.agencyA, ids.runtime, manifest1, Buffer.alloc(64), Buffer.alloc(32)]);
  await pool.query("INSERT INTO ocs_control.tenant_deployment_resources (deployment_id,agency_id,resource_kind,resource_id) VALUES ($1,$2,'database','db-agency-a')", [ids.deployment, ids.agencyA]);
  await assert.rejects(pool.query("INSERT INTO ocs_control.tenant_deployment_resources (deployment_id,agency_id,resource_kind,resource_id) VALUES ($1,$2,'database','db-agency-b')", [ids.deployment, ids.agencyA]));
  await pool.query("INSERT INTO ocs_control.tenant_deployment_workers (deployment_id,worker_kind,runtime_id) VALUES ($1,'idempotencyRetention',$2)", [ids.deployment, ids.worker]);
  await pool.query("INSERT INTO ocs_control.tenant_deployment_workers (deployment_id,worker_kind,runtime_id) VALUES ($1,'backupRestoreSessionReconciliation',$2)", [ids.deployment, randomUUID()]);
  await assert.rejects(pool.query("INSERT INTO ocs_control.tenant_deployment_workers (deployment_id,worker_kind,runtime_id) VALUES ($1,'rateLimitRetention',$2)", [ids.deployment, ids.worker]));
  checks.push('tenant resource ownership and worker runtime uniqueness constraints');

  const restoreSessionRepository = createBackupRestoreSessionRepository({ pool });
  const restoreSessionId = randomUUID();
  const restoreArtifactId = randomUUID();
  const expiredAt = new Date(Date.now() - 60_000).toISOString();
  const restoreScope = { agencyId: ids.agencyA, deploymentId: ids.deployment, databaseResourceId: 'db-agency-a' };
  await restoreSessionRepository.registerIntent({ sessionId: restoreSessionId, ...restoreScope, artifactId: restoreArtifactId, expiresAt: expiredAt });
  await restoreSessionRepository.registerIntent({ sessionId: restoreSessionId, ...restoreScope, artifactId: restoreArtifactId, expiresAt: expiredAt });
  await restoreSessionRepository.markPrepared({ sessionId: restoreSessionId, sessionHandle: 'scratch-db-session' });
  const expiredSessions = await restoreSessionRepository.listExpired({ ...restoreScope, now: new Date().toISOString(), limit: 10 });
  assert.equal(expiredSessions.length, 1);
  assert.equal(expiredSessions[0].sessionId, restoreSessionId);
  assert.deepEqual(await restoreSessionRepository.listExpired({ agencyId: ids.agencyB, deploymentId: ids.deployment, databaseResourceId: 'db-agency-b', now: new Date().toISOString(), limit: 10 }), []);
  await assert.rejects(restoreSessionRepository.registerIntent({ sessionId: randomUUID(), ...restoreScope, databaseResourceId: 'db-agency-b', artifactId: randomUUID(), expiresAt: expiredAt }));
  await restoreSessionRepository.markRemoved({ sessionId: restoreSessionId, removedAt: new Date().toISOString() });
  await restoreSessionRepository.markRemoved({ sessionId: restoreSessionId, removedAt: new Date().toISOString() });
  assert.deepEqual(await restoreSessionRepository.listExpired({ ...restoreScope, now: new Date().toISOString(), limit: 10 }), []);
  assert.equal(await restoreSessionRepository.registerIntent({ sessionId: restoreSessionId, ...restoreScope, artifactId: restoreArtifactId, expiresAt: expiredAt }), false);
  await assert.rejects(pool.query("UPDATE ocs_control.tenant_backup_restore_sessions SET database_resource_id='db-agency-b' WHERE session_id=$1", [restoreSessionId]));
  await assert.rejects(pool.query("UPDATE ocs_control.tenant_backup_restore_sessions SET removed_at=removed_at + interval '1 second' WHERE session_id=$1", [restoreSessionId]));
  const restoreSessionGrants = await pool.query("SELECT has_table_privilege('public','ocs_control.tenant_backup_restore_sessions','SELECT') AS table_select");
  assert.equal(restoreSessionGrants.rows[0].table_select, false);
  await pool.query('CREATE TABLE ocs_control.synthetic_restore_cleanup_effects(session_id uuid PRIMARY KEY)');
  const crashSessions = ['intent', 'prepared', 'after-cleanup'].map((crashStage) => ({
    crashStage, sessionId: randomUUID(), ...restoreScope, artifactId: randomUUID(), expiresAt: expiredAt,
  }));
  for (const crashSession of crashSessions) {
    try {
      execFileSync(process.execPath, [path.resolve('server/control-plane/backup-restore-session-crash-child.js'), JSON.stringify(crashSession)], {
        encoding: 'utf8', stdio: ['ignore', 'ignore', 'ignore'], timeout: 5000,
        env: { PATH: process.env.PATH ?? '', OCS_RESTORE_SESSION_TEST_DATABASE_URL: connectionString },
      });
      assert.fail(`synthetic restore worker must terminate at ${crashSession.crashStage}`);
    } catch (error) {
      assert.equal(error.status, crashSession.crashStage === 'intent' ? 72 : crashSession.crashStage === 'prepared' ? 73 : 74);
    }
  }
  let physicalCleanupCalls = 0;
  const crashTarget = createAgencyScopedBackupRestoreTarget({
    agencyId: restoreScope.agencyId, deploymentId: restoreScope.deploymentId,
    databaseResourceId: restoreScope.databaseResourceId,
    async prepare() { throw new Error('not used in reconciliation'); },
    async restore() { throw new Error('not used in reconciliation'); },
    async verify() { throw new Error('not used in reconciliation'); },
    async cleanup({ sessionId, sessionHandle }) {
      assert.ok(crashSessions.some((session) => session.sessionId === sessionId));
      const crashSession = crashSessions.find((session) => session.sessionId === sessionId);
      assert.equal(sessionHandle, crashSession.crashStage === 'intent' ? undefined : `scratch-${sessionId}`);
      physicalCleanupCalls += 1;
      await pool.query('INSERT INTO ocs_control.synthetic_restore_cleanup_effects(session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING', [sessionId]);
      return { removed: true };
    },
  });
  const recoveredCrashSession = await reconcileExpiredBackupRestoreSessions({
    ledger: restoreSessionRepository, target: crashTarget, scope: restoreScope, now: new Date().toISOString(), limit: 10,
  });
  assert.deepEqual(recoveredCrashSession, { examined: 3, removed: 3 });
  assert.equal(physicalCleanupCalls, 3);
  const cleanupEffects = await pool.query('SELECT count(*)::int AS count FROM ocs_control.synthetic_restore_cleanup_effects');
  assert.equal(cleanupEffects.rows[0].count, 3, 'cleanup after a lost ledger acknowledgement is idempotent by session ID');
  assert.deepEqual(await restoreSessionRepository.listExpired({ ...restoreScope, now: new Date().toISOString(), limit: 10 }), []);

  await pool.query('CREATE TABLE ocs_control.synthetic_restore_target_sessions(session_id uuid PRIMARY KEY,artifact_id uuid NOT NULL,restored boolean NOT NULL DEFAULT false)');
  const e2eArtifactId = randomUUID();
  const e2eKeyId = 'e2e-backup-v1';
  const e2eKeyBytes = randomBytes(32);
  const e2eKeyRing = parseBackupEncryptionKeyRing(JSON.stringify({ activeKeyId: e2eKeyId, keys: { [e2eKeyId]: e2eKeyBytes.toString('base64url') } }));
  const syntheticDump = Buffer.from('synthetic full restore worker integration payload');
  const e2eEnvelope = encryptBackupArtifact(syntheticDump, { keyId: e2eKeyId, key: e2eKeyBytes });
  syntheticDump.fill(0);
  const e2eDigest = createHash('sha256').update(e2eEnvelope).digest('hex');
  const e2eCreatedAt = new Date(Date.now() - 1000).toISOString();
  const e2eRetentionUntil = new Date(Date.now() + 3_600_000).toISOString();
  const e2eMetadata = {
    artifactId: e2eArtifactId, keyId: e2eKeyId, createdAt: e2eCreatedAt, retentionUntil: e2eRetentionUntil,
    byteSize: e2eEnvelope.length, sha256: e2eDigest,
  };
  const e2eCatalog = createBackupArtifactCatalogAdapter({
    async readSnapshot() {
      const observedAt = new Date().toISOString();
      return {
        snapshotId: randomUUID(), revision: 1, capturedAt: observedAt, complete: true,
        writerSetComplete: true, writers: [{ id: 'e2e-backup-writer', status: 'stopped', activeKeyId: e2eKeyId, observedAt }],
        artifacts: [{ id: e2eArtifactId, keyId: e2eKeyId, status: 'available', createdAt: e2eCreatedAt,
          retentionUntil: e2eRetentionUntil, byteSize: e2eEnvelope.length, sha256: e2eDigest, objectVersion: 'e2e-object-v1' }],
      };
    },
    async compareAndSwapSnapshot() { return false; },
  });
  const e2eStorage = createBackupArtifactStorageAdapter({
    async read() { return { body: Buffer.from(e2eEnvelope), metadata: e2eMetadata, version: 'e2e-object-v1' }; },
    async putIfAbsent() { return false; },
    async removeIfUnchanged({ objectVersion, sha256 }) { return { deleted: false, objectVersion, sha256 }; },
    async inspectVersion({ objectVersion, sha256 }) { return { status: 'present', objectVersion, sha256 }; },
  });
  let e2eSessionId;
  let decryptedBuffer;
  const e2eTarget = createAgencyScopedBackupRestoreTarget({
    agencyId: restoreScope.agencyId, deploymentId: restoreScope.deploymentId,
    databaseResourceId: restoreScope.databaseResourceId,
    async prepare({ sessionId, artifactId }) {
      e2eSessionId = sessionId;
      await pool.query('INSERT INTO ocs_control.synthetic_restore_target_sessions(session_id,artifact_id) VALUES ($1,$2)', [sessionId, artifactId]);
      return `e2e-scratch-${sessionId}`;
    },
    async restore({ sessionId, artifactId, dump, sessionHandle }) {
      decryptedBuffer = dump;
      assert.equal(artifactId, e2eArtifactId);
      assert.equal(sessionHandle, `e2e-scratch-${sessionId}`);
      assert.equal(dump.toString(), 'synthetic full restore worker integration payload');
      await pool.query('UPDATE ocs_control.synthetic_restore_target_sessions SET restored=true WHERE session_id=$1 AND artifact_id=$2', [sessionId, artifactId]);
      return `e2e-restore-${sessionId}`;
    },
    async verify({ sessionId, restoreHandle }) {
      assert.equal(restoreHandle, `e2e-restore-${sessionId}`);
      const result = await pool.query('SELECT restored FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [sessionId]);
      assert.equal(result.rows[0]?.restored, true);
      return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 2, rowCount: 1 };
    },
    async cleanup({ sessionId }) {
      await pool.query('DELETE FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [sessionId]);
      await pool.query('INSERT INTO ocs_control.synthetic_restore_cleanup_effects(session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING', [sessionId]);
      return { removed: true };
    },
  });
  const e2eResult = await runBackupRestoreWorker({
    artifactId: e2eArtifactId, storage: e2eStorage, catalog: e2eCatalog, keyRing: e2eKeyRing,
    target: e2eTarget, scope: restoreScope, sessionLedger: restoreSessionRepository, sessionTtlMs: 60_000,
  });
  assert.equal(e2eResult.restored, true);
  assert.equal(e2eResult.tableCount, 2);
  assert.equal(decryptedBuffer.every((byte) => byte === 0), true, 'worker clears the decrypted dump after end-to-end restore');
  const e2eSessionState = await pool.query('SELECT status,session_handle FROM ocs_control.tenant_backup_restore_sessions WHERE session_id=$1', [e2eSessionId]);
  assert.deepEqual(e2eSessionState.rows[0], { status: 'removed', session_handle: `e2e-scratch-${e2eSessionId}` });
  const remainingScratchSessions = await pool.query('SELECT count(*)::int AS count FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [e2eSessionId]);
  assert.equal(remainingScratchSessions.rows[0].count, 0);

  let failedE2eSessionId;
  let failedE2eDump;
  const failedE2eTarget = createAgencyScopedBackupRestoreTarget({
    agencyId: restoreScope.agencyId, deploymentId: restoreScope.deploymentId,
    databaseResourceId: restoreScope.databaseResourceId,
    async prepare({ sessionId, artifactId }) {
      failedE2eSessionId = sessionId;
      await pool.query('INSERT INTO ocs_control.synthetic_restore_target_sessions(session_id,artifact_id) VALUES ($1,$2)', [sessionId, artifactId]);
      return `failed-e2e-scratch-${sessionId}`;
    },
    async restore({ sessionId, dump }) { failedE2eDump = dump; return `failed-e2e-restore-${sessionId}`; },
    async verify() { throw new Error('synthetic verification failure'); },
    async cleanup({ sessionId }) {
      await pool.query('DELETE FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [sessionId]);
      await pool.query('INSERT INTO ocs_control.synthetic_restore_cleanup_effects(session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING', [sessionId]);
      return { removed: true };
    },
  });
  await assert.rejects(runBackupRestoreWorker({
    artifactId: e2eArtifactId, storage: e2eStorage, catalog: e2eCatalog, keyRing: e2eKeyRing,
    target: failedE2eTarget, scope: restoreScope, sessionLedger: restoreSessionRepository, sessionTtlMs: 60_000,
  }), /restore worker target or artifact/);
  assert.equal(failedE2eDump.every((byte) => byte === 0), true);
  const failedE2eState = await pool.query('SELECT status FROM ocs_control.tenant_backup_restore_sessions WHERE session_id=$1', [failedE2eSessionId]);
  assert.equal(failedE2eState.rows[0]?.status, 'removed');
  const failedScratch = await pool.query('SELECT count(*)::int AS count FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [failedE2eSessionId]);
  assert.equal(failedScratch.rows[0].count, 0);

  let lostAckSessionId;
  let lostAckDump;
  let loseRemovedAcknowledgement = true;
  const acknowledgementLossRepository = createBackupRestoreSessionRepository({
    pool: {
      async query(sql, values) {
        if (loseRemovedAcknowledgement && typeof sql === 'string' && sql.includes("SET status='removed'")) {
          loseRemovedAcknowledgement = false;
          throw new Error('synthetic lost durable acknowledgement');
        }
        return pool.query(sql, values);
      },
    },
  });
  const acknowledgementLossTarget = createAgencyScopedBackupRestoreTarget({
    agencyId: restoreScope.agencyId, deploymentId: restoreScope.deploymentId,
    databaseResourceId: restoreScope.databaseResourceId,
    async prepare({ sessionId, artifactId }) {
      lostAckSessionId = sessionId;
      await pool.query('INSERT INTO ocs_control.synthetic_restore_target_sessions(session_id,artifact_id) VALUES ($1,$2)', [sessionId, artifactId]);
      return `lost-ack-scratch-${sessionId}`;
    },
    async restore({ sessionId, dump }) { lostAckDump = dump; return `lost-ack-restore-${sessionId}`; },
    async verify() { return { schemaFingerprint: 'c'.repeat(64), recordFingerprint: 'd'.repeat(64), tableCount: 2, rowCount: 1 }; },
    async cleanup({ sessionId }) {
      await pool.query('DELETE FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [sessionId]);
      await pool.query('INSERT INTO ocs_control.synthetic_restore_cleanup_effects(session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING', [sessionId]);
      return { removed: true };
    },
  });
  const lostAckAt = Date.now();
  await assert.rejects(runBackupRestoreWorker({
    artifactId: e2eArtifactId, storage: e2eStorage, catalog: e2eCatalog, keyRing: e2eKeyRing,
    target: acknowledgementLossTarget, scope: restoreScope, sessionLedger: acknowledgementLossRepository,
    sessionTtlMs: 60_000, now: () => lostAckAt,
  }), /restore worker target or artifact/);
  assert.equal(lostAckDump.every((byte) => byte === 0), true);
  const awaitingReconciliation = await pool.query('SELECT status FROM ocs_control.tenant_backup_restore_sessions WHERE session_id=$1', [lostAckSessionId]);
  assert.equal(awaitingReconciliation.rows[0]?.status, 'prepared', 'failed durable acknowledgement leaves a recoverable session');
  const cleanedBeforeReconciliation = await pool.query('SELECT count(*)::int AS count FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [lostAckSessionId]);
  assert.equal(cleanedBeforeReconciliation.rows[0].count, 0, 'target cleanup completed before acknowledgement was lost');
  const recoveryNow = new Date(lostAckAt + 60_001).toISOString();
  const recoveredLostAck = await reconcileExpiredBackupRestoreSessions({
    ledger: restoreSessionRepository, target: acknowledgementLossTarget, scope: restoreScope, now: recoveryNow, limit: 10,
  });
  assert.deepEqual(recoveredLostAck, { examined: 1, removed: 1 });
  const repeatedLostAckCleanup = await reconcileExpiredBackupRestoreSessions({
    ledger: restoreSessionRepository, target: acknowledgementLossTarget, scope: restoreScope, now: recoveryNow, limit: 10,
  });
  assert.deepEqual(repeatedLostAckCleanup, { examined: 0, removed: 0 });
  const recoveredLostAckState = await pool.query('SELECT status FROM ocs_control.tenant_backup_restore_sessions WHERE session_id=$1', [lostAckSessionId]);
  assert.equal(recoveredLostAckState.rows[0]?.status, 'removed');
  const lostAckCleanupEffect = await pool.query('SELECT count(*)::int AS count FROM ocs_control.synthetic_restore_cleanup_effects WHERE session_id=$1', [lostAckSessionId]);
  assert.equal(lostAckCleanupEffect.rows[0].count, 1, 'repeated cleanup is idempotent by session ID');

  const concurrentRecoveryAt = new Date(Date.now()).toISOString();
  const concurrentExpiredAt = new Date(Date.parse(concurrentRecoveryAt) - 60_000).toISOString();
  const concurrentSessionIds = Array.from({ length: 4 }, () => randomUUID());
  for (const sessionId of concurrentSessionIds) {
    assert.equal(await restoreSessionRepository.registerIntent({
      sessionId, ...restoreScope, artifactId: e2eArtifactId, expiresAt: concurrentExpiredAt,
    }), true);
    assert.equal(await restoreSessionRepository.markPrepared({ sessionId, sessionHandle: `concurrent-scratch-${sessionId}` }), true);
  }
  let listReadCount = 0;
  let releaseConcurrentListBarrier;
  const concurrentListBarrier = new Promise((resolve) => { releaseConcurrentListBarrier = resolve; });
  const concurrentRecoveryRepository = createBackupRestoreSessionRepository({
    pool: {
      async query(sql, values) {
        const result = await pool.query(sql, values);
        if (typeof sql === 'string' && sql.includes('ORDER BY expires_at,session_id')) {
          listReadCount += 1;
          if (listReadCount === 2) releaseConcurrentListBarrier();
          await concurrentListBarrier;
        }
        return result;
      },
    },
  });
  const concurrentCleanupCalls = new Map();
  const concurrentRecoveryTarget = createAgencyScopedBackupRestoreTarget({
    agencyId: restoreScope.agencyId, deploymentId: restoreScope.deploymentId,
    databaseResourceId: restoreScope.databaseResourceId,
    async prepare() { throw new Error('not used by reconciliation'); },
    async restore() { throw new Error('not used by reconciliation'); },
    async verify() { throw new Error('not used by reconciliation'); },
    async cleanup({ sessionId }) {
      concurrentCleanupCalls.set(sessionId, (concurrentCleanupCalls.get(sessionId) ?? 0) + 1);
      await pool.query('DELETE FROM ocs_control.synthetic_restore_target_sessions WHERE session_id=$1', [sessionId]);
      await pool.query('INSERT INTO ocs_control.synthetic_restore_cleanup_effects(session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING', [sessionId]);
      return { removed: true };
    },
  });
  const concurrentFirstBatch = await Promise.all([0, 1].map(() => reconcileExpiredBackupRestoreSessions({
    ledger: concurrentRecoveryRepository, target: concurrentRecoveryTarget, scope: restoreScope,
    now: concurrentRecoveryAt, limit: 2,
  })));
  assert.deepEqual(concurrentFirstBatch, [{ examined: 2, removed: 2 }, { examined: 2, removed: 2 }]);
  assert.equal(listReadCount, 2, 'both reconcilers read a bounded page before either cleanup begins');
  assert.equal(concurrentCleanupCalls.size, 2);
  for (const calls of concurrentCleanupCalls.values()) assert.equal(calls, 2);
  const firstBatchStates = await pool.query(
    'SELECT status,count(*)::int AS count FROM ocs_control.tenant_backup_restore_sessions WHERE session_id=ANY($1::uuid[]) GROUP BY status',
    [concurrentSessionIds],
  );
  assert.deepEqual(Object.fromEntries(firstBatchStates.rows.map(({ status, count }) => [status, count])), { prepared: 2, removed: 2 });
  const concurrentSecondBatch = await Promise.all([0, 1].map(() => reconcileExpiredBackupRestoreSessions({
    ledger: concurrentRecoveryRepository, target: concurrentRecoveryTarget, scope: restoreScope,
    now: concurrentRecoveryAt, limit: 2,
  })));
  assert.deepEqual(concurrentSecondBatch, [{ examined: 2, removed: 2 }, { examined: 2, removed: 2 }]);
  for (const sessionId of concurrentSessionIds) assert.equal(concurrentCleanupCalls.get(sessionId), 2);
  const concurrentEffectCount = await pool.query(
    'SELECT count(*)::int AS count FROM ocs_control.synthetic_restore_cleanup_effects WHERE session_id=ANY($1::uuid[])',
    [concurrentSessionIds],
  );
  assert.equal(concurrentEffectCount.rows[0].count, concurrentSessionIds.length, 'duplicate concurrent cleanup attempts have one durable effect each');
  const concurrentReplay = await reconcileExpiredBackupRestoreSessions({
    ledger: restoreSessionRepository, target: concurrentRecoveryTarget, scope: restoreScope,
    now: concurrentRecoveryAt, limit: 2,
  });
  assert.deepEqual(concurrentReplay, { examined: 0, removed: 0 });
  const concurrentOtherScope = { agencyId: ids.agencyB, deploymentId: ids.deployment, databaseResourceId: 'db-agency-b' };
  let otherAgencyCleanupCalls = 0;
  const concurrentOtherAgencyTarget = createAgencyScopedBackupRestoreTarget({
    ...concurrentOtherScope,
    async prepare() { throw new Error('not used by reconciliation'); },
    async restore() { throw new Error('not used by reconciliation'); },
    async verify() { throw new Error('not used by reconciliation'); },
    async cleanup() { otherAgencyCleanupCalls += 1; return { removed: true }; },
  });
  const otherAgencyBacklog = await reconcileExpiredBackupRestoreSessions({
    ledger: restoreSessionRepository, target: concurrentOtherAgencyTarget, scope: concurrentOtherScope,
    now: concurrentRecoveryAt, limit: 2,
  });
  assert.deepEqual(otherAgencyBacklog, { examined: 0, removed: 0 });
  assert.equal(otherAgencyCleanupCalls, 0, 'one agency cannot reconcile another agency\'s expired sessions');

  e2eEnvelope.fill(0);
  e2eKeyBytes.fill(0);
  await pool.query('DROP TABLE ocs_control.synthetic_restore_target_sessions');
  await pool.query('DROP TABLE ocs_control.synthetic_restore_cleanup_effects');
  checks.push('crash/lost-ack recovery and concurrent bounded reconcilers are idempotent; end-to-end encrypted restore worker passes success/failure cleanup against durable PostgreSQL ledger');

  await assert.rejects(pool.query("UPDATE ocs_control.resource_owners SET resource_id='changed' WHERE resource_id='db-agency-a'"));
  await assert.rejects(pool.query("DELETE FROM ocs_control.resource_owners WHERE resource_id='db-agency-a'"));
  const manifest2 = Buffer.from(JSON.stringify({ resourceBindings: { database: 'db-agency-a' }, workerRuntimeIds: {}, note: 'synthetic' }));
  await pool.query("UPDATE ocs_control.tenant_deployments SET generation=2,status='provisioned',manifest_payload=$2 WHERE deployment_id=$1", [ids.deployment, manifest2]);
  const manifest3 = Buffer.from(JSON.stringify({ resourceBindings: { database: 'db-agency-b' }, workerRuntimeIds: {}, note: 'synthetic' }));
  await assert.rejects(pool.query("UPDATE ocs_control.tenant_deployments SET generation=3,manifest_payload=$2 WHERE deployment_id=$1", [ids.deployment, manifest3]));
  const deployment = await pool.query('SELECT generation,status FROM ocs_control.tenant_deployments WHERE deployment_id=$1', [ids.deployment]);
  assert.deepEqual(deployment.rows[0], { generation: '2', status: 'provisioned' });
  checks.push('append-only and deployment identity triggers reject tampering while allowing valid generation transitions');

  await pool.query("INSERT INTO ocs_control.tenant_deployment_events (event_id,operation_id,deployment_id,agency_id,sequence,from_status,to_status,actor_id,occurred_at,previous_manifest_sha256,next_manifest_sha256,command_sha256,event_payload) VALUES ($1,$2,$3,$4,1,'draft','provisioned','synthetic-test',now(),$5,$5,$5,'{}'::jsonb)", [ids.event, ids.operation, ids.deployment, ids.agencyA, Buffer.alloc(32)]);
  await assert.rejects(pool.query('DELETE FROM ocs_control.tenant_deployment_events WHERE event_id=$1', [ids.event]));
  checks.push('deployment event append-only trigger');

  const grants = await pool.query("SELECT has_schema_privilege('public','ocs_control','USAGE') AS schema_usage, has_table_privilege('public','ocs_control.resource_owners','SELECT') AS table_select");
  assert.equal(grants.rows[0].schema_usage, false);
  assert.equal(grants.rows[0].table_select, false);
  checks.push('PUBLIC has no schema usage or table read grants');

  tempDirectory = await mkdtemp(path.join(os.tmpdir(), 'ocs-control-migration-'));
  await copyFile(migration, path.join(tempDirectory, '001_tenant_deployment_registry.sql'));
  await copyFile(signingKeyMigration, path.join(tempDirectory, '002_signing_key_state.sql'));
  await copyFile(resourceAttestationKeyMigration, path.join(tempDirectory, '003_resource_attestation_key_lifecycle.sql'));
  await copyFile(resourceAttestationIncidentMigration, path.join(tempDirectory, '004_resource_attestation_key_incidents.sql'));
  await copyFile(resourceAttestationRecoveryMigration, path.join(tempDirectory, '005_resource_attestation_recovery_authority.sql'));
  await copyFile(runtimeLeaseMigration, path.join(tempDirectory, '006_runtime_lease_events.sql'));
  await copyFile(backupRestoreSessionMigration, path.join(tempDirectory, '007_backup_restore_sessions.sql'));
  await copyFile(backupRestoreReconcilerMigration, path.join(tempDirectory, '008_backup_restore_session_reconciler_worker.sql'));
  await copyFile(providerSyncWorkerMigration, path.join(tempDirectory, '009_provider_sync_worker.sql'));
  await copyFile(documentBlobRetentionWorkerMigration, path.join(tempDirectory, '010_document_blob_retention_worker.sql'));
  await writeFile(path.join(tempDirectory, '011_failure_probe.sql'), 'CREATE TABLE ocs_control.rollback_probe (id integer); SELECT 1/0;');
  await assert.rejects(migrateControlPlaneDatabase({ pool, directory: tempDirectory }));
  const rollbackProbe = await pool.query("SELECT to_regclass('ocs_control.rollback_probe') AS relation");
  const migrationRecord = await pool.query("SELECT count(*)::int AS count FROM schema_migrations WHERE name='011_failure_probe.sql'");
  assert.equal(rollbackProbe.rows[0].relation, null);
  assert.equal(migrationRecord.rows[0].count, 0);
  checks.push('failed migration rolls back DDL and migration ledger atomically');

  const appRolePassword = randomBytes(24).toString('base64url');
  tenantAppRolePassword = appRolePassword;
  await pool.query(`CREATE ROLE ocs_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${appRolePassword}'`);
  const poolTimeoutAgencyId = randomUUID();
  const poolTimeoutRuntimeId = randomUUID();
  const poolTimeoutManifest = {
    schemaVersion: 1, deploymentId: randomUUID(), agencyId: poolTimeoutAgencyId, generation: 1,
    status: 'active', runtimeId: poolTimeoutRuntimeId, publicOrigin: 'https://pool-timeout.example.test', releaseId: 'ocs-pool-timeout-smoke',
    resourceBindings: { database: 'db:pool-timeout-smoke', objectStorage: 'objects:pool-timeout-smoke', encryptionKeys: 'keys:pool-timeout-smoke', workerQueue: 'queue:pool-timeout-smoke', backups: 'backup:pool-timeout-smoke' },
    workerRuntimeIds: Object.fromEntries(['documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup', 'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention', 'claimExportRetention', 'contactChallengeExpiry'].map((kind) => [kind, randomUUID()])),
  };
  const poolTimeoutKeyPair = generateKeyPairSync('ed25519');
  const poolTimeoutPayload = Buffer.from(JSON.stringify(poolTimeoutManifest));
  const poolTimeoutDeployment = verifyTenantDeploymentManifestEnvelope({
    payload: poolTimeoutPayload,
    signature: sign(null, poolTimeoutPayload, poolTimeoutKeyPair.privateKey),
    keyId: 'pool-timeout-smoke',
    trustedPublicKeys: new Map([['pool-timeout-smoke', poolTimeoutKeyPair.publicKey]]),
  });
  const poolTimeoutUrl = new URL(connectionString);
  poolTimeoutUrl.username = 'ocs_app';
  poolTimeoutUrl.password = '';
  poolTimeoutUrl.searchParams.set('sslmode', 'verify-full');
  let timedPool;
  let observedPoolQueryCode;
  let observedPoolStatementSetting;
  let observedPoolLoginQueryCode;
  class TimedProductionPool extends Pool {
    constructor(options) {
      const loopbackUrl = new URL(options.connectionString);
      assert.equal(loopbackUrl.hostname, '127.0.0.1', 'the production-pool fixture must connect only to the disposable loopback database');
      loopbackUrl.searchParams.delete('sslmode');
      super({ ...options, connectionString: loopbackUrl.toString(), ssl: false });
      timedPool = this;
    }
    async query(text, ...args) {
      if (typeof text === 'string' && text.includes('session_user AS login_role')) {
        try { return await super.query(text, ...args); }
        catch (error) { observedPoolLoginQueryCode = `${error?.name ?? 'Error'}:${error?.message ?? 'unknown'}`; throw error; }
      }
      if (typeof text === 'string' && text.startsWith('SELECT name, checksum FROM schema_migrations')) {
        observedPoolStatementSetting = (await super.query("SELECT current_setting('statement_timeout') AS timeout")).rows[0]?.timeout;
        try { return await super.query('SELECT pg_sleep(0.1)'); }
        catch (error) { observedPoolQueryCode = error?.code; throw error; }
      }
      return super.query(text, ...args);
    }
    async end() { this.wasEnded = true; return super.end(); }
  }
  await assert.rejects(createProductionDatabasePool({
    config: {
      runtime: 'production', agencyId: poolTimeoutAgencyId, runtimeId: poolTimeoutRuntimeId,
      deploymentGeneration: 1, releaseId: poolTimeoutManifest.releaseId,
      publicOrigin: poolTimeoutManifest.publicOrigin, databaseLoginRole: 'ocs_app',
      databaseUrl: poolTimeoutUrl.toString(),
    },
    tenantDeployment: poolTimeoutDeployment,
    secretBundle: { databaseLoginRole: 'ocs_app', databasePassword: Buffer.from(appRolePassword), rateLimitHmacKeyRing: { activeKeyId: 'v2', keys: new Map([['v2', Buffer.alloc(32, 7)]]) } },
    PoolClass: TimedProductionPool,
    statementTimeoutMs: 25,
    cleanupTimeoutMs: 1_000,
  }), /could not be safely configured or verified/);
  assert.equal(observedPoolLoginQueryCode, undefined, 'the synthetic least-privilege login check reaches PostgreSQL successfully');
  assert.equal(observedPoolStatementSetting, '25ms', 'the production pool deadline is installed in PostgreSQL session state');
  assert.equal(observedPoolQueryCode, '57014', 'a preflight query is cancelled by PostgreSQL instead of hanging');
  assert.equal(timedPool.wasEnded, true, 'the failed real pool is closed before startup returns a generic error');
  checks.push('createProductionDatabasePool authenticates the synthetic least-privilege login, cancels a suspended schema preflight with SQLSTATE 57014, closes its PostgreSQL pool, and fails closed');
  await pool.query('CREATE ROLE ocs_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS');
  await pool.query('CREATE DATABASE ocs_tenant_identity_smoke');
  const tenantUrl = new URL(connectionString);
  tenantUrl.pathname = '/ocs_tenant_identity_smoke';
  tenantPool = new Pool({ connectionString: tenantUrl.toString(), max: 2 });
  await pool.query('CREATE DATABASE ocs_tenant_identity_second_smoke');
  const secondTenantUrl = new URL(connectionString);
  secondTenantUrl.pathname = '/ocs_tenant_identity_second_smoke';
  secondTenantPool = new Pool({ connectionString: secondTenantUrl.toString(), max: 2 });
  const identityAgencyId = '99999999-9999-4999-8999-999999999999';
  const secondIdentityAgencyId = '11111111-1111-4111-8111-222222222222';
  const identityResourceId = 'db:dedicated-agency-synthetic';
  const secondIdentityResourceId = 'db:dedicated-agency-second-synthetic';
  const identitySql = await readFile(path.resolve('server/db/migrations/315_dedicated_runtime_database_identity.sql'), 'utf8');
  const scannerIdentitySql = await readFile(path.resolve('server/db/migrations/322_scanner_dedicated_database_identity_check.sql'), 'utf8');
  const policyWorkerIdentitySql = await readFile(path.resolve('server/db/migrations/323_policy_worker_dedicated_database_identity_check.sql'), 'utf8');
  await pool.query('CREATE ROLE ocs_scanner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS');
  await pool.query('CREATE ROLE ocs_policy_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS');
  const prepareTenantIdentityDatabase = async (database, agencyId) => {
    await database.query('CREATE TABLE agencies (id uuid PRIMARY KEY, status text NOT NULL)');
    await database.query("CREATE FUNCTION app_current_agency() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('ocs.agency_id', true), '')::uuid $$");
    await database.query('GRANT USAGE ON SCHEMA public TO ocs_app');
    await database.query('GRANT SELECT ON agencies TO ocs_app');
    await database.query("INSERT INTO agencies (id,status) VALUES ($1,'active')", [agencyId]);
    await database.query(identitySql);
    await database.query(scannerIdentitySql);
    await database.query(policyWorkerIdentitySql);
  };
  await prepareTenantIdentityDatabase(tenantPool, identityAgencyId);
  await prepareTenantIdentityDatabase(secondTenantPool, secondIdentityAgencyId);
  const identityKeys = generateKeyPairSync('ed25519');
  const identityManifest = {
    schemaVersion: 1,
    deploymentId: randomUUID(),
    agencyId: identityAgencyId,
    generation: 1,
    status: 'provisioning',
    runtimeId: randomUUID(),
    publicOrigin: 'https://synthetic-agency.example.test',
    releaseId: 'smoke-release',
    resourceBindings: {
      database: identityResourceId,
      objectStorage: `objects:${randomUUID()}`,
      encryptionKeys: `keys:${randomUUID()}`,
      workerQueue: `queue:${randomUUID()}`,
      backups: `backups:${randomUUID()}`,
    },
    workerRuntimeIds: Object.fromEntries([
      'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
      'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
      'claimExportRetention', 'contactChallengeExpiry',
    ].map((kind) => [kind, randomUUID()])),
  };
  const secondIdentityManifest = {
    ...identityManifest,
    deploymentId: randomUUID(),
    agencyId: secondIdentityAgencyId,
    runtimeId: randomUUID(),
    publicOrigin: 'https://synthetic-agency-second.example.test',
    resourceBindings: { ...identityManifest.resourceBindings, database: secondIdentityResourceId },
  };
  const identityPayload = Buffer.from(JSON.stringify(identityManifest));
  const identitySignature = sign(null, identityPayload, identityKeys.privateKey);
  const secondIdentityPayload = Buffer.from(JSON.stringify(secondIdentityManifest));
  const secondIdentitySignature = sign(null, secondIdentityPayload, identityKeys.privateKey);
  const identityTrustedKeys = new Map([['smoke-identity-key', identityKeys.publicKey]]);
  const identityEnvelope = { payload: identityPayload, signature: identitySignature, keyId: 'smoke-identity-key' };
  const secondIdentityEnvelope = { payload: secondIdentityPayload, signature: secondIdentitySignature, keyId: 'smoke-identity-key' };
  const createIdentityDatabaseAdapter = (expectedAgencyId, expectedResourceId, database) => ({
    async openDedicatedDatabase({ agencyId: targetAgencyId, databaseResourceId: targetResourceId }) {
      assert.equal(targetAgencyId, expectedAgencyId);
      assert.equal(targetResourceId, expectedResourceId);
      return { databaseResourceId: targetResourceId, pool: database, async close() {} };
    },
  });
  const identityDatabaseAdapter = createIdentityDatabaseAdapter(identityAgencyId, identityResourceId, tenantPool);
  const secondIdentityDatabaseAdapter = createIdentityDatabaseAdapter(secondIdentityAgencyId, secondIdentityResourceId, secondTenantPool);
  const [marker, secondMarker] = await Promise.all([
    provisionTenantRuntimeIdentityFromControlPlane({ envelope: identityEnvelope, trustedPublicKeys: identityTrustedKeys, databaseAdapter: identityDatabaseAdapter }),
    provisionTenantRuntimeIdentityFromControlPlane({ envelope: secondIdentityEnvelope, trustedPublicKeys: identityTrustedKeys, databaseAdapter: secondIdentityDatabaseAdapter }),
  ]);
  assert.equal(marker.created, true);
  assert.equal(secondMarker.created, true);
  const [markerReplay, secondMarkerReplay] = await Promise.all([
    provisionTenantRuntimeIdentityFromControlPlane({ envelope: identityEnvelope, trustedPublicKeys: identityTrustedKeys, databaseAdapter: identityDatabaseAdapter }),
    provisionTenantRuntimeIdentityFromControlPlane({ envelope: secondIdentityEnvelope, trustedPublicKeys: identityTrustedKeys, databaseAdapter: secondIdentityDatabaseAdapter }),
  ]);
  assert.equal(markerReplay.created, false);
  assert.equal(secondMarkerReplay.created, false);
  assert.deepEqual(await assertProductionAgencyBinding({ database: tenantPool, agencyId: identityAgencyId, databaseResourceId: identityResourceId }), {
    agencyId: identityAgencyId, databaseResourceId: identityResourceId, status: 'active',
  });
  assert.deepEqual(await assertProductionAgencyBinding({ database: secondTenantPool, agencyId: secondIdentityAgencyId, databaseResourceId: secondIdentityResourceId }), {
    agencyId: secondIdentityAgencyId, databaseResourceId: secondIdentityResourceId, status: 'active',
  });
  await tenantPool.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, checksum text NOT NULL)');
  await tenantPool.query('GRANT SELECT ON schema_migrations TO ocs_app');
  const migrationNamesForPool = (await readdir(path.resolve('server/db/migrations'))).filter((name) => name.endsWith('.sql')).sort();
  const migrationChecksumsForPool = await Promise.all(migrationNamesForPool.map(async (name) => migrationChecksum(await readFile(path.resolve('server/db/migrations', name), 'utf8'))));
  await tenantPool.query('INSERT INTO schema_migrations (name,checksum) SELECT * FROM unnest($1::text[],$2::text[])', [migrationNamesForPool, migrationChecksumsForPool]);
  const successfulPoolManifest = { ...identityManifest, status: 'active' };
  const successfulPoolPayload = Buffer.from(JSON.stringify(successfulPoolManifest));
  const successfulPoolDeployment = verifyTenantDeploymentManifestEnvelope({
    payload: successfulPoolPayload,
    signature: sign(null, successfulPoolPayload, identityKeys.privateKey),
    keyId: 'smoke-identity-key',
    trustedPublicKeys: identityTrustedKeys,
  });
  const productionIdentityUrl = new URL(tenantUrl.toString());
  productionIdentityUrl.username = 'ocs_app';
  productionIdentityUrl.password = '';
  productionIdentityUrl.searchParams.set('sslmode', 'verify-full');
  let successfulProductionPool;
  class LocalSuccessfulProductionPool extends Pool {
    constructor(options) {
      const loopbackUrl = new URL(options.connectionString);
      assert.equal(loopbackUrl.hostname, '127.0.0.1', 'production pool success fixture uses only loopback PostgreSQL');
      loopbackUrl.searchParams.delete('sslmode');
      super({ ...options, connectionString: loopbackUrl.toString(), ssl: false });
      successfulProductionPool = this;
    }
  }
  const successfulPoolPreflight = await createProductionDatabasePool({
    config: {
      runtime: 'production', agencyId: identityAgencyId, runtimeId: identityManifest.runtimeId,
      deploymentGeneration: 1, releaseId: identityManifest.releaseId,
      publicOrigin: identityManifest.publicOrigin, databaseLoginRole: 'ocs_app',
      databaseUrl: productionIdentityUrl.toString(),
    },
    tenantDeployment: successfulPoolDeployment,
    secretBundle: {
      databaseLoginRole: 'ocs_app', databasePassword: Buffer.from(appRolePassword),
      rateLimitHmacKeyRing: { activeKeyId: 'v2', keys: new Map([['legacy', Buffer.alloc(32, 3)], ['v2', Buffer.alloc(32, 4)]]) },
    },
    PoolClass: LocalSuccessfulProductionPool,
  });
  assert.deepEqual(successfulPoolPreflight.schema, { status: 'current', migrationCount: migrationNamesForPool.length });
  assert.deepEqual(successfulPoolPreflight.agencyBinding, { agencyId: identityAgencyId, databaseResourceId: identityResourceId, status: 'active' });
  assert.equal(successfulPoolPreflight.rateLimitKeyMode, 'overlap');
  await successfulPoolPreflight.database.end();
  checks.push('createProductionDatabasePool completes login, checksum parity, signed agency binding, and overlap rate-limit selection against a disposable PostgreSQL tenant');
  const scannerIdentityUser = `ocs_scanner_identity_${process.pid}_${randomBytes(4).toString('hex')}`;
  const scannerIdentityPassword = randomBytes(24).toString('base64url');
  await pool.query(`CREATE ROLE "${scannerIdentityUser}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${scannerIdentityPassword}'`);
  await pool.query(`GRANT ocs_scanner TO "${scannerIdentityUser}"`);
  const scannerIdentityUrl = new URL(tenantUrl.toString());
  scannerIdentityUrl.username = scannerIdentityUser;
  scannerIdentityUrl.password = scannerIdentityPassword;
  scannerIdentityPool = new Pool({ connectionString: scannerIdentityUrl.toString(), max: 1 });
  assert.deepEqual(await assertProductionAgencyBinding({ database: scannerIdentityPool, agencyId: identityAgencyId, databaseResourceId: identityResourceId, databaseRole: 'ocs_scanner' }), {
    agencyId: identityAgencyId, databaseResourceId: identityResourceId, status: 'active',
  });
  await assert.rejects(assertProductionAgencyBinding({ database: scannerIdentityPool, agencyId: secondIdentityAgencyId, databaseResourceId: secondIdentityResourceId, databaseRole: 'ocs_scanner' }));
  await assert.rejects(assertProductionAgencyBinding({ database: scannerIdentityPool, agencyId: identityAgencyId, databaseResourceId: 'db:wrong-dedicated-resource', databaseRole: 'ocs_scanner' }));
  const scannerVerifierPrivileges = await tenantPool.query(`
    SELECT has_function_privilege('public','app_scanner_runtime_identity_matches(uuid,text)','EXECUTE') AS public_execute,
      has_function_privilege('ocs_scanner','app_scanner_runtime_identity_matches(uuid,text)','EXECUTE') AS scanner_execute,
      (SELECT rolcanlogin OR rolsuper OR NOT rolbypassrls FROM pg_roles WHERE rolname='ocs_runtime_identity_verifier') AS verifier_role_unsafe
  `);
  assert.deepEqual(scannerVerifierPrivileges.rows[0], { public_execute: false, scanner_execute: true, verifier_role_unsafe: false });
  const policyWorkerIdentityUser = `ocs_policy_identity_${process.pid}_${randomBytes(4).toString('hex')}`;
  const policyWorkerIdentityPassword = randomBytes(24).toString('base64url');
  await pool.query(`CREATE ROLE "${policyWorkerIdentityUser}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${policyWorkerIdentityPassword}'`);
  await pool.query(`GRANT ocs_policy_worker TO "${policyWorkerIdentityUser}"`);
  const policyWorkerIdentityUrl = new URL(tenantUrl.toString());
  policyWorkerIdentityUrl.username = policyWorkerIdentityUser;
  policyWorkerIdentityUrl.password = policyWorkerIdentityPassword;
  policyWorkerIdentityPool = new Pool({ connectionString: policyWorkerIdentityUrl.toString(), max: 1 });
  assert.deepEqual(await assertProductionAgencyBinding({ database: policyWorkerIdentityPool, agencyId: identityAgencyId, databaseResourceId: identityResourceId, databaseRole: 'ocs_policy_worker' }), {
    agencyId: identityAgencyId, databaseResourceId: identityResourceId, status: 'active',
  });
  await assert.rejects(assertProductionAgencyBinding({ database: policyWorkerIdentityPool, agencyId: secondIdentityAgencyId, databaseResourceId: secondIdentityResourceId, databaseRole: 'ocs_policy_worker' }));
  await assert.rejects(assertProductionAgencyBinding({ database: policyWorkerIdentityPool, agencyId: identityAgencyId, databaseResourceId: 'db:wrong-dedicated-resource', databaseRole: 'ocs_policy_worker' }));
  const policyVerifierPrivileges = await tenantPool.query(`
    SELECT has_function_privilege('public','app_policy_worker_runtime_database_matches(uuid,text)','EXECUTE') AS public_execute,
      has_function_privilege('ocs_policy_worker','app_policy_worker_runtime_database_matches(uuid,text)','EXECUTE') AS worker_execute
  `);
  assert.deepEqual(policyVerifierPrivileges.rows[0], { public_execute: false, worker_execute: true });
  await assert.rejects(assertProductionAgencyBinding({ database: tenantPool, agencyId: secondIdentityAgencyId, databaseResourceId: secondIdentityResourceId }));
  await assert.rejects(assertProductionAgencyBinding({ database: secondTenantPool, agencyId: identityAgencyId, databaseResourceId: identityResourceId }));
  await assert.rejects(assertProductionAgencyBinding({ database: tenantPool, agencyId: identityAgencyId, databaseResourceId: 'db:wrong-dedicated-resource' }));
  const appGrants = await tenantPool.query("SELECT has_table_privilege('ocs_app','ocs_runtime_identity','SELECT') AS can_read, has_table_privilege('ocs_app','ocs_runtime_identity','UPDATE') AS can_update, has_table_privilege('ocs_app','ocs_runtime_identity','INSERT') AS can_insert");
  assert.deepEqual(appGrants.rows[0], { can_read: true, can_update: false, can_insert: false });
  await assert.rejects(tenantPool.query('UPDATE ocs_runtime_identity SET database_resource_id=$2 WHERE agency_id=$1', [identityAgencyId, 'db:altered']));
  await assert.rejects(tenantPool.query('DELETE FROM ocs_runtime_identity WHERE agency_id=$1', [identityAgencyId]));
  checks.push('two dedicated tenant databases provision independent signed agency markers concurrently, replay idempotently, and reject cross-agency/database bindings');
  checks.push('scanner-only login verifies its exact dedicated database marker through a boolean-only SECURITY DEFINER function and cannot match another agency database');
  checks.push('policy-extraction worker login verifies only its exact dedicated database marker and cannot match another agency or resource ID');

  // T922: apply the real application schema and synthetic seed to two independent
  // agency databases, then exercise them through two separate local API processes.
  const agencyClusters = new Map();
  for (const label of ['agency-a', 'agency-b']) {
    const agencyContainer = `ocs-${label}-pg-${suffix}`;
    const agencyPostgresPassword = randomBytes(24).toString('base64url');
    docker([
      'run', '--detach', '--rm', '--name', agencyContainer, '--pull=never', '--network', network,
      '--publish', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data:rw,size=512m',
      '--health-cmd', 'pg_isready -U postgres', '--health-interval', '1s', '--health-timeout', '1s', '--health-retries', '30',
      '--env', `POSTGRES_PASSWORD=${agencyPostgresPassword}`, image,
    ]);
    additionalContainers.push(agencyContainer);
    const publishedPort = docker(['port', agencyContainer, '5432/tcp']);
    const portMatch = publishedPort.match(/^127\.0\.0\.1:(\d+)$/m);
    assert.ok(portMatch, `${label} PostgreSQL port must bind only to loopback`);
    const agencyConnectionString = `postgres://postgres:${agencyPostgresPassword}@127.0.0.1:${portMatch[1]}/postgres`;
    const adminPool = new Pool({ connectionString: agencyConnectionString, max: 2 });
    apiTenantPools.push(adminPool);
    let connected = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try { await adminPool.query('SELECT 1'); connected = true; break; }
      catch { await delay(500); }
    }
    assert.equal(connected, true, `${label} dedicated PostgreSQL cluster becomes ready`);
    await adminPool.query(`CREATE ROLE ocs_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${appRolePassword}'`);
    await adminPool.query('CREATE ROLE ocs_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS');
    agencyClusters.set(label, { adminPool, connectionString: agencyConnectionString });
  }
  const apiTenantConfigs = [
    { name: 'ocs_api_tenant_a_smoke', label: 'agency-a', agencyId: '11111111-1111-4111-8111-111111111111', actorId: '81111111-1111-4111-8111-111111111111', membershipId: '71111111-1111-4111-8111-111111111111', role: 'agency_admin', clientId: '21111111-1111-4111-8111-111111111111', propertyId: '31111111-1111-4111-8111-111111111111', policyId: '41111111-1111-4111-8111-111111111111', policyholderId: '22111111-1111-4111-8111-111111111111', claimId: '61111111-1111-4111-8111-111111111111', databaseResourceId: 'db:dedicated-agency-synthetic', ...agencyClusters.get('agency-a') },
    { name: 'ocs_api_tenant_b_smoke', label: 'agency-b', agencyId: '11111111-1111-4111-8111-222222222222', actorId: '81111111-1111-4111-8111-222222222222', membershipId: '71111111-1111-4111-8111-222222222222', role: 'adjuster', clientId: '21111111-1111-4111-8111-222222222222', propertyId: '31111111-1111-4111-8111-222222222222', policyId: '41111111-1111-4111-8111-222222222222', policyholderId: '22111111-1111-4111-8111-222222222222', claimId: '61111111-1111-4111-8111-222222222222', databaseResourceId: 'db:dedicated-agency-second-synthetic', ...agencyClusters.get('agency-b') },
  ];
  tenantApiConfigs = apiTenantConfigs;
  const seedSql = await readFile(path.resolve('server/db/seed.sql'), 'utf8');
  await Promise.all(apiTenantConfigs.map(async (tenant) => {
    await tenant.adminPool.query(`CREATE DATABASE ${tenant.name}`);
    const adminUrl = new URL(tenant.connectionString);
    adminUrl.pathname = `/${tenant.name}`;
    const migrationPool = new Pool({ connectionString: adminUrl.toString(), max: 2 });
    apiTenantPools.push(migrationPool);
    tenant.databasePool = migrationPool;
    const migrationResult = await applyMigrationsFromDirectory(migrationPool, path.resolve('server/db/migrations'));
    assert.ok(migrationResult.migrationCount >= 300, 'the complete application migration set is applied to each dedicated agency database');
    await migrationPool.query(seedSql);
    const actorFixture = (await migrationPool.query(`SELECT a.status AS agency_status,m.role,m.status AS membership_status,m.user_id,p.status AS principal_status,app_auth_principal_is_active(m.user_id) AS principal_active
      FROM memberships m JOIN agencies a ON a.id=m.agency_id JOIN auth_principals p ON p.id=m.user_id WHERE m.agency_id=$1 AND m.id=$2`, [tenant.agencyId, tenant.membershipId])).rows[0];
    assert.deepEqual(actorFixture, { agency_status: 'active', role: tenant.role, membership_status: 'active', user_id: tenant.actorId, principal_status: 'active', principal_active: true }, `synthetic actor fixture mismatch in ${tenant.label}`);
  }));

  const startTenant = async (tenant) => {
    const databaseUrl = new URL(tenant.connectionString);
    databaseUrl.pathname = `/${tenant.name}`;
    databaseUrl.username = 'ocs_app';
    databaseUrl.password = appRolePassword;
    const documentRoot = path.join(tempDirectory, tenant.label);
    await mkdir(documentRoot, { recursive: true });
    return startDedicatedTenantApi({
      label: tenant.label,
      agencyId: tenant.agencyId,
      actorId: tenant.actorId,
      membershipId: tenant.membershipId,
      role: tenant.role,
      databaseUrl: databaseUrl.toString(),
      documentRoot,
    });
  };
  startTenantApiForSmoke = startTenant;
  const [apiA, apiB] = await Promise.all(apiTenantConfigs.map(startTenant));
  const createClaim = (api, tenant, lossDate) => fetch(`${api.address}/v1/claims`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `t922-${tenant.label}-${randomUUID()}` },
    body: JSON.stringify({ clientId: tenant.clientId, propertyId: tenant.propertyId, policyId: tenant.policyId, policyholderIds: [tenant.policyholderId], lossType: 'water', lossDate, region: tenant.label === 'agency-a' ? 'FL' : 'GA' }),
  });
  const [createdClaimA, createdClaimB] = await Promise.all([
    createClaim(apiA, apiTenantConfigs[0], '2026-10-20'),
    createClaim(apiB, apiTenantConfigs[1], '2026-10-21'),
  ]);
  assert.equal(createdClaimA.status, 201, await createdClaimA.clone().text());
  assert.equal(createdClaimB.status, 201, await createdClaimB.clone().text());
  const [claimAResult, claimBResult] = await Promise.all([createdClaimA.json(), createdClaimB.json()]);
  tenantApiSmokeClaimIds['agency-a'] = claimAResult.id;
  tenantApiSmokeClaimIds['agency-b'] = claimBResult.id;
  const [agencyAClaims, agencyBClaims, agencyAClaim, crossAgencyAClaim, agencyACreatedClaim, agencyBCreatedClaim, crossAgencyACreatedClaim, crossAgencyBCreatedClaim] = await Promise.all([
    fetch(`${apiA.address}/v1/claims`),
    fetch(`${apiB.address}/v1/claims`),
    fetch(`${apiA.address}/v1/claims/${apiTenantConfigs[0].claimId}`),
    fetch(`${apiB.address}/v1/claims/${apiTenantConfigs[0].claimId}`),
    fetch(`${apiA.address}/v1/claims/${claimAResult.id}`),
    fetch(`${apiB.address}/v1/claims/${claimBResult.id}`),
    fetch(`${apiB.address}/v1/claims/${claimAResult.id}`),
    fetch(`${apiA.address}/v1/claims/${claimBResult.id}`),
  ]);
  assert.equal(agencyAClaims.status, 200, await agencyAClaims.clone().text());
  assert.equal(agencyBClaims.status, 200, await agencyBClaims.clone().text());
  assert.deepEqual((await agencyAClaims.json()).items.map((claim) => claim.id).sort(), [apiTenantConfigs[0].claimId, claimAResult.id].sort(), 'agency A API lists only its own synthetic claims');
  assert.deepEqual((await agencyBClaims.json()).items.map((claim) => claim.id).sort(), [apiTenantConfigs[1].claimId, claimBResult.id].sort(), 'agency B API lists only its own synthetic claims');
  assert.equal(agencyAClaim.status, 200, 'agency A API reads its own synthetic claim');
  assert.equal(crossAgencyAClaim.status, 404, 'agency B API cannot resolve agency A claim in its separate dedicated database');
  assert.equal(agencyACreatedClaim.status, 200, 'agency A API reads its newly created claim');
  assert.equal(agencyBCreatedClaim.status, 200, 'agency B API reads its newly created claim');
  assert.equal(crossAgencyACreatedClaim.status, 404, 'agency B API cannot resolve a newly created agency A claim');
  assert.equal(crossAgencyBCreatedClaim.status, 404, 'agency A API cannot resolve a newly created agency B claim');

  const updateClaim = async (api, tenant, claim, lossDate, key) => fetch(`${api.address}/v1/claims/${claim.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'idempotency-key': key, 'if-match': `"${claim.version}"` },
    body: JSON.stringify({ lossDate }),
  });
  const [updatedClaimA, updatedClaimB] = await Promise.all([
    updateClaim(apiA, apiTenantConfigs[0], claimAResult, '2026-10-22', `t923-update-a-${randomUUID()}`),
    updateClaim(apiB, apiTenantConfigs[1], claimBResult, '2026-10-23', `t923-update-b-${randomUUID()}`),
  ]);
  assert.equal(updatedClaimA.status, 200, await updatedClaimA.clone().text());
  assert.equal(updatedClaimB.status, 200, await updatedClaimB.clone().text());
  const [updatedClaimAResult, updatedClaimBResult] = await Promise.all([updatedClaimA.json(), updatedClaimB.json()]);
  const [readUpdatedA, readUpdatedB, crossUpdateA, crossUpdateB, staleUpdate] = await Promise.all([
    fetch(`${apiA.address}/v1/claims/${claimAResult.id}`),
    fetch(`${apiB.address}/v1/claims/${claimBResult.id}`),
    fetch(`${apiB.address}/v1/claims/${claimAResult.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'idempotency-key': `t923-cross-a-${randomUUID()}`, 'if-match': `"${claimAResult.version}"` }, body: JSON.stringify({ lossDate: '2026-10-24' }) }),
    fetch(`${apiA.address}/v1/claims/${claimBResult.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'idempotency-key': `t923-cross-b-${randomUUID()}`, 'if-match': `"${claimBResult.version}"` }, body: JSON.stringify({ lossDate: '2026-10-25' }) }),
    updateClaim(apiA, apiTenantConfigs[0], claimAResult, '2026-10-26', `t923-stale-${randomUUID()}`),
  ]);
  assert.equal((await readUpdatedA.json()).lossDate, updatedClaimAResult.lossDate);
  assert.equal((await readUpdatedB.json()).lossDate, updatedClaimBResult.lossDate);
  assert.equal(updatedClaimAResult.version, claimAResult.version + 1);
  assert.equal(updatedClaimBResult.version, claimBResult.version + 1);
  assert.equal(crossUpdateA.status, 404, 'agency B cannot update agency A claim');
  assert.equal(crossUpdateB.status, 404, 'agency A cannot update agency B claim');
  assert.equal(staleUpdate.status, 412, 'stale claim version is rejected');

  const createClient = (api, tenant) => fetch(`${api.address}/v1/clients`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `t923-client-create-${tenant.label}-${randomUUID()}` },
    body: JSON.stringify({ displayName: `Synthetic T923 client ${tenant.label}`, email: null, phone: null }),
  });
  const [newClientA, newClientB] = await Promise.all([
    createClient(apiA, apiTenantConfigs[0]),
    createClient(apiB, apiTenantConfigs[1]),
  ]);
  assert.equal(newClientA.status, 201, await newClientA.clone().text());
  assert.equal(newClientB.status, 201, await newClientB.clone().text());
  const [newClientAResult, newClientBResult] = await Promise.all([newClientA.json(), newClientB.json()]);
  const updateClient = (api, client, label) => fetch(`${api.address}/v1/clients/${client.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'if-match': `"${client.version}"`, 'idempotency-key': `t1594-client-update-${label}-${randomUUID()}` },
    body: JSON.stringify({ displayName: `Synthetic T923 edited client ${label}` }),
  });
  const [editedClientA, editedClientB] = await Promise.all([
    updateClient(apiA, newClientAResult, 'agency-a'),
    updateClient(apiB, newClientBResult, 'agency-b'),
  ]);
  assert.equal(editedClientA.status, 200, await editedClientA.clone().text());
  assert.equal(editedClientB.status, 200, await editedClientB.clone().text());
  const [editedClientAResult, editedClientBResult] = await Promise.all([editedClientA.json(), editedClientB.json()]);
  const [readEditedClientA, crossReadClientA, crossReadClientB, deletedClientA, deletedClientB] = await Promise.all([
    fetch(`${apiA.address}/v1/clients/${newClientAResult.id}`),
    fetch(`${apiB.address}/v1/clients/${newClientAResult.id}`),
    fetch(`${apiA.address}/v1/clients/${newClientBResult.id}`),
    fetch(`${apiA.address}/v1/clients/${newClientAResult.id}`, { method: 'DELETE', headers: { 'if-match': `"${editedClientAResult.version}"`, 'idempotency-key': `t1595-client-delete-a-${randomUUID()}` } }),
    fetch(`${apiB.address}/v1/clients/${newClientBResult.id}`, { method: 'DELETE', headers: { 'if-match': `"${editedClientBResult.version}"`, 'idempotency-key': `t1595-client-delete-b-${randomUUID()}` } }),
  ]);
  assert.equal(readEditedClientA.status, 200);
  assert.equal((await readEditedClientA.json()).displayName, editedClientAResult.displayName);
  assert.equal(crossReadClientA.status, 404);
  assert.equal(crossReadClientB.status, 404);
  assert.equal(deletedClientA.status, 200, await deletedClientA.clone().text());
  assert.equal(deletedClientB.status, 200, await deletedClientB.clone().text());
  const [deletedClientAResult, deletedClientBResult] = await Promise.all([deletedClientA.json(), deletedClientB.json()]);
  assert.equal(deletedClientAResult.status, 'deleted');
  assert.equal(deletedClientBResult.status, 'deleted');
  const [hiddenClientA, hiddenClientB] = await Promise.all([
    fetch(`${apiA.address}/v1/clients/${newClientAResult.id}`),
    fetch(`${apiB.address}/v1/clients/${newClientBResult.id}`),
  ]);
  assert.equal(hiddenClientA.status, 404, 'soft-deleted client is no longer readable');
  assert.equal(hiddenClientB.status, 404, 'agency B soft-deleted client is no longer readable');
  const restoreClientA = await fetch(`${apiA.address}/v1/clients/${newClientAResult.id}/restore`, {
    method: 'POST',
    headers: { 'idempotency-key': `t923-client-restore-${randomUUID()}`, 'if-match': `"${deletedClientAResult.version}"` },
  });
  assert.equal(restoreClientA.status, 200, await restoreClientA.clone().text());
  const restoredClientA = await fetch(`${apiA.address}/v1/clients/${newClientAResult.id}`);
  assert.equal(restoredClientA.status, 200, 'agency A client restore returns the synthetic client to reads');
  apiA.child.kill('SIGKILL');
  apiB.child.kill('SIGKILL');
  const [agencyAExit, agencyBExit] = await Promise.all([apiA.exited, apiB.exited]);
  assert.equal(agencyAExit.signal, 'SIGKILL');
  assert.equal(agencyBExit.signal, 'SIGKILL');
  const [restartedApiA, restartedApiB] = await Promise.all(apiTenantConfigs.map(startTenant));
  assert.notEqual(restartedApiA.pid, apiA.pid);
  assert.notEqual(restartedApiB.pid, apiB.pid);
  const [claimAfterRestartA, claimAfterRestartB, clientAfterRestartA, crossClaimAfterRestart] = await Promise.all([
    fetch(`${restartedApiA.address}/v1/claims/${claimAResult.id}`),
    fetch(`${restartedApiB.address}/v1/claims/${claimBResult.id}`),
    fetch(`${restartedApiA.address}/v1/clients/${newClientAResult.id}`),
    fetch(`${restartedApiB.address}/v1/claims/${claimAResult.id}`),
  ]);
  assert.equal(claimAfterRestartA.status, 200, 'agency A data persists through API process crash and restart');
  assert.equal(claimAfterRestartB.status, 200, 'agency B data persists through API process crash and restart');
  assert.equal(clientAfterRestartA.status, 200, 'restored client state persists through API process crash and restart');
  assert.equal(crossClaimAfterRestart.status, 404, 'restart preserves cross-agency isolation');
  await Promise.all([stopDedicatedTenantApi(restartedApiA.child), stopDedicatedTenantApi(restartedApiB.child)]);
  checks.push('two dedicated API processes can be SIGKILLed and restarted against their own persistent tenant clusters; data survives and cross-agency reads remain denied');
  checks.push('two dedicated tenant clusters and API processes support claim create/read/update with stale-version and cross-agency rejection plus client create/read/update/soft-delete/restore, while cross-agency reads/writes remain hidden');

  await pool.query('CREATE DATABASE ocs_repository_smoke');
  const repositoryUrl = new URL(connectionString);
  repositoryUrl.pathname = '/ocs_repository_smoke';
  repositoryPool = new Pool({ connectionString: repositoryUrl.toString(), max: 2 });
  const repositoryMigration = await migrateControlPlaneDatabase({ pool: repositoryPool });
  assert.equal(repositoryMigration.appliedCount, 10);
  await pool.query('CREATE DATABASE ocs_second_agency_control_plane_smoke');
  const secondRepositoryUrl = new URL(connectionString);
  secondRepositoryUrl.pathname = '/ocs_second_agency_control_plane_smoke';
  secondRepositoryPool = new Pool({ connectionString: secondRepositoryUrl.toString(), max: 2 });
  const secondRepositoryMigration = await migrateControlPlaneDatabase({ pool: secondRepositoryPool });
  assert.equal(secondRepositoryMigration.appliedCount, 10);

  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const rotatedSigningPair = generateKeyPairSync('ed25519');
  const readinessAttestationPair = generateKeyPairSync('ed25519');
  const rotatedReadinessAttestationPair = generateKeyPairSync('ed25519');
  const recoveredReadinessAttestationPair = generateKeyPairSync('ed25519');
  const recoveryAuthorityPair = generateKeyPairSync('ed25519');
  const scannerSignatureKeyV1 = generateKeyPairSync('ed25519');
  const scannerSignatureKeyV2 = generateKeyPairSync('ed25519');
  const scannerSignatureKeyV3 = generateKeyPairSync('ed25519');
  const scannerSignaturePins = (entries) => entries.map(([keyId, pair]) => ({
    keyId,
    publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }),
  }));
  const initialScannerSignaturePins = scannerSignaturePins([
    ['smoke-scanner-v1', scannerSignatureKeyV1],
    ['smoke-scanner-v2', scannerSignatureKeyV2],
  ]);
  const rotatedScannerSignaturePins = scannerSignaturePins([
    ['smoke-scanner-v2', scannerSignatureKeyV2],
    ['smoke-scanner-v3', scannerSignatureKeyV3],
  ]);
  const secondAgencySigningPair = generateKeyPairSync('ed25519');
  const secondAgencyResourceAttestationPair = generateKeyPairSync('ed25519');
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const occurredAt = '2026-11-04T15:00:00.000Z';
  const trustedPublicKeys = new Map([['smoke-test-key', publicKey], ['smoke-test-key-v2', rotatedSigningPair.publicKey]]);
  const secondAgencyTrustedPublicKeys = new Map([['smoke-second-agency-key', secondAgencySigningPair.publicKey]]);
  const trustedResourceAttestationKeys = new Map([[agencyId, new Map([
    ['smoke-provisioner', readinessAttestationPair.publicKey],
    ['smoke-provisioner-v2', rotatedReadinessAttestationPair.publicKey],
    ['smoke-provisioner-v3', recoveredReadinessAttestationPair.publicKey],
  ])]]);
  const trustedResourceAttestationRecoveryKeys = new Map([[agencyId, new Map([['smoke-recovery-authority', recoveryAuthorityPair.publicKey]])]]);
  const createSmokeRepository = (controlPlanePool) => createTenantDeploymentControlPlaneRepository({
    pool: controlPlanePool,
    trustedPublicKeys,
    trustedResourceAttestationKeys,
    trustedResourceAttestationRecoveryKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(occurredAt) },
    runtimeLeasePolicy: { maxLeaseDurationMs: 5_000 },
    activeSigningKeyId: 'smoke-test-key',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, privateKey), keyId: 'smoke-test-key' }),
  });
  const repository = createSmokeRepository(repositoryPool);
  const secondTrustedResourceAttestationKeys = new Map([[secondIdentityAgencyId, new Map([
    ['smoke-second-agency-provisioner', secondAgencyResourceAttestationPair.publicKey],
  ])]]);
  const secondAgencyRepository = createTenantDeploymentControlPlaneRepository({
    pool: secondRepositoryPool,
    trustedPublicKeys: secondAgencyTrustedPublicKeys,
    trustedResourceAttestationKeys: secondTrustedResourceAttestationKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(occurredAt) },
    runtimeLeasePolicy: { maxLeaseDurationMs: 5_000 },
    activeSigningKeyId: 'smoke-second-agency-key',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, secondAgencySigningPair.privateKey), keyId: 'smoke-second-agency-key' }),
  });
  const actorId = 'synthetic-smoke-test';
  const keyBootstrap = await initializeTenantControlPlaneSigningKeyState({
    pool: repositoryPool,
    activeSigningKeyId: 'smoke-test-key',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, privateKey), keyId: 'smoke-test-key' }),
    trustedPublicKeys,
    operationId: randomUUID(),
    actorId: 'synthetic-key-bootstrap',
    occurredAt,
  });
  assert.equal(keyBootstrap.replayed, false);
  const secondAgencySigningBootstrap = await initializeTenantControlPlaneSigningKeyState({
    pool: secondRepositoryPool,
    activeSigningKeyId: 'smoke-second-agency-key',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, secondAgencySigningPair.privateKey), keyId: 'smoke-second-agency-key' }),
    trustedPublicKeys: secondAgencyTrustedPublicKeys,
    operationId: randomUUID(),
    actorId: 'synthetic-second-agency-key-bootstrap',
    occurredAt,
  });
  assert.equal(secondAgencySigningBootstrap.replayed, false);
  const attestationBootstrap = await initializeTenantResourceAttestationKeyState({
    pool: repositoryPool, agencyId, activeKeyId: 'smoke-provisioner',
    signAttestationBytes: async (payload) => ({ signature: sign(null, payload, readinessAttestationPair.privateKey), keyId: 'smoke-provisioner' }),
    trustedResourceAttestationKeys, operationId: randomUUID(), actorId: 'synthetic-attestation-bootstrap', occurredAt,
  });
  assert.equal(attestationBootstrap.replayed, false);
  const secondAgencyAttestationBootstrap = await initializeTenantResourceAttestationKeyState({
    pool: secondRepositoryPool,
    agencyId: secondIdentityAgencyId,
    activeKeyId: 'smoke-second-agency-provisioner',
    signAttestationBytes: async (payload) => ({ signature: sign(null, payload, secondAgencyResourceAttestationPair.privateKey), keyId: 'smoke-second-agency-provisioner' }),
    trustedResourceAttestationKeys: secondTrustedResourceAttestationKeys,
    operationId: randomUUID(),
    actorId: 'synthetic-second-agency-attestation-bootstrap',
    occurredAt,
  });
  assert.equal(secondAgencyAttestationBootstrap.replayed, false);
  const attestationRotationId = randomUUID();
  const attestationRotationChallenge = createTenantResourceAttestationKeyRotationChallenge({
    agencyId, priorKeyId: 'smoke-provisioner', nextKeyId: 'smoke-provisioner-v2',
    expectedGeneration: 1, operationId: attestationRotationId, actorId: 'synthetic-attestation-rotation', occurredAt,
  });
  const attestationRotation = await repository.rotateResourceAttestationKey({
    agencyId, priorKeyId: 'smoke-provisioner', nextKeyId: 'smoke-provisioner-v2', expectedGeneration: 1,
    operationId: attestationRotationId, actorId: 'synthetic-attestation-rotation', occurredAt,
    authorizationSignature: sign(null, attestationRotationChallenge, readinessAttestationPair.privateKey),
    nextKeyProofSignature: sign(null, attestationRotationChallenge, rotatedReadinessAttestationPair.privateKey),
  });
  assert.equal(attestationRotation.replayed, false);
  assert.equal((await repository.rotateResourceAttestationKey({
    agencyId, priorKeyId: 'smoke-provisioner', nextKeyId: 'smoke-provisioner-v2', expectedGeneration: 1,
    operationId: attestationRotationId, actorId: 'synthetic-attestation-rotation', occurredAt,
    authorizationSignature: sign(null, attestationRotationChallenge, readinessAttestationPair.privateKey),
    nextKeyProofSignature: sign(null, attestationRotationChallenge, rotatedReadinessAttestationPair.privateKey),
  })).replayed, true);
  const attestationKeyUsage = await repository.readResourceAttestationKeyUsage();
  assert.equal(attestationKeyUsage.agencies[0].activeKeyId, 'smoke-provisioner-v2');
  assert.equal(attestationKeyUsage.agencies[0].generation, 2);
  checks.push('per-agency resource-attestation bootstrap, dual-signed rotation, replay, and key-reference ledger');
  const makeManifest = (
    targetAgencyId = agencyId,
    targetDatabaseResourceId = targetAgencyId === agencyId ? 'db:dedicated-agency-synthetic' : secondIdentityResourceId,
    scannerPublicKeys = initialScannerSignaturePins,
    schemaVersion = 5,
  ) => {
    const workerFields = [
      'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
      'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
      'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
      ...(schemaVersion >= 6 ? ['providerSync'] : []),
      ...(schemaVersion >= 7 ? ['documentBlobRetention'] : []),
    ];
    return ({
    schemaVersion,
    deploymentId: randomUUID(),
    agencyId: targetAgencyId,
    generation: 1,
    status: 'draft',
    runtimeId: randomUUID(),
    publicOrigin: `https://agency-${randomUUID()}.example.test`,
    releaseId: 'ocs-smoke.1',
    resourceBindings: {
      database: targetDatabaseResourceId, objectStorage: `objects:${randomUUID()}`,
      encryptionKeys: `keys:${randomUUID()}`, workerQueue: `queue:${randomUUID()}`, backups: `backup:${randomUUID()}`,
    },
    workerRuntimeIds: Object.fromEntries(workerFields.map((kind) => [kind, randomUUID()])),
    workerLeasePolicies: Object.fromEntries(workerFields.map((field) => [field, ['backup', 'documentScanner', 'documentBlobRetention'].includes(field)
      ? { ttlMs: 5000, heartbeatMs: 1000 }
      : { ttlMs: 300, heartbeatMs: 100 }])),
    apiRuntimeLeasePolicy: { ttlMs: 5000, heartbeatMs: 1000 },
    scannerSignatureProvenance: { publicKeys: scannerPublicKeys },
  });
  };
  const createDraft = async (scannerPublicKeys = initialScannerSignaturePins, schemaVersion = 5) => {
    const input = { manifest: makeManifest(agencyId, 'db:dedicated-agency-synthetic', scannerPublicKeys, schemaVersion), operationId: randomUUID(), actorId, occurredAt };
    const created = await repository.createDraft(input);
    const replay = await repository.createDraft(input);
    assert.equal(created.replayed, false);
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.manifest.scannerSignatureProvenance.publicKeys, scannerPublicKeys, 'idempotent create replay preserves v5 scanner trust pins');
    const inventory = await repository.readTenantDeploymentInventory();
    const persisted = inventory.deployments.find(({ deploymentId }) => deploymentId === created.manifest.deploymentId);
    assert.ok(persisted, 'PostgreSQL inventory returns the created authenticated deployment');
    assert.deepEqual(persisted.scannerSignatureProvenance.publicKeys, scannerPublicKeys, 'PostgreSQL inventory authenticates and preserves v5 scanner trust pins');
    return created.manifest;
  };
  const resourceAttestation = (input, keyId = 'smoke-provisioner-v2', privateKeyForKey = rotatedReadinessAttestationPair.privateKey) => {
    const payload = createTenantResourceReadinessChallenge({
      manifest: input, evidenceId: randomUUID(), providerId: 'synthetic-provider', checkedAt: occurredAt,
    });
    return { payload, signature: sign(null, payload, privateKeyForKey), keyId };
  };
  const transition = (manifest, nextStatus, generation = manifest.generation) => {
    const command = {
      deploymentId: manifest.deploymentId, nextStatus, expectedGeneration: generation,
      operationId: randomUUID(), actorId, occurredAt,
    };
    if (nextStatus === 'provisioned') {
      command.resourceAttestation = resourceAttestation({ ...manifest, generation: generation + 1, status: nextStatus });
    }
    return repository.transition(command);
  };
  const firstDeployment = await createDraft(initialScannerSignaturePins, 7);
  await transition(firstDeployment, 'provisioning');
  await transition({ ...firstDeployment, generation: 2 }, 'provisioned', 2);
  await transition({ ...firstDeployment, generation: 3 }, 'active', 3);
  const firstActiveEnvelope = await repository.readDeployment({ agencyId, runtimeId: firstDeployment.runtimeId });
  const firstVerifiedScannerDeployment = assertVerifiedTenantWorkerMatches({
    verified: verifyTenantDeploymentManifestEnvelope({ ...firstActiveEnvelope, trustedPublicKeys }),
    agencyId,
    publicOrigin: firstDeployment.publicOrigin,
    workerKind: 'document-scanner',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentScanner,
    releaseId: firstDeployment.releaseId,
  });
  const firstScannerProvenance = getTenantScannerSignatureProvenance({ verified: firstVerifiedScannerDeployment });
  const firstProductionScanner = createProductionClamAvScanner({
    scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav',
    signatureDatabaseMaxAgeHours: 24, verifiedTenantDeployment: firstVerifiedScannerDeployment,
  });
  assert.equal(isProductionClamAvScanner(firstProductionScanner), true);
  assert.deepEqual(firstScannerProvenance.publicKeys, initialScannerSignaturePins);
  const secondAgencyDraft = await secondAgencyRepository.createDraft({
    manifest: makeManifest(secondIdentityAgencyId, secondIdentityResourceId, initialScannerSignaturePins, 7),
    operationId: randomUUID(), actorId, occurredAt,
  });
  await secondAgencyRepository.transition({
    deploymentId: secondAgencyDraft.manifest.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId, occurredAt,
  });
  const secondAgencyProvisioning = { ...secondAgencyDraft.manifest, generation: 2, status: 'provisioning' };
  const secondAgencyProvisionedPayload = createTenantResourceReadinessChallenge({
    manifest: { ...secondAgencyProvisioning, generation: 3, status: 'provisioned' },
    evidenceId: randomUUID(), providerId: 'synthetic-second-agency-provider', checkedAt: occurredAt,
  });
  await secondAgencyRepository.transition({
    deploymentId: secondAgencyDraft.manifest.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: {
      payload: secondAgencyProvisionedPayload,
      signature: sign(null, secondAgencyProvisionedPayload, secondAgencyResourceAttestationPair.privateKey),
      keyId: 'smoke-second-agency-provisioner',
    },
  });
  const secondAgencyDeployment = { ...secondAgencyDraft.manifest, generation: 3, status: 'provisioned' };
  await secondAgencyRepository.transition({
    deploymentId: secondAgencyDeployment.deploymentId, nextStatus: 'active', expectedGeneration: 3,
    operationId: randomUUID(), actorId, occurredAt,
  });
  let secondAgencyActiveDeployment = { ...secondAgencyDeployment, generation: 4, status: 'active' };
  const primaryAgencyLeaseProvider = createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 5_000 });
  const secondAgencyLeaseProvider = createTenantRuntimeLeaseProvider({ repository: secondAgencyRepository, maxLeaseDurationMs: 5_000 });
  const leaseForSuspensionRace = await secondAgencyLeaseProvider.acquire({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyActiveDeployment.deploymentId,
    workerKind: 'document-blob-retention', workerRuntimeId: secondAgencyActiveDeployment.workerRuntimeIds.documentBlobRetention,
    deploymentGeneration: secondAgencyActiveDeployment.generation, leaseDurationMs: 5_000,
  });
  await secondRepositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_suspension() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status = 'active' AND NEW.status = 'suspended' THEN PERFORM pg_sleep(0.25); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await secondRepositoryPool.query('CREATE TRIGGER smoke_pause_suspension BEFORE UPDATE ON ocs_control.tenant_deployments FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_suspension()');
  const suspensionInFlight = secondAgencyRepository.transition({
    deploymentId: secondAgencyActiveDeployment.deploymentId, nextStatus: 'suspended',
    expectedGeneration: secondAgencyActiveDeployment.generation, operationId: randomUUID(), actorId, occurredAt,
  });
  await delay(40);
  const assertionDuringSuspension = secondAgencyLeaseProvider.assertCurrent(leaseForSuspensionRace);
  let sharedLeaseLockWaitObserved = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const waitState = await repositoryPool.query(`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname='ocs_second_agency_control_plane_smoke'
        AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock_shared%'
    `);
    if (waitState.rows[0]?.count > 0) {
      sharedLeaseLockWaitObserved = true;
      break;
    }
    await delay(10);
  }
  assert.equal(sharedLeaseLockWaitObserved, true, 'PostgreSQL must show the concurrent current-lease assertion blocked on the shared agency advisory lock');
  const suspension = await suspensionInFlight;
  assert.equal(suspension.manifest.status, 'suspended');
  assert.equal(await assertionDuringSuspension, false, 'shared lease assertion queued during suspension must observe committed revocation');
  await secondRepositoryPool.query('DROP TRIGGER smoke_pause_suspension ON ocs_control.tenant_deployments');
  await secondRepositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_suspension()');
  const suspendedLeaseEvents = await secondRepositoryPool.query('SELECT event_type,generation,reason_code FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [leaseForSuspensionRace.leaseId]);
  assert.deepEqual(suspendedLeaseEvents.rows.map(({ event_type, generation, reason_code }) => [event_type, Number(generation), reason_code]), [
    ['acquired', 1, null], ['revoked', 2, 'deployment_inactive'],
  ]);
  const reactivatedSecondAgencyDeployment = await secondAgencyRepository.transition({
    deploymentId: secondAgencyActiveDeployment.deploymentId, nextStatus: 'active',
    expectedGeneration: suspension.manifest.generation, operationId: randomUUID(), actorId, occurredAt,
  });
  secondAgencyActiveDeployment = reactivatedSecondAgencyDeployment.manifest;
  checks.push('PostgreSQL shared lease assertions serialize with active-to-suspended transitions; suspension revokes the lease in the same transaction and reactivation requires a fresh lease');
  const [primaryAgencyLease, secondAgencyLease] = await Promise.all([
    primaryAgencyLeaseProvider.acquire({
      agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'agency-api',
      workerRuntimeId: firstDeployment.runtimeId, deploymentGeneration: 4, leaseDurationMs: 5_000,
    }),
    secondAgencyLeaseProvider.acquire({
      agencyId: secondIdentityAgencyId, deploymentId: secondAgencyActiveDeployment.deploymentId, workerKind: 'document-blob-retention',
      workerRuntimeId: secondAgencyActiveDeployment.workerRuntimeIds.documentBlobRetention,
      deploymentGeneration: secondAgencyActiveDeployment.generation, leaseDurationMs: 5_000,
    }),
  ]);
  assert.deepEqual(await Promise.all([
    primaryAgencyLeaseProvider.assertCurrent(primaryAgencyLease),
    secondAgencyLeaseProvider.assertCurrent(secondAgencyLease),
  ]), [true, true]);
  await assert.rejects(secondAgencyLeaseProvider.acquire({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: firstDeployment.runtimeId, deploymentGeneration: 4, leaseDurationMs: 5_000,
  }), /invalid or unavailable/);
  await assert.rejects(primaryAgencyLeaseProvider.acquire({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyActiveDeployment.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: secondAgencyActiveDeployment.runtimeId, deploymentGeneration: secondAgencyActiveDeployment.generation, leaseDurationMs: 5_000,
  }), /invalid or unavailable/);
  const secondAgencyCandidateResult = await secondAgencyRepository.createDraft({
    manifest: makeManifest(secondIdentityAgencyId, secondIdentityResourceId),
    operationId: randomUUID(), actorId, occurredAt,
  });
  await secondAgencyRepository.transition({
    deploymentId: secondAgencyCandidateResult.manifest.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId, occurredAt,
  });
  const secondAgencyCandidateProvisioning = { ...secondAgencyCandidateResult.manifest, generation: 2, status: 'provisioning' };
  const secondAgencyCandidateEvidence = createTenantResourceReadinessChallenge({
    manifest: { ...secondAgencyCandidateProvisioning, generation: 3, status: 'provisioned' },
    evidenceId: randomUUID(), providerId: 'synthetic-second-agency-provider', checkedAt: occurredAt,
  });
  await secondAgencyRepository.transition({
    deploymentId: secondAgencyCandidateResult.manifest.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: {
      payload: secondAgencyCandidateEvidence,
      signature: sign(null, secondAgencyCandidateEvidence, secondAgencyResourceAttestationPair.privateKey),
      keyId: 'smoke-second-agency-provisioner',
    },
  });
  const secondAgencyPromotion = await secondAgencyRepository.promote({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyCandidateResult.manifest.deploymentId,
    expectedGeneration: 3, priorDeploymentId: secondAgencyActiveDeployment.deploymentId, priorExpectedGeneration: secondAgencyActiveDeployment.generation,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: (() => {
      const payload = createTenantResourceReadinessChallenge({
        manifest: { ...secondAgencyCandidateResult.manifest, generation: 4, status: 'active' },
        evidenceId: randomUUID(), providerId: 'synthetic-second-agency-provider', checkedAt: occurredAt,
      });
      return { payload, signature: sign(null, payload, secondAgencyResourceAttestationPair.privateKey), keyId: 'smoke-second-agency-provisioner' };
    })(),
  });
  assert.equal(await secondAgencyLeaseProvider.assertCurrent(secondAgencyLease), false);
  const secondAgencyRetentionPromotionEvents = await secondRepositoryPool.query(
    'SELECT event_type,generation,reason_code FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id',
    [secondAgencyLease.leaseId],
  );
  assert.deepEqual(secondAgencyRetentionPromotionEvents.rows.map(({ event_type, generation, reason_code }) =>
    [event_type, Number(generation), reason_code]), [
    ['acquired', 1, null], ['revoked', 2, 'deployment_replaced'],
  ], 'promotion must revoke the dedicated retention lease bound to the prior deployment');
  assert.equal(await primaryAgencyLeaseProvider.assertCurrent(primaryAgencyLease), true);
  const secondAgencyFreshLease = await secondAgencyLeaseProvider.acquire({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyPromotion.manifest.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: secondAgencyPromotion.manifest.runtimeId, deploymentGeneration: secondAgencyPromotion.manifest.generation,
    leaseDurationMs: 5_000,
  });
  assert.deepEqual(await Promise.all([
    primaryAgencyLeaseProvider.assertCurrent(primaryAgencyLease),
    secondAgencyLeaseProvider.assertCurrent(secondAgencyFreshLease),
  ]), [true, true]);
  await Promise.all([
    primaryAgencyLeaseProvider.release(primaryAgencyLease),
    secondAgencyLeaseProvider.release(secondAgencyFreshLease),
  ]);
  assert.deepEqual(await Promise.all([
    primaryAgencyLeaseProvider.assertCurrent(primaryAgencyLease),
    secondAgencyLeaseProvider.assertCurrent(secondAgencyFreshLease),
  ]), [false, false]);
  checks.push('two agencies use separate tenant databases and control planes; API and document-blob-retention leases run concurrently, cross-authority acquisition fails, and promoting agency B revokes only B while agency A remains live');
  const restoreTargetScope = Object.freeze({ agencyId, deploymentId: firstDeployment.deploymentId, databaseResourceId: firstDeployment.resourceBindings.database });
  const restoreTargetLeaseId = randomUUID();
  const restoreTargetLeasePayload = createBackupRestoreTargetLeaseChallenge({
    scope: restoreTargetScope, leaseId: restoreTargetLeaseId, generation: 1, leaseDurationMs: 30_000, issuedAt: occurredAt,
  });
  const restoreTargetLeaseAttestation = {
    keyId: 'smoke-provisioner-v2', payload: restoreTargetLeasePayload,
    signature: sign(null, restoreTargetLeasePayload, rotatedReadinessAttestationPair.privateKey),
  };
  assert.equal((await repository.verifyBackupRestoreTargetLeaseAttestation({
    scope: restoreTargetScope, leaseId: restoreTargetLeaseId, generation: 1, leaseDurationMs: 30_000,
    attestation: restoreTargetLeaseAttestation,
  })).providerKeyId, 'smoke-provisioner-v2');
  checks.push('restore target attestation is bound to the active agency database deployment and PostgreSQL key lifecycle');
  let timedTargetOpenCount = 0;
  let lateTargetOperationFinished;
  const lateTargetOperation = new Promise((resolve) => { lateTargetOperationFinished = resolve; });
  const restoreTargetProvider = createControlPlaneBackupRestoreTargetProviderAdapter({
    controlPlaneRepository: repository,
    agencyId,
    timeoutPolicy: { targetOperationMs: 20, providerCallMs: 2_000, closeDrainMs: 20 },
    onLifecycleEvent() {},
    async openDedicatedTarget({ scope }) {
      timedTargetOpenCount += 1;
      const leaseId = randomUUID();
      const makeAttestation = (generation, leaseDurationMs) => {
        const payload = createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt: occurredAt });
        return { keyId: 'smoke-provisioner-v2', payload, signature: sign(null, payload, rotatedReadinessAttestationPair.privateKey) };
      };
      const target = createAgencyScopedBackupRestoreTarget({
        ...scope,
        async prepare() { await delay(80); lateTargetOperationFinished(); return 'synthetic-scratch'; },
        async restore() { return 'synthetic-restore'; },
        async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
        async cleanup() { return { removed: true }; },
      });
      return {
        databaseResourceId: scope.databaseResourceId, target, leaseId, leaseDurationMs: 30_000, leaseGeneration: 1,
        attestation: makeAttestation(1, 30_000),
        async renew({ generation }) {
          const nextGeneration = generation + 1;
          return { generation: nextGeneration, leaseDurationMs: 30_000, attestation: makeAttestation(nextGeneration, 30_000) };
        },
        async close() {},
      };
    },
  });
  const timedTargetLease = await restoreTargetProvider.open({ scope: restoreTargetScope });
  await assert.rejects(timedTargetLease.target.prepare({}), (error) => error.code === 'BACKUP_RESTORE_TARGET_OPERATION_TIMEOUT');
  await assert.rejects(timedTargetLease.close(), /invalid or unavailable/);
  assert.equal(timedTargetOpenCount, 1, 'scope remains reserved while the timed-out target operation is unresolved');
  await lateTargetOperation;
  await timedTargetLease.close();
  const replacementTargetLease = await restoreTargetProvider.open({ scope: restoreTargetScope });
  await replacementTargetLease.close();
  checks.push('target operation timeout under PostgreSQL control-plane authority fences uncertain work and releases scope only after completion and close');
  const secondDeployment = await createDraft(rotatedScannerSignaturePins);
  await transition(secondDeployment, 'provisioning');
  await transition({ ...secondDeployment, generation: 2 }, 'provisioned', 2);
  const promoteInput = {
    agencyId, deploymentId: secondDeployment.deploymentId, expectedGeneration: 3,
    priorDeploymentId: firstDeployment.deploymentId, priorExpectedGeneration: 4,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...secondDeployment, generation: 4, status: 'active' }),
  };
  const incumbentApiLease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: firstDeployment.runtimeId, deploymentGeneration: promoteInput.priorExpectedGeneration,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  const incumbentWorkerLease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentScanner, deploymentGeneration: promoteInput.priorExpectedGeneration,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  const retentionLeaseForRelease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'document-blob-retention',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentBlobRetention, deploymentGeneration: promoteInput.priorExpectedGeneration,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  const renewedRetentionLeaseForRelease = await repository.renewRuntimeLease(retentionLeaseForRelease);
  assert.equal(renewedRetentionLeaseForRelease.generation, 2);
  assert.equal(await repository.assertRuntimeLeaseCurrent(renewedRetentionLeaseForRelease), true);
  await assert.rejects(repository.acquireRuntimeLease({
    ...retentionLeaseForRelease,
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentScanner,
    leaseId: randomUUID(),
  }), /invalid or unavailable/, 'the dedicated retention lease must reject a scanner runtime ID');
  assert.deepEqual(await repository.releaseRuntimeLease(renewedRetentionLeaseForRelease), { released: true });
  assert.equal(await repository.assertRuntimeLeaseCurrent(renewedRetentionLeaseForRelease), false);
  const incumbentRetentionLease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'document-blob-retention',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentBlobRetention, deploymentGeneration: promoteInput.priorExpectedGeneration,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  assert.equal(await repository.assertRuntimeLeaseCurrent(incumbentApiLease), true);
  assert.equal(await repository.assertRuntimeLeaseCurrent(incumbentWorkerLease), true);
  assert.equal(await repository.assertRuntimeLeaseCurrent(incumbentRetentionLease), true);
  checks.push('document blob retention lease acquires, renews, releases, and rejects a scanner runtime ID against signed schema v7');
  checks.push('per-request lease assertion authenticates the signed active deployment and active API/worker lease');
  await repositoryPool.query('ALTER TABLE ocs_control.tenant_deployment_resources DISABLE TRIGGER deployment_resources_immutable');
  try {
    await repositoryPool.query("DELETE FROM ocs_control.tenant_deployment_resources WHERE deployment_id=$1 AND resource_kind='database'", [secondDeployment.deploymentId]);
  } finally {
    await repositoryPool.query('ALTER TABLE ocs_control.tenant_deployment_resources ENABLE TRIGGER deployment_resources_immutable');
  }
  await assert.rejects(repository.promote(promoteInput), /invalid or unavailable/);
  const missingResourceReceipt = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployment_operations WHERE operation_id=$1', [promoteInput.operationId]);
  assert.equal(missingResourceReceipt.rows[0].count, 0);
  await repositoryPool.query("INSERT INTO ocs_control.tenant_deployment_resources (deployment_id,agency_id,resource_kind,resource_id) VALUES ($1,$2,'database',$3)", [secondDeployment.deploymentId, agencyId, secondDeployment.resourceBindings.database]);

  await repositoryPool.query('ALTER TABLE ocs_control.tenant_deployment_workers DISABLE TRIGGER deployment_worker_ids_immutable');
  try {
    await repositoryPool.query("DELETE FROM ocs_control.tenant_deployment_workers WHERE deployment_id=$1 AND worker_kind='backup'", [secondDeployment.deploymentId]);
  } finally {
    await repositoryPool.query('ALTER TABLE ocs_control.tenant_deployment_workers ENABLE TRIGGER deployment_worker_ids_immutable');
  }
  await assert.rejects(repository.promote(promoteInput), /invalid or unavailable/);
  const missingWorkerReceipt = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployment_operations WHERE operation_id=$1', [promoteInput.operationId]);
  assert.equal(missingWorkerReceipt.rows[0].count, 0);
  await repositoryPool.query("INSERT INTO ocs_control.tenant_deployment_workers (deployment_id,worker_kind,runtime_id) VALUES ($1,'backup',$2)", [secondDeployment.deploymentId, secondDeployment.workerRuntimeIds.backup]);

  await repositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_reject_promotion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status = 'provisioned' AND NEW.status = 'active' THEN
        RAISE EXCEPTION 'synthetic promotion failure';
      END IF;
      RETURN NEW;
    END;
    $$
  `);
  await repositoryPool.query(`CREATE TRIGGER smoke_reject_promotion BEFORE UPDATE ON ocs_control.tenant_deployments FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_reject_promotion()`);
  await assert.rejects(repository.promote(promoteInput), /synthetic promotion failure/);
  const failedPromotionState = await repositoryPool.query(
    'SELECT deployment_id,status FROM ocs_control.tenant_deployments WHERE deployment_id = ANY($1::uuid[]) ORDER BY deployment_id',
    [[firstDeployment.deploymentId, secondDeployment.deploymentId]],
  );
  assert.deepEqual(failedPromotionState.rows.map(({ deployment_id, status }) => [deployment_id, status]), [
    [firstDeployment.deploymentId, 'active'],
    [secondDeployment.deploymentId, 'provisioned'],
  ].sort(([left], [right]) => left.localeCompare(right)));
  for (const lease of [incumbentApiLease, incumbentWorkerLease, incumbentRetentionLease]) {
    const leaseEvents = await repositoryPool.query('SELECT event_type FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [lease.leaseId]);
    assert.deepEqual(leaseEvents.rows.map(({ event_type }) => event_type), ['acquired'], 'failed promotion leaves incumbent leases untouched');
  }
  await repositoryPool.query('DROP TRIGGER smoke_reject_promotion ON ocs_control.tenant_deployments');
  await repositoryPool.query('DROP FUNCTION ocs_control.smoke_reject_promotion()');
  await repositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_promotion() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status = 'provisioned' AND NEW.status = 'active' THEN PERFORM pg_sleep(0.25); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await repositoryPool.query('CREATE TRIGGER smoke_pause_promotion BEFORE UPDATE ON ocs_control.tenant_deployments FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_promotion()');
  const promotionInFlight = repository.promote(promoteInput);
  await delay(40);
  const assertionDuringPromotion = repository.assertRuntimeLeaseCurrent(incumbentApiLease);
  const renewalDuringPromotion = repository.renewRuntimeLease(incumbentWorkerLease).then(
    () => ({ renewed: true }), () => ({ renewed: false }),
  );
  const releaseDuringPromotion = repository.releaseRuntimeLease(incumbentWorkerLease);
  const retentionAssertionDuringPromotion = repository.assertRuntimeLeaseCurrent(incumbentRetentionLease);
  const retentionRenewalDuringPromotion = repository.renewRuntimeLease(incumbentRetentionLease).then(
    () => ({ renewed: true }), () => ({ renewed: false }),
  );
  const promoted = await promotionInFlight;
  const incumbentAssertionDuringPromotion = await assertionDuringPromotion;
  const incumbentRenewalDuringPromotion = await renewalDuringPromotion;
  const incumbentReleaseDuringPromotion = await releaseDuringPromotion;
  const retentionLeaseCurrentDuringPromotion = await retentionAssertionDuringPromotion;
  const retentionRenewalResultDuringPromotion = await retentionRenewalDuringPromotion;
  await repositoryPool.query('DROP TRIGGER smoke_pause_promotion ON ocs_control.tenant_deployments');
  await repositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_promotion()');
  assert.equal(incumbentAssertionDuringPromotion, false, 'request assertion queued behind promotion must observe the committed lease revocation');
  assert.deepEqual(incumbentRenewalDuringPromotion, { renewed: false }, 'renewal queued behind promotion must not revive a drained deployment lease');
  assert.deepEqual(incumbentReleaseDuringPromotion, { released: false }, 'release queued behind promotion must not append a competing terminal event');
  assert.equal(retentionLeaseCurrentDuringPromotion, false, 'dedicated retention assertion queued behind promotion must observe its revocation');
  assert.deepEqual(retentionRenewalResultDuringPromotion, { renewed: false }, 'dedicated retention renewal queued behind promotion must remain fenced');
  checks.push('request assertion, worker renewal, and release queued during atomic promotion observe the committed lease revocation');
  for (const lease of [incumbentApiLease, incumbentWorkerLease, incumbentRetentionLease]) {
    const leaseEvents = await repositoryPool.query('SELECT event_type,generation,reason_code FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [lease.leaseId]);
    assert.deepEqual(leaseEvents.rows.map(({ event_type, generation, reason_code }) => [event_type, Number(generation), reason_code]), [
      ['acquired', 1, null], ['revoked', 2, 'deployment_replaced'],
    ]);
    assert.equal(await repository.assertRuntimeLeaseCurrent(lease), false);
    await assert.rejects(repository.renewRuntimeLease(lease), /invalid or unavailable/);
  }
  await assert.rejects(repository.acquireRuntimeLease({
    agencyId,
    deploymentId: firstDeployment.deploymentId,
    workerKind: 'document-scanner',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentScanner,
    deploymentGeneration: promoteInput.priorExpectedGeneration,
    leaseId: randomUUID(),
    leaseDurationMs: 5000,
  }), /invalid or unavailable/, 'the drained signed scanner deployment cannot acquire a fresh lease after promotion');
  await assert.rejects(repository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'document-blob-retention',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentBlobRetention,
    deploymentGeneration: promoteInput.priorExpectedGeneration, leaseId: randomUUID(), leaseDurationMs: 5000,
  }), /invalid or unavailable/, 'the drained v7 retention runtime cannot acquire a fresh lease after promotion');
  const persistedReadiness = await repositoryPool.query(`
    SELECT event_payload FROM ocs_control.tenant_deployment_events WHERE event_id=$1
  `, [promoted.eventId]);
  const recordedReadiness = persistedReadiness.rows[0]?.event_payload?.resourceAttestation;
  assert.equal(recordedReadiness.keyId, 'smoke-provisioner-v2');
  assert.equal(verify(null, Buffer.from(recordedReadiness.payload, 'base64'), rotatedReadinessAttestationPair.publicKey, Buffer.from(recordedReadiness.signature, 'base64')), true);
  const missingAttestationTrust = createTenantDeploymentControlPlaneRepository({
    pool: repositoryPool, trustedPublicKeys, activeSigningKeyId: 'smoke-test-key',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, privateKey), keyId: 'smoke-test-key' }),
    trustedResourceAttestationKeys: new Map(),
  });
  const deploymentsBeforeAttestationTrustRejection = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployments');
  await assert.rejects(missingAttestationTrust.createDraft({
    manifest: makeManifest(), operationId: randomUUID(), actorId, occurredAt,
  }), /invalid or unavailable/);
  const deploymentsAfterAttestationTrustRejection = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployments');
  assert.deepEqual(deploymentsAfterAttestationTrustRejection.rows, deploymentsBeforeAttestationTrustRejection.rows);
  const promotionReplay = await repository.promote(promoteInput);
  assert.equal(promoted.manifest.status, 'active');
  assert.equal(promoted.priorManifest.status, 'draining');
  assert.equal(promotionReplay.replayed, true);
  const activeEnvelope = await repository.readDeployment({ agencyId, runtimeId: secondDeployment.runtimeId });
  const activeManifest = verifyTenantDeploymentManifestEnvelope({ ...activeEnvelope, trustedPublicKeys }).manifest;
  assert.equal(activeManifest.deploymentId, secondDeployment.deploymentId);
  assert.deepEqual(activeManifest.scannerSignatureProvenance.publicKeys, rotatedScannerSignaturePins);
  assert.deepEqual(
    activeManifest.scannerSignatureProvenance.publicKeys.map(({ keyId }) => keyId),
    ['smoke-scanner-v2', 'smoke-scanner-v3'],
    'promoted deployment retains one overlapping scanner key and adds the next synthetic key',
  );
  const promotedVerifiedScannerDeployment = assertVerifiedTenantWorkerMatches({
    verified: verifyTenantDeploymentManifestEnvelope({ ...activeEnvelope, trustedPublicKeys }),
    agencyId,
    publicOrigin: activeManifest.publicOrigin,
    workerKind: 'document-scanner',
    workerRuntimeId: activeManifest.workerRuntimeIds.documentScanner,
    releaseId: activeManifest.releaseId,
  });
  const promotedScannerProvenance = getTenantScannerSignatureProvenance({ verified: promotedVerifiedScannerDeployment });
  assert.deepEqual(promotedScannerProvenance.publicKeys, rotatedScannerSignaturePins);
  assert.notEqual(promotedScannerProvenance.audience, firstScannerProvenance.audience);
  const promotedProductionScanner = createProductionClamAvScanner({
    scannerPath: '/usr/bin/clamscan', signatureDatabasePath: '/var/lib/clamav',
    signatureDatabaseMaxAgeHours: 24, verifiedTenantDeployment: promotedVerifiedScannerDeployment,
  });
  assert.equal(isProductionClamAvScanner(promotedProductionScanner), true);
  assert.equal(assertProductionClamAvScannerMatchesTenantDeployment({
    scanner: promotedProductionScanner, verifiedTenantDeployment: promotedVerifiedScannerDeployment,
  }), true);
  assert.throws(() => assertProductionClamAvScannerMatchesTenantDeployment({
    scanner: firstProductionScanner, verifiedTenantDeployment: promotedVerifiedScannerDeployment,
  }), /deployment binding is invalid/, 'a scanner bound before promotion cannot be reused with the promoted manifest');
  const promotedApiLease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: secondDeployment.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: secondDeployment.runtimeId, deploymentGeneration: promoted.manifest.generation,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  assert.equal(await repository.assertRuntimeLeaseCurrent(promotedApiLease), true);
  for (let index = 0; index < 5; index += 1) assert.equal(await repository.assertRuntimeLeaseCurrent(promotedApiLease), true);
  const sequentialLeaseAssertionMs = [];
  for (let index = 0; index < 40; index += 1) {
    const startedAt = performance.now();
    assert.equal(await repository.assertRuntimeLeaseCurrent(promotedApiLease), true);
    sequentialLeaseAssertionMs.push(performance.now() - startedAt);
  }
  const concurrentStartedAt = performance.now();
  const concurrentLeaseAssertions = await Promise.all(Array.from({ length: 8 }, () => repository.assertRuntimeLeaseCurrent(promotedApiLease)));
  const concurrentLeaseAssertionWallMs = performance.now() - concurrentStartedAt;
  assert.ok(concurrentLeaseAssertions.every(Boolean));
  measurements.runtimeLeaseAssertion = {
    sequentialSamples: sequentialLeaseAssertionMs.length,
    sequentialP50Ms: percentile(sequentialLeaseAssertionMs, 0.50),
    sequentialP95Ms: percentile(sequentialLeaseAssertionMs, 0.95),
    sequentialMaxMs: Number(Math.max(...sequentialLeaseAssertionMs).toFixed(3)),
    concurrentRequests: concurrentLeaseAssertions.length,
    concurrentWallMs: Number(concurrentLeaseAssertionWallMs.toFixed(3)),
    note: 'synthetic local PostgreSQL 17 disposable container; indicative only, not a production SLO',
  };
  const poolMatrix = [];
  let matrixLease = promotedApiLease;
  for (const poolSize of [1, 2, 4, 8]) {
    const profilePool = new Pool({ connectionString: repositoryUrl.toString(), max: poolSize });
    benchmarkPools.push(profilePool);
    const profileRepository = createSmokeRepository(profilePool);
    for (const concurrency of [1, 2, 4, 8, 16]) {
      for (let warmup = 0; warmup < 8; warmup += 1) {
        assert.equal(await profileRepository.assertRuntimeLeaseCurrent(matrixLease), true);
      }
      const samplesMs = [];
      const requestLatencyMs = [];
      for (let round = 0; round < 5; round += 1) {
        matrixLease = await repository.renewRuntimeLease(matrixLease);
        let nextOperation = 0;
        const runWorker = async () => {
          while (true) {
            const operation = nextOperation;
            nextOperation += 1;
            if (operation >= 32) return;
            const requestStartedAt = performance.now();
            assert.equal(await profileRepository.assertRuntimeLeaseCurrent(matrixLease), true);
            requestLatencyMs.push(performance.now() - requestStartedAt);
          }
        };
        const startedAt = performance.now();
        await Promise.all(Array.from({ length: concurrency }, runWorker));
        samplesMs.push(performance.now() - startedAt);
      }
      const medianMs = percentile(samplesMs, 0.50);
      poolMatrix.push({
        poolSize,
        concurrency,
        operationsPerRound: 32,
        rounds: samplesMs.length,
        medianRoundMs: medianMs,
        operationsPerSecond: Number((32_000 / medianMs).toFixed(1)),
        requestSamples: requestLatencyMs.length,
        requestP50Ms: percentile(requestLatencyMs, 0.50),
        requestP95Ms: percentile(requestLatencyMs, 0.95),
        requestP99Ms: percentile(requestLatencyMs, 0.99),
      });
    }
  }
  measurements.runtimeLeaseAssertionPoolMatrix = {
    profiles: poolMatrix,
    note: 'one local synthetic PostgreSQL 17 disposable container; 32 reads per round, five rounds per profile; indicative only, not a production SLO',
  };
  for (const profile of poolMatrix) assert.ok(Number.isFinite(profile.operationsPerSecond) && profile.operationsPerSecond > 0);
  const backgroundRequestPool = new Pool({ connectionString: repositoryUrl.toString(), max: 4 });
  benchmarkPools.push(backgroundRequestPool);
  const backgroundRequestRepository = createSmokeRepository(backgroundRequestPool);
  const backgroundPool = new Pool({ connectionString: repositoryUrl.toString(), max: 2 });
  benchmarkPools.push(backgroundPool);
  const runAssertionBatch = async () => {
    const requestLatencies = [];
    let nextOperation = 0;
    const runWorker = async () => {
      while (true) {
        const operation = nextOperation;
        nextOperation += 1;
        if (operation >= 32) return;
        const requestStartedAt = performance.now();
        assert.equal(await backgroundRequestRepository.assertRuntimeLeaseCurrent(matrixLease), true);
        requestLatencies.push(performance.now() - requestStartedAt);
      }
    };
    const startedAt = performance.now();
    await Promise.all(Array.from({ length: 8 }, runWorker));
    return { latencyMs: requestLatencies, wallMs: performance.now() - startedAt };
  };
  const noBackgroundBatches = [];
  const backgroundBatches = [];
  const runNoBackgroundBatch = async () => {
    matrixLease = await repository.renewRuntimeLease(matrixLease);
    noBackgroundBatches.push(await runAssertionBatch());
  };
  const runBackgroundBatch = async () => {
    matrixLease = await repository.renewRuntimeLease(matrixLease);
    let backgroundLoadEnabled = true;
    const backgroundLoadWorkers = Array.from({ length: 2 }, async () => {
      while (backgroundLoadEnabled) await backgroundPool.query('SELECT pg_sleep(0.005)');
    });
    try {
      await delay(20);
      backgroundBatches.push(await runAssertionBatch());
    } finally {
      backgroundLoadEnabled = false;
      await Promise.all(backgroundLoadWorkers);
    }
  };
  for (let pair = 0; pair < 5; pair += 1) {
    if (pair % 2 === 0) {
      await runNoBackgroundBatch();
      await runBackgroundBatch();
    } else {
      await runBackgroundBatch();
      await runNoBackgroundBatch();
    }
  }
  const flattenLatencies = (batches) => batches.flatMap(({ latencyMs }) => latencyMs);
  const summarizeBatches = (batches) => {
    const latencyMs = flattenLatencies(batches);
    const wallMs = batches.map(({ wallMs }) => wallMs);
    return {
      rounds: batches.length,
      requestSamples: latencyMs.length,
      requestP50Ms: percentile(latencyMs, 0.50),
      requestP95Ms: percentile(latencyMs, 0.95),
      requestP99Ms: percentile(latencyMs, 0.99),
      medianRoundMs: percentile(wallMs, 0.50),
    };
  };
  measurements.runtimeLeaseAssertionBackgroundLoadComparison = {
    poolSize: 4,
    concurrency: 8,
    backgroundQueryWorkers: 2,
    backgroundQuery: 'SELECT pg_sleep(0.005)',
    baselineWithoutBackground: summarizeBatches(noBackgroundBatches),
    underBackgroundLoad: summarizeBatches(backgroundBatches),
    note: 'five paired rounds in alternating order; two background DB sessions; diagnostic only, not a production SLO',
  };
  checks.push('paired per-request lease benchmark completes with and without controlled background PostgreSQL queries');
  const saturatedPool = new Pool({ connectionString: repositoryUrl.toString(), max: 1, connectionTimeoutMillis: 1_000 });
  benchmarkPools.push(saturatedPool);
  await saturatedPool.query('SELECT 1');
  const heldSaturationConnection = await saturatedPool.connect();
  let exhaustedPoolLeaseAssertion;
  try {
    exhaustedPoolLeaseAssertion = await createSmokeRepository(saturatedPool).assertRuntimeLeaseCurrent(matrixLease);
  } finally {
    heldSaturationConnection.release();
  }
  assert.equal(exhaustedPoolLeaseAssertion, false, 'a saturated control-plane pool must fail the lease assertion closed');
  checks.push('lease assertion fails closed when the control-plane pool is exhausted');
  const renewReleaseLease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: secondDeployment.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: secondDeployment.workerRuntimeIds.documentScanner, deploymentGeneration: promoted.manifest.generation,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  await repositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_lease_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'renewed' THEN PERFORM pg_sleep(0.25); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await repositoryPool.query('CREATE TRIGGER smoke_pause_lease_renewal BEFORE INSERT ON ocs_control.tenant_runtime_lease_events FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_lease_renewal()');
  const renewalRaceInFlight = repository.renewRuntimeLease(renewReleaseLease);
  await delay(40);
  const staleReleaseInFlight = repository.releaseRuntimeLease(renewReleaseLease);
  const renewedRaceLease = await renewalRaceInFlight;
  const staleReleaseAfterRenewal = await staleReleaseInFlight;
  await repositoryPool.query('DROP TRIGGER smoke_pause_lease_renewal ON ocs_control.tenant_runtime_lease_events');
  await repositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_lease_renewal()');
  assert.equal(renewedRaceLease.generation, renewReleaseLease.generation + 1);
  assert.deepEqual(staleReleaseAfterRenewal, { released: false }, 'old generation cannot release a renewed lease');
  assert.equal(await repository.assertRuntimeLeaseCurrent(renewedRaceLease), true);
  const renewedRaceEvents = await repositoryPool.query('SELECT event_type,generation FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [renewReleaseLease.leaseId]);
  assert.deepEqual(renewedRaceEvents.rows.map(({ event_type, generation }) => [event_type, Number(generation)]), [['acquired', 1], ['renewed', 2]]);
  assert.equal((await repository.releaseRuntimeLease(renewedRaceLease)).released, true);

  const releaseRenewLease = await repository.acquireRuntimeLease({
    agencyId, deploymentId: secondDeployment.deploymentId, workerKind: 'policy-extraction',
    workerRuntimeId: secondDeployment.workerRuntimeIds.policyExtraction, deploymentGeneration: promoted.manifest.generation,
    leaseId: randomUUID(), leaseDurationMs: 300,
  });
  await repositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_lease_release() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'released' THEN PERFORM pg_sleep(0.08); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await repositoryPool.query('CREATE TRIGGER smoke_pause_lease_release BEFORE INSERT ON ocs_control.tenant_runtime_lease_events FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_lease_release()');
  const releaseRaceInFlight = repository.releaseRuntimeLease(releaseRenewLease);
  await delay(40);
  const renewalAfterReleaseInFlight = repository.renewRuntimeLease(releaseRenewLease).then(
    () => ({ renewed: true }), () => ({ renewed: false }),
  );
  const releaseRaceResult = await releaseRaceInFlight;
  const renewalAfterRelease = await renewalAfterReleaseInFlight;
  await repositoryPool.query('DROP TRIGGER smoke_pause_lease_release ON ocs_control.tenant_runtime_lease_events');
  await repositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_lease_release()');
  assert.deepEqual(releaseRaceResult, { released: true });
  assert.deepEqual(renewalAfterRelease, { renewed: false }, 'terminal release prevents a queued renewal');
  const releasedRaceEvents = await repositoryPool.query('SELECT event_type,generation FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [releaseRenewLease.leaseId]);
  assert.deepEqual(releasedRaceEvents.rows.map(({ event_type, generation }) => [event_type, Number(generation)]), [['acquired', 1], ['released', 2]]);
  checks.push('concurrent renewal/release uses generation fencing: stale release cannot terminate a renewal, and renewal cannot follow terminal release');

  const listenerLease = await secondAgencyLeaseProvider.acquire({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyPromotion.manifest.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: secondAgencyPromotion.manifest.runtimeId, deploymentGeneration: secondAgencyPromotion.manifest.generation,
    leaseDurationMs: 5000,
  });
  await secondRepositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_listener_lease_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'renewed' AND NEW.lease_id = '${listenerLease.leaseId}' THEN PERFORM pg_sleep(0.25); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await secondRepositoryPool.query('CREATE TRIGGER smoke_pause_listener_lease_renewal BEFORE INSERT ON ocs_control.tenant_runtime_lease_events FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_listener_lease_renewal()');
  const listenerProcess = new EventEmitter();
  let currentListenerLease = listenerLease;
  let reportListenerRenewal;
  const listenerRenewalStarted = new Promise((resolve) => { reportListenerRenewal = resolve; });
  let reportListenerClose;
  const listenerClosed = new Promise((resolve) => { reportListenerClose = resolve; });
  let listenerReleaseResult;
  await listenWithProductionShutdownHandlers({
    processRef: listenerProcess,
    app: { addHook() {}, async listen() {} },
    host: '127.0.0.1', port: 4406,
    runtimeLease: listenerLease,
    runtimeLeaseProvider: {
      async assertCurrent(lease) { return secondAgencyLeaseProvider.assertCurrent(lease); },
      async renew(lease) {
        reportListenerRenewal();
        return secondAgencyLeaseProvider.renew(lease);
      },
    },
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: listenerLease.leaseDurationMs,
    onLeaseRenewed(lease) { currentListenerLease = lease; },
    async close() {
      listenerReleaseResult = await secondAgencyLeaseProvider.release(currentListenerLease);
      reportListenerClose();
    },
  });
  try {
    await listenerRenewalStarted;
    await delay(40);
    listenerProcess.emit('SIGTERM');
    await listenerClosed;
    assert.deepEqual(listenerReleaseResult, { released: true }, 'the listener releases the generation confirmed during shutdown');
    const listenerLeaseEvents = await secondRepositoryPool.query('SELECT event_type,generation FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [listenerLease.leaseId]);
    assert.deepEqual(listenerLeaseEvents.rows.map(({ event_type, generation }) => [event_type, Number(generation)]), [
      ['acquired', 1], ['renewed', 2], ['released', 3],
    ]);
    assert.equal(await secondAgencyLeaseProvider.assertCurrent({ ...currentListenerLease, generation: currentListenerLease.generation - 1 }), false,
      'the generation before the shutdown release is fenced');
    checks.push('API SIGTERM drains a PostgreSQL-backed renewal and releases the newest confirmed agency lease generation');
  } finally {
    if (listenerProcess.listenerCount('SIGTERM')) listenerProcess.emit('SIGTERM');
    await secondRepositoryPool.query('DROP TRIGGER smoke_pause_listener_lease_renewal ON ocs_control.tenant_runtime_lease_events');
    await secondRepositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_listener_lease_renewal()');
  }

  const workerLease = await secondAgencyLeaseProvider.acquire({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyPromotion.manifest.deploymentId,
    workerKind: 'document-scanner', workerRuntimeId: secondAgencyPromotion.manifest.workerRuntimeIds.documentScanner,
    deploymentGeneration: secondAgencyPromotion.manifest.generation, leaseDurationMs: 5000,
  });
  await secondRepositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_worker_lease_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'renewed' AND NEW.lease_id = '${workerLease.leaseId}' THEN PERFORM pg_sleep(0.25); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await secondRepositoryPool.query('CREATE TRIGGER smoke_pause_worker_lease_renewal BEFORE INSERT ON ocs_control.tenant_runtime_lease_events FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_worker_lease_renewal()');
  const workerParent = new AbortController();
  let reportWorkerRunStarted;
  const workerRunStarted = new Promise((resolve) => { reportWorkerRunStarted = resolve; });
  let reportWorkerRenewalStarted;
  const workerRenewalStarted = new Promise((resolve) => { reportWorkerRenewalStarted = resolve; });
  const workerLifecycle = [];
  const workerRun = runWithProductionRuntimeLease({
    composition: {
      async run({ signal }) {
        reportWorkerRunStarted();
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true }));
      },
      async close() { workerLifecycle.push('closed'); },
    },
    lease: workerLease,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: workerLease.leaseDurationMs,
    leaseProvider: {
      async renew(lease) {
        reportWorkerRenewalStarted();
        return secondAgencyLeaseProvider.renew(lease);
      },
      async release(lease) {
        const result = await secondAgencyLeaseProvider.release(lease);
        workerLifecycle.push(`released:${lease.generation}:${result.released}`);
        return result;
      },
    },
    signal: workerParent.signal,
  });
  try {
    await workerRunStarted;
    await workerRenewalStarted;
    await delay(40);
    workerParent.abort();
    assert.deepEqual(await workerRun, { status: 'stopped', processed: 0 });
    assert.deepEqual(workerLifecycle, ['closed', 'released:2:true']);
    const workerLeaseEvents = await secondRepositoryPool.query('SELECT event_type,generation FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [workerLease.leaseId]);
    assert.deepEqual(workerLeaseEvents.rows.map(({ event_type, generation }) => [event_type, Number(generation)]), [
      ['acquired', 1], ['renewed', 2], ['released', 3],
    ]);
    checks.push('worker SIGTERM drains a PostgreSQL-backed renewal and releases the newest confirmed agency lease generation');
  } finally {
    if (!workerParent.signal.aborted) workerParent.abort();
    await secondRepositoryPool.query('DROP TRIGGER smoke_pause_worker_lease_renewal ON ocs_control.tenant_runtime_lease_events');
    await secondRepositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_worker_lease_renewal()');
  }

  const backupRuntimeLease = await secondAgencyLeaseProvider.acquire({
    agencyId: secondIdentityAgencyId, deploymentId: secondAgencyPromotion.manifest.deploymentId,
    workerKind: 'backup', workerRuntimeId: secondAgencyPromotion.manifest.workerRuntimeIds.backup,
    deploymentGeneration: secondAgencyPromotion.manifest.generation,
    leaseDurationMs: secondAgencyPromotion.manifest.workerLeasePolicies.backup.ttlMs,
  });
  await secondRepositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_backup_runtime_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'renewed' AND NEW.lease_id = '${backupRuntimeLease.leaseId}' THEN PERFORM pg_sleep(0.08); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await secondRepositoryPool.query('CREATE TRIGGER smoke_pause_backup_runtime_renewal BEFORE INSERT ON ocs_control.tenant_runtime_lease_events FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_backup_runtime_renewal()');
  const backupParent = new AbortController();
  let reportBackupRunStarted;
  const backupRunStarted = new Promise((resolve) => { reportBackupRunStarted = resolve; });
  let reportBackupRenewalStarted;
  const backupRenewalStarted = new Promise((resolve) => { reportBackupRenewalStarted = resolve; });
  const backupLifecycle = [];
  const backupRun = runWithProductionRuntimeLease({
    composition: {
      async run({ signal }) {
        reportBackupRunStarted();
        return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true }));
      },
      async close() { backupLifecycle.push('closed'); },
    },
    lease: backupRuntimeLease,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: backupRuntimeLease.leaseDurationMs,
    leaseProvider: {
      async renew(lease) {
        reportBackupRenewalStarted();
        return secondAgencyLeaseProvider.renew(lease);
      },
      async release(lease) {
        const result = await secondAgencyLeaseProvider.release(lease);
        backupLifecycle.push(`released:${lease.generation}:${result.released}`);
        return result;
      },
    },
    signal: backupParent.signal,
  });
  try {
    await backupRunStarted;
    await backupRenewalStarted;
    await delay(20);
    backupParent.abort();
    assert.deepEqual(await backupRun, { status: 'stopped', processed: 0 });
    assert.deepEqual(backupLifecycle, ['closed', 'released:2:true']);
    const backupLeaseEvents = await secondRepositoryPool.query('SELECT event_type,generation FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [backupRuntimeLease.leaseId]);
    assert.deepEqual(backupLeaseEvents.rows.map(({ event_type, generation }) => [event_type, Number(generation)]), [
      ['acquired', 1], ['renewed', 2], ['released', 3],
    ]);
    checks.push('backup runtime lease drains a PostgreSQL-backed renewal at SIGTERM and releases the newest confirmed generation');
  } finally {
    if (!backupParent.signal.aborted) backupParent.abort();
    await secondRepositoryPool.query('DROP TRIGGER smoke_pause_backup_runtime_renewal ON ocs_control.tenant_runtime_lease_events');
    await secondRepositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_backup_runtime_renewal()');
  }

  const backupCliManifest = secondAgencyPromotion.manifest;
  const backupCliEnv = {
    OCS_RUNTIME: 'production', OCS_AGENCY_ID: secondIdentityAgencyId,
    OCS_BACKUP_WORKER_RUNTIME_ID: backupCliManifest.workerRuntimeIds.backup,
    OCS_RELEASE_ID: backupCliManifest.releaseId, OCS_TENANT_PUBLIC_ORIGIN: backupCliManifest.publicOrigin,
    OCS_BACKUP_WORKER_ENABLED: '1', OCS_BACKUP_WORKER_COMPOSITION_ID: 'backup-control-plane-smoke',
    OCS_BACKUP_RUNTIME_LEASE_TTL_MS: String(backupCliManifest.workerLeasePolicies.backup.ttlMs),
    OCS_BACKUP_RUNTIME_LEASE_HEARTBEAT_MS: String(backupCliManifest.workerLeasePolicies.backup.heartbeatMs),
  };
  const backupCliConfig = parseBackupWorkerRuntimeConfig(backupCliEnv);
  const backupCliDeploymentEnvelope = await secondAgencyRepository.readDeployment({
    agencyId: secondIdentityAgencyId, runtimeId: backupCliManifest.runtimeId,
  });
  const backupCliVerifiedDeployment = verifyTenantDeploymentManifestEnvelope({
    ...backupCliDeploymentEnvelope, trustedPublicKeys: secondAgencyTrustedPublicKeys,
  });
  assert.deepEqual(backupCliVerifiedDeployment.manifest.workerLeasePolicies.backup, {
    ttlMs: backupCliConfig.runtimeLeasePolicy.ttlMs,
    heartbeatMs: backupCliConfig.runtimeLeasePolicy.heartbeatMs,
  }, 'the CLI environment lease policy must match the currently signed active backup policy');
  let backupCliLease;
  let superviseBackupRenewal = false;
  let reportBackupCliRenewal;
  const backupCliRenewalStarted = new Promise((resolve) => { reportBackupCliRenewal = resolve; });
  const backupCliRuntimeLeaseProvider = {
    kind: 'ocs-runtime-lease-provider',
    async acquire(input) {
      backupCliLease = await secondAgencyLeaseProvider.acquire(input);
      return backupCliLease;
    },
    async renew(lease) {
      if (superviseBackupRenewal) reportBackupCliRenewal();
      return secondAgencyLeaseProvider.renew(lease);
    },
    async release(lease) { return secondAgencyLeaseProvider.release(lease); },
  };
  let reportBackupDumpStarted;
  const backupCliDumpStarted = new Promise((resolve) => { reportBackupDumpStarted = resolve; });
  const backupCliRegistry = createBackupWorkerCompositionRegistry({
    'backup-control-plane-smoke': async ({ restoreScope }) => createControlPlaneBackupComposition({
      scope: restoreScope,
      onDumpStart() { reportBackupDumpStarted(); },
      onClose() { backupLifecycle.push('cli-composition-closed'); },
    }),
  });
  const backupCliDeploymentProvider = {
    kind: 'tenant-deployment-manifest-provider',
    async readDeployment() { return backupCliDeploymentEnvelope; },
  };
  const backupCliComposition = await resolveRegisteredBackupWorkerComposition({
    config: backupCliConfig, registry: backupCliRegistry,
    tenantDeploymentProvider: backupCliDeploymentProvider,
    runtimeLeaseProvider: backupCliRuntimeLeaseProvider,
    trustedTenantManifestPublicKeys: secondAgencyTrustedPublicKeys,
  });
  const backupCliLeaseId = backupCliLease.leaseId;
  await secondRepositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_backup_cli_runtime_renewal() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.event_type = 'renewed' AND NEW.lease_id = '${backupCliLeaseId}' THEN PERFORM pg_sleep(0.08); END IF;
      RETURN NEW;
    END;
    $$
  `);
  await secondRepositoryPool.query('CREATE TRIGGER smoke_pause_backup_cli_runtime_renewal BEFORE INSERT ON ocs_control.tenant_runtime_lease_events FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_backup_cli_runtime_renewal()');
  const backupCliParent = new AbortController();
  const backupCliOutput = { stdout: { write() {} }, stderr: { write() {} } };
  superviseBackupRenewal = true;
  const backupCliRun = runBackupWorkerCli({
    argv: ['backup', '--artifact-id', randomUUID()], env: backupCliEnv, signal: backupCliParent.signal,
    // The resolver already performed its startup renewal; the CLI owns the supervised run lifecycle.
    resolveComposition: async () => backupCliComposition,
    ...backupCliOutput,
  });
  try {
    await backupCliDumpStarted;
    await backupCliRenewalStarted;
    await delay(20);
    backupCliParent.abort();
    assert.equal(await backupCliRun, 130);
    const backupCliEvents = await secondRepositoryPool.query('SELECT event_type,generation FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [backupCliLeaseId]);
    assert.deepEqual(backupCliEvents.rows.map(({ event_type, generation }) => event_type), ['acquired', 'renewed', 'renewed', 'released']);
    assert.equal(Number(backupCliEvents.rows[1].generation), Number(backupCliEvents.rows[0].generation) + 1);
    assert.equal(Number(backupCliEvents.rows[2].generation), Number(backupCliEvents.rows[1].generation) + 1);
    assert.equal(Number(backupCliEvents.rows[3].generation), Number(backupCliEvents.rows[2].generation) + 1);
    assert.equal(backupLifecycle.at(-1), 'cli-composition-closed');
    checks.push('backup resolver, production CLI and runtime supervisor share a PostgreSQL-backed lease; SIGTERM during job renewal closes resources and releases the newest generation');
  } finally {
    if (!backupCliParent.signal.aborted) backupCliParent.abort();
    await secondRepositoryPool.query('DROP TRIGGER smoke_pause_backup_cli_runtime_renewal ON ocs_control.tenant_runtime_lease_events');
    await secondRepositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_backup_cli_runtime_renewal()');
  }

  const rollback = await repository.rollbackPromotion({
    agencyId, deploymentId: firstDeployment.deploymentId, expectedGeneration: 5,
    priorDeploymentId: secondDeployment.deploymentId, priorExpectedGeneration: 4,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...firstDeployment, generation: 6, status: 'active' }),
  });
  assert.equal(rollback.manifest.status, 'active');
  assert.equal(rollback.priorManifest.status, 'draining');
  const rollbackLeaseEvents = await repositoryPool.query('SELECT event_type,reason_code FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id', [promotedApiLease.leaseId]);
  assert.equal(rollbackLeaseEvents.rows[0]?.event_type, 'acquired');
  assert.ok(rollbackLeaseEvents.rows.slice(1, -1).every(({ event_type, reason_code }) => event_type === 'renewed' && reason_code === null));
  assert.deepEqual(rollbackLeaseEvents.rows.at(-1) && [rollbackLeaseEvents.rows.at(-1).event_type, rollbackLeaseEvents.rows.at(-1).reason_code], ['revoked', 'deployment_replaced']);
  assert.equal(await repository.assertRuntimeLeaseCurrent(promotedApiLease), false);
  checks.push('atomic promotion persists v5 scanner-key overlap, composes a scanner from the signed PostgreSQL manifest, rejects the pre-promotion scanner, and revokes active API/worker leases from the drained deployment; rollback preserves fencing after failed promotion');
  const restoredEnvelope = await repository.readDeployment({ agencyId, runtimeId: firstDeployment.runtimeId });
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...restoredEnvelope, trustedPublicKeys }).manifest.deploymentId, firstDeployment.deploymentId);
  const rotationOperationId = randomUUID();
  const rotationChallenge = createTenantSigningKeyRotationChallenge({
    priorKeyId: 'smoke-test-key', nextKeyId: 'smoke-test-key-v2', expectedGeneration: 1,
    operationId: rotationOperationId, actorId, occurredAt,
  });
  const rotationAuthorizationSignature = sign(null, rotationChallenge, privateKey);
  const rotationProofSignature = sign(null, rotationChallenge, rotatedSigningPair.privateKey);
  const rotation = await repository.rotateSigningKey({
    nextSigningKeyId: 'smoke-test-key-v2', expectedGeneration: 1, operationId: rotationOperationId,
    actorId, occurredAt, authorizationSignature: rotationAuthorizationSignature,
    nextKeyProofSignature: rotationProofSignature,
  });
  assert.deepEqual(rotation, { activeSigningKeyId: 'smoke-test-key-v2', generation: 2, replayed: false });
  assert.equal((await repository.rotateSigningKey({
    nextSigningKeyId: 'smoke-test-key-v2', expectedGeneration: 1, operationId: rotationOperationId,
    actorId, occurredAt, authorizationSignature: rotationAuthorizationSignature,
    nextKeyProofSignature: rotationProofSignature,
  })).replayed, true);
  const keyState = await repositoryPool.query('SELECT active_key_id,generation FROM ocs_control.signing_key_state WHERE singleton=true');
  assert.deepEqual(keyState.rows[0], { active_key_id: 'smoke-test-key-v2', generation: '2' });
  await assert.rejects(async () => {
    const client = await repositoryPool.connect();
    try {
      await client.query('BEGIN');
      await client.query("UPDATE ocs_control.signing_key_state SET active_key_id='unlogged-key',generation=3 WHERE singleton=true");
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }, /requires its append-only rotation event/);
  const keyStateAfterRejectedMutation = await repositoryPool.query('SELECT active_key_id,generation FROM ocs_control.signing_key_state WHERE singleton=true');
  assert.deepEqual(keyStateAfterRejectedMutation.rows[0], { active_key_id: 'smoke-test-key-v2', generation: '2' });
  const keyEvent = await repositoryPool.query('SELECT event_id FROM ocs_control.signing_key_events WHERE operation_id=$1', [rotationOperationId]);
  assert.equal(keyEvent.rows.length, 1);
  await assert.rejects(repositoryPool.query('UPDATE ocs_control.signing_key_events SET actor_id=\'tampered\' WHERE event_id=$1', [keyEvent.rows[0].event_id]));
  await assert.rejects(repositoryPool.query('DELETE FROM ocs_control.signing_key_events WHERE event_id=$1', [keyEvent.rows[0].event_id]));
  await assert.rejects(repository.transition({
    deploymentId: firstDeployment.deploymentId, nextStatus: 'suspended', expectedGeneration: 6,
    operationId: randomUUID(), actorId, occurredAt,
  }));
  const rotatedTrustSet = trustedPublicKeys;
  const rotatedRepository = createTenantDeploymentControlPlaneRepository({
    pool: repositoryPool,
    trustedPublicKeys: rotatedTrustSet,
    trustedResourceAttestationKeys,
    trustedResourceAttestationRecoveryKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(occurredAt) },
    runtimeLeasePolicy: { maxLeaseDurationMs: 5_000 },
    activeSigningKeyId: 'smoke-test-key-v2',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, rotatedSigningPair.privateKey), keyId: 'smoke-test-key-v2' }),
  });
  const suspendedAfterRotation = await rotatedRepository.transition({
    deploymentId: firstDeployment.deploymentId, nextStatus: 'suspended', expectedGeneration: 6,
    operationId: randomUUID(), actorId, occurredAt,
  });
  assert.equal(suspendedAfterRotation.envelope.keyId, 'smoke-test-key-v2');
  const reactivatedAfterRotation = await rotatedRepository.transition({
    deploymentId: firstDeployment.deploymentId, nextStatus: 'active', expectedGeneration: 7,
    operationId: randomUUID(), actorId, occurredAt,
  });
  assert.equal(reactivatedAfterRotation.envelope.keyId, 'smoke-test-key-v2');
  const rotatedRead = await rotatedRepository.readDeployment({ agencyId, runtimeId: firstDeployment.runtimeId });
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...rotatedRead, trustedPublicKeys: rotatedTrustSet }).keyId, 'smoke-test-key-v2');
  const lifecycleInventory = await rotatedRepository.readTenantDeploymentInventory();
  const listedActiveDeployment = lifecycleInventory.deployments.find(({ deploymentId }) => deploymentId === firstDeployment.deploymentId);
  assert.equal(listedActiveDeployment?.status, 'active');
  assert.equal(listedActiveDeployment?.generation, reactivatedAfterRotation.manifest.generation);
  assert.ok(lifecycleInventory.deployments.length >= 2, 'the administrative inventory includes active and non-active deployment generations');
  checks.push('repeatable-read lifecycle inventory returns authenticated manifests from the dedicated control-plane registry');
  const leaseWorkerKinds = Object.freeze({
    documentScanner: 'document-scanner', policyExtraction: 'policy-extraction', claimExport: 'claim-export',
    portalDelivery: 'portal-delivery', automationSchedule: 'automation-schedule', backup: 'backup',
    idempotencyRetention: 'idempotency-retention', rateLimitRetention: 'rate-limit-retention',
    policyJobRetention: 'policy-job-retention', oidcLoginTransactionRetention: 'oidc-login-transaction-retention',
    claimExportRetention: 'claim-export-retention', contactChallengeExpiry: 'contact-challenge-expiry',
    backupRestoreSessionReconciliation: 'backup-restore-session-reconciliation', providerSync: 'provider-sync',
    documentBlobRetention: 'document-blob-retention',
  });
  const workerCoverageLeases = await Promise.all(Object.entries(leaseWorkerKinds).map(([field, workerKind]) => rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: reactivatedAfterRotation.manifest.deploymentId, workerKind,
    workerRuntimeId: reactivatedAfterRotation.manifest.workerRuntimeIds[field],
    deploymentGeneration: reactivatedAfterRotation.manifest.generation, leaseId: randomUUID(),
    leaseDurationMs: reactivatedAfterRotation.manifest.workerLeasePolicies[field].ttlMs,
  })));
  const v5RuntimeBinding = await rotatedRepository.readActiveDeploymentInventory({
    runtimeBinding: {
      agencyId,
      apiRuntimeLeasePolicy: reactivatedAfterRotation.manifest.apiRuntimeLeasePolicy,
      deploymentGeneration: reactivatedAfterRotation.manifest.generation,
      publicOrigin: reactivatedAfterRotation.manifest.publicOrigin,
      releaseId: reactivatedAfterRotation.manifest.releaseId,
      runtimeId: reactivatedAfterRotation.manifest.runtimeId,
    },
  });
  assert.equal(v5RuntimeBinding.runtimeBindingStatus, 'verified', 'schema v7 retains the authenticated API runtime lease binding');
  const exactProviderCoverage = await rotatedRepository.readActiveDeploymentInventory({
    backupRestoreTargetProviderRegistry: createBackupRestoreTargetProviderRegistry({ [agencyId]: () => {} }),
    includeWorkerLeaseCoverage: true,
  });
  assert.deepEqual(exactProviderCoverage.backupRestoreTargetProviderCoverage, {
    status: 'passed', code: 'dedicated_provider_coverage_complete', activeAgencyCount: 1,
    registeredProviderCount: 1, coveredAgencyCount: 1, missingProviderCount: 0, unexpectedProviderCount: 0,
  });
  assert.deepEqual(exactProviderCoverage.workerLeaseCoverage, {
    status: 'passed', code: 'all_expected_workers_have_current_leases', expectedWorkerCount: 15,
    matchedWorkerCount: 15, missingWorkerCount: 0, mismatchedWorkerCount: 0,
    inactiveLeaseCount: 0, expiredLeaseCount: 0, deploymentMismatchCount: 0, leaseDurationMismatchCount: 0, unexpectedActiveLeaseCount: 0,
  });
  await Promise.all(workerCoverageLeases.map((lease) => rotatedRepository.releaseRuntimeLease(lease)));
  checks.push('schema v7 inventory continues to verify the signed API runtime lease binding');
  const missingProviderCoverage = await rotatedRepository.readActiveDeploymentInventory({
    backupRestoreTargetProviderRegistry: createBackupRestoreTargetProviderRegistry({}),
  });
  assert.equal(missingProviderCoverage.backupRestoreTargetProviderCoverage.missingProviderCount, 1);
  const unexpectedProviderCoverage = await rotatedRepository.readActiveDeploymentInventory({
    backupRestoreTargetProviderRegistry: createBackupRestoreTargetProviderRegistry({
      [agencyId]: () => {}, '99999999-9999-4999-8999-999999999999': () => {},
    }),
  });
  assert.equal(unexpectedProviderCoverage.backupRestoreTargetProviderCoverage.unexpectedProviderCount, 1);
  assert.doesNotMatch(JSON.stringify(exactProviderCoverage), /88888888|agencyId/);
  const readiness = await collectProductionReleaseReadinessWithControlPlane({ env: {}, controlPlaneRepository: rotatedRepository });
  const readinessCoverage = readiness.checks.find(({ name }) => name === 'tenant_backup_restore.provider_coverage');
  assert.equal(readinessCoverage?.activeAgencyCount, 1);
  assert.equal(readinessCoverage?.missingProviderCount, 1, 'the production registry is empty and cannot cover the synthetic active agency');
  assert.equal(readiness.externalConnectionsAttempted, true);
  assert.doesNotMatch(JSON.stringify(readinessCoverage), /88888888|agencyId/);
  checks.push('active signed deployment inventory derives aggregate worker lease coverage and exact restore-provider coverage without tenant IDs');
  const signingKeyCounts = await repositoryPool.query(`
    SELECT result_key_id,count(*)::int AS count FROM ocs_control.tenant_deployment_operations
    WHERE agency_id=$1 GROUP BY result_key_id ORDER BY result_key_id
  `, [agencyId]);
  assert.deepEqual(signingKeyCounts.rows.map(({ result_key_id, count }) => [result_key_id, count]), [
    ['smoke-test-key', 9], ['smoke-test-key-v2', 2],
  ]);
  const signingKeyUsage = await rotatedRepository.readSigningKeyUsage();
  assert.equal(signingKeyUsage.activeKeyId, 'smoke-test-key-v2');
  assert.equal(signingKeyUsage.generation, 2);
  assert.deepEqual(signingKeyUsage.keys.map(({ keyId, active, operations }) => [keyId, active, operations]), [
    ['smoke-test-key', false, 9], ['smoke-test-key-v2', true, 2],
  ]);
  assert.ok(signingKeyUsage.keys.every((key) => Number.isInteger(key.manifests) && Number.isInteger(key.lifecycleEvents)));
  const retiredTrustSetRepository = createTenantDeploymentControlPlaneRepository({
    pool: repositoryPool,
    trustedPublicKeys: new Map([['smoke-test-key-v2', rotatedSigningPair.publicKey]]),
    trustedResourceAttestationKeys,
    activeSigningKeyId: 'smoke-test-key-v2',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, rotatedSigningPair.privateKey), keyId: 'smoke-test-key-v2' }),
  });
  const deploymentsBeforeTrustCoverageRejection = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployments');
  await assert.rejects(retiredTrustSetRepository.createDraft({
    manifest: makeManifest(), operationId: randomUUID(), actorId, occurredAt,
  }), /invalid or unavailable/);
  const deploymentsAfterTrustCoverageRejection = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployments');
  assert.deepEqual(deploymentsAfterTrustCoverageRejection.rows, deploymentsBeforeTrustCoverageRejection.rows);
  const keyStatePublicGrants = await repositoryPool.query("SELECT has_table_privilege('public','ocs_control.signing_key_state','SELECT') AS state_read, has_table_privilege('public','ocs_control.signing_key_events','SELECT') AS events_read");
  assert.deepEqual(keyStatePublicGrants.rows[0], { state_read: false, events_read: false });
  checks.push('durable signing-key rotation fences stale writers, retains history, and protects its append-only audit ledger');
  const durableCounts = await repositoryPool.query(`
    SELECT (SELECT count(*) FROM ocs_control.tenant_deployments WHERE agency_id=$1)::int AS deployments,
           (SELECT count(*) FROM ocs_control.tenant_deployment_events WHERE agency_id=$1)::int AS events,
           (SELECT count(*) FROM ocs_control.tenant_deployment_operations WHERE agency_id=$1)::int AS operations
  `, [agencyId]);
  assert.deepEqual(durableCounts.rows[0], { deployments: 2, events: 13, operations: 11 });
  checks.push('signed repository create/replay, lifecycle, atomic promotion/rollback, resource binding integrity and active identity reads against PostgreSQL');

  const beforeCutoffLease = await rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentScanner, deploymentGeneration: reactivatedAfterRotation.manifest.generation, leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  const renewedBeforeCutoffLease = await rotatedRepository.renewRuntimeLease(beforeCutoffLease);
  assert.equal(renewedBeforeCutoffLease.generation, beforeCutoffLease.generation + 1);
  const beforeCutoffApiLease = await rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: firstDeployment.runtimeId, deploymentGeneration: reactivatedAfterRotation.manifest.generation,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  const renewedBeforeCutoffApiLease = await rotatedRepository.renewRuntimeLease(beforeCutoffApiLease);
  assert.equal(renewedBeforeCutoffApiLease.generation, beforeCutoffApiLease.generation + 1);
  assert.equal(await rotatedRepository.assertRuntimeLeaseCurrent(renewedBeforeCutoffApiLease), true);
  assert.equal(await rotatedRepository.assertRuntimeLeaseCurrent(beforeCutoffApiLease), false,
    'a PostgreSQL lease assertion must reject the generation superseded by renewal');
  checks.push('PostgreSQL assertions reject the prior fencing generation immediately after renewal');
  await assert.rejects(rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: firstDeployment.runtimeId, deploymentGeneration: reactivatedAfterRotation.manifest.generation - 1,
    leaseId: randomUUID(), leaseDurationMs: 5000,
  }), /invalid or unavailable/);
  await assert.rejects(rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: firstDeployment.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: firstDeployment.workerRuntimeIds.documentScanner, deploymentGeneration: reactivatedAfterRotation.manifest.generation, leaseId: randomUUID(), leaseDurationMs: 6000,
  }), /invalid or unavailable/);
  await assert.rejects(rotatedRepository.renewRuntimeLease(beforeCutoffLease), /invalid or unavailable/);
  checks.push('dedicated worker leases expire, renew with generation CAS, and reject stale heartbeat generations');
  const cutoffOperationId = randomUUID();
  const effectiveAt = '2026-11-04T15:00:00.000Z';
  const cutoffChallenge = createTenantResourceAttestationKeyIncidentChallenge({
    agencyId, keyId: 'smoke-provisioner-v2', effectiveAt, recoveryKeyId: 'smoke-recovery-authority',
    operationId: cutoffOperationId, actorId: 'synthetic-incident-response', occurredAt,
  });
  const cutoffCommand = {
    agencyId, keyId: 'smoke-provisioner-v2', effectiveAt, recoveryKeyId: 'smoke-recovery-authority',
    operationId: cutoffOperationId, actorId: 'synthetic-incident-response', occurredAt,
    recoverySignature: sign(null, cutoffChallenge, recoveryAuthorityPair.privateKey),
  };
  const eventCountBeforeCutoff = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployment_events WHERE agency_id=$1', [agencyId]);
  const incidentRaceLease = await rotatedRepository.renewRuntimeLease(renewedBeforeCutoffApiLease);
  await repositoryPool.query(`
    CREATE FUNCTION ocs_control.smoke_pause_key_incident() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_sleep(0.25);
      RETURN NEW;
    END;
    $$
  `);
  await repositoryPool.query('CREATE TRIGGER smoke_pause_key_incident BEFORE INSERT ON ocs_control.resource_attestation_key_incidents FOR EACH ROW EXECUTE FUNCTION ocs_control.smoke_pause_key_incident()');
  const incidentInFlight = rotatedRepository.recordResourceAttestationKeyCompromise(cutoffCommand);
  await delay(40);
  const assertionDuringIncident = rotatedRepository.assertRuntimeLeaseCurrent(incidentRaceLease);
  const cutoffResult = await incidentInFlight;
  const incidentAssertionAfterCommit = await assertionDuringIncident;
  await repositoryPool.query('DROP TRIGGER smoke_pause_key_incident ON ocs_control.resource_attestation_key_incidents');
  await repositoryPool.query('DROP FUNCTION ocs_control.smoke_pause_key_incident()');
  assert.equal(incidentAssertionAfterCommit, false, 'request assertion queued during key incident must observe the committed revocation');
  checks.push('request lease assertion queued during agency key incident observes the committed cutoff before admission');
  assert.equal(cutoffResult.replayed, false);
  await assert.rejects(repository.verifyBackupRestoreTargetLeaseAttestation({
    scope: restoreTargetScope, leaseId: restoreTargetLeaseId, generation: 1, leaseDurationMs: 30_000,
    attestation: restoreTargetLeaseAttestation,
  }), /invalid or unavailable/);
  const revokedLeaseEvents = await repositoryPool.query("SELECT event_type FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id", [beforeCutoffLease.leaseId]);
  assert.deepEqual(revokedLeaseEvents.rows.map(({ event_type }) => event_type), ['acquired', 'renewed', 'revoked']);
  const revokedApiLeaseEvents = await repositoryPool.query("SELECT event_type FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id", [beforeCutoffApiLease.leaseId]);
  assert.equal(revokedApiLeaseEvents.rows[0]?.event_type, 'acquired');
  assert.ok(revokedApiLeaseEvents.rows.slice(1, -1).every(({ event_type }) => event_type === 'renewed'));
  assert.equal(revokedApiLeaseEvents.rows.at(-1)?.event_type, 'revoked');
  assert.equal(await rotatedRepository.assertRuntimeLeaseCurrent(renewedBeforeCutoffApiLease), false);
  checks.push('lease assertion serializes with key-compromise cutoffs and rejects revoked API processes');
  await assert.rejects(rotatedRepository.renewRuntimeLease(renewedBeforeCutoffLease), /invalid or unavailable/);
  await assert.rejects(rotatedRepository.renewRuntimeLease(renewedBeforeCutoffApiLease), /invalid or unavailable/);
  assert.equal((await rotatedRepository.recordResourceAttestationKeyCompromise(cutoffCommand)).replayed, true);
  const incidentInventory = await rotatedRepository.readResourceAttestationKeyUsage();
  assert.equal(incidentInventory.agencies[0].incidents[0].keyId, 'smoke-provisioner-v2');
  assert.equal(incidentInventory.agencies[0].incidents[0].recoveryKeyId, 'smoke-recovery-authority');
  const eventCountAfterCutoff = await repositoryPool.query('SELECT count(*)::int AS count FROM ocs_control.tenant_deployment_events WHERE agency_id=$1', [agencyId]);
  assert.deepEqual(eventCountAfterCutoff.rows, eventCountBeforeCutoff.rows);
  const incidentRow = await repositoryPool.query('SELECT event_id FROM ocs_control.resource_attestation_key_incidents WHERE agency_id=$1 AND key_id=$2', [agencyId, 'smoke-provisioner-v2']);
  assert.equal(incidentRow.rows.length, 1);
  await assert.rejects(repositoryPool.query('UPDATE ocs_control.resource_attestation_key_incidents SET actor_id=\'tampered\' WHERE event_id=$1', [incidentRow.rows[0].event_id]));
  await assert.rejects(repositoryPool.query('DELETE FROM ocs_control.resource_attestation_key_incidents WHERE event_id=$1', [incidentRow.rows[0].event_id]));
  const incidentGrants = await repositoryPool.query("SELECT has_table_privilege('public','ocs_control.resource_attestation_key_incidents','SELECT') AS incident_read");
  assert.deepEqual(incidentGrants.rows[0], { incident_read: false });
  const postCutoffDraft = await rotatedRepository.createDraft({ manifest: makeManifest(), operationId: randomUUID(), actorId, occurredAt });
  await rotatedRepository.transition({ deploymentId: postCutoffDraft.manifest.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1, operationId: randomUUID(), actorId, occurredAt });
  await assert.rejects(rotatedRepository.transition({
    deploymentId: postCutoffDraft.manifest.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...postCutoffDraft.manifest, generation: 3, status: 'provisioned' }),
  }), /invalid or unavailable/);
  const postCutoffState = await repositoryPool.query('SELECT status FROM ocs_control.tenant_deployments WHERE deployment_id=$1', [postCutoffDraft.manifest.deploymentId]);
  assert.equal(postCutoffState.rows[0].status, 'provisioning');
  await assert.rejects(rotatedRepository.readDeployment({ agencyId, runtimeId: firstDeployment.runtimeId }), /invalid or unavailable/);
  const recoveryOperationId = randomUUID();
  const recoveryChallenge = createTenantResourceAttestationKeyRecoveryChallenge({
    agencyId, compromisedKeyId: 'smoke-provisioner-v2', nextKeyId: 'smoke-provisioner-v3',
    recoveryKeyId: 'smoke-recovery-authority', expectedGeneration: 2,
    operationId: recoveryOperationId, actorId: 'synthetic-key-recovery', occurredAt,
  });
  const recoveryCommand = {
    agencyId, compromisedKeyId: 'smoke-provisioner-v2', nextKeyId: 'smoke-provisioner-v3',
    recoveryKeyId: 'smoke-recovery-authority', expectedGeneration: 2,
    operationId: recoveryOperationId, actorId: 'synthetic-key-recovery', occurredAt,
    recoverySignature: sign(null, recoveryChallenge, recoveryAuthorityPair.privateKey),
    nextKeyProofSignature: sign(null, recoveryChallenge, recoveredReadinessAttestationPair.privateKey),
  };
  assert.deepEqual(await rotatedRepository.recoverResourceAttestationKey(recoveryCommand), {
    agencyId, activeKeyId: 'smoke-provisioner-v3', generation: 3, replayed: false,
  });
  assert.equal((await rotatedRepository.recoverResourceAttestationKey(recoveryCommand)).replayed, true);
  const afterRecoveryInventory = await rotatedRepository.readResourceAttestationKeyUsage();
  assert.equal(afterRecoveryInventory.agencies[0].activeKeyId, 'smoke-provisioner-v3');
  assert.equal(afterRecoveryInventory.agencies[0].incidents[0].keyId, 'smoke-provisioner-v2');
  await rotatedRepository.transition({
    deploymentId: postCutoffDraft.manifest.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...postCutoffDraft.manifest, generation: 3, status: 'provisioned' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey),
  });
  await assert.rejects(rotatedRepository.readDeployment({ agencyId, runtimeId: firstDeployment.runtimeId }), /invalid or unavailable/);
  const incumbentGeneration = await repositoryPool.query('SELECT generation FROM ocs_control.tenant_deployments WHERE deployment_id=$1 AND status=\'active\'', [firstDeployment.deploymentId]);
  const reactivated = await rotatedRepository.promote({
    agencyId, deploymentId: postCutoffDraft.manifest.deploymentId, expectedGeneration: 3,
    priorDeploymentId: firstDeployment.deploymentId, priorExpectedGeneration: Number(incumbentGeneration.rows[0].generation),
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...postCutoffDraft.manifest, generation: 4, status: 'active' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey),
  });
  assert.equal(reactivated.manifest.status, 'active');
  const recoveredActive = await rotatedRepository.readDeployment({ agencyId, runtimeId: postCutoffDraft.manifest.runtimeId });
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...recoveredActive, trustedPublicKeys: rotatedTrustSet }).manifest.deploymentId, postCutoffDraft.manifest.deploymentId);
  const recoveredWorkerLease = await rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: postCutoffDraft.manifest.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: postCutoffDraft.manifest.workerRuntimeIds.documentScanner, deploymentGeneration: reactivated.manifest.generation, leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  const mismatchedRelease = await rotatedRepository.releaseRuntimeLease({ ...recoveredWorkerLease, deploymentId: randomUUID() });
  assert.deepEqual(mismatchedRelease, { released: false });
  const leaseEventsAfterMismatchedRelease = await repositoryPool.query("SELECT event_type,deployment_id FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id", [recoveredWorkerLease.leaseId]);
  assert.deepEqual(leaseEventsAfterMismatchedRelease.rows.map(({ event_type }) => event_type), ['acquired']);
  assert.equal(leaseEventsAfterMismatchedRelease.rows[0].deployment_id, recoveredWorkerLease.deploymentId);
  assert.equal((await rotatedRepository.releaseRuntimeLease(recoveredWorkerLease)).released, true);
  const releaseEvents = await repositoryPool.query("SELECT event_type FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1 ORDER BY created_at,event_id", [recoveredWorkerLease.leaseId]);
  assert.deepEqual(releaseEvents.rows.map(({ event_type }) => event_type), ['acquired', 'released']);
  await assert.rejects(repositoryPool.query("UPDATE ocs_control.tenant_runtime_lease_events SET reason_code='tampered' WHERE lease_id=$1", [recoveredWorkerLease.leaseId]));
  checks.push('incident cutoff revokes live agency API and worker leases; recovery permits a fresh active worker lease; cross-deployment release is denied without ledger mutation');
  const abandonedLease = await rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: postCutoffDraft.manifest.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: postCutoffDraft.manifest.workerRuntimeIds.documentScanner, deploymentGeneration: reactivated.manifest.generation, leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  await delay(5_100); // Synthetic worker crash: leave its lease without a release event.
  const replacementLease = await rotatedRepository.acquireRuntimeLease({
    agencyId, deploymentId: postCutoffDraft.manifest.deploymentId, workerKind: 'document-scanner',
    workerRuntimeId: postCutoffDraft.manifest.workerRuntimeIds.documentScanner, deploymentGeneration: reactivated.manifest.generation, leaseId: randomUUID(), leaseDurationMs: 5000,
  });
  assert.notEqual(replacementLease.leaseId, abandonedLease.leaseId);
  await assert.rejects(rotatedRepository.renewRuntimeLease(abandonedLease), /invalid or unavailable/);
  await rotatedRepository.releaseRuntimeLease(replacementLease);
  checks.push('an abandoned lease expires in PostgreSQL; replacement worker acquires a fresh generation and the crashed worker cannot renew');
  checks.push('agency recovery rekeys through the independent authority, preserves cutoff history, fences old runtime reads, and resumes only after fresh evidence and promotion');

  const leaseProvider = createTenantRuntimeLeaseProvider({ repository: rotatedRepository, maxLeaseDurationMs: 5_000 });
  const apiCandidate = await rotatedRepository.createDraft({ manifest: makeManifest(), operationId: randomUUID(), actorId, occurredAt });
  await rotatedRepository.transition({ deploymentId: apiCandidate.manifest.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1, operationId: randomUUID(), actorId, occurredAt });
  await rotatedRepository.transition({
    deploymentId: apiCandidate.manifest.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...apiCandidate.manifest, generation: 3, status: 'provisioned' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey),
  });
  const activeApiLease = await leaseProvider.acquire({
    agencyId, deploymentId: postCutoffDraft.manifest.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: postCutoffDraft.manifest.runtimeId, deploymentGeneration: reactivated.manifest.generation,
    leaseDurationMs: 5_000,
  });
  const startFastifyApi = async ({ lease, onLeaseLost = () => {} }) => {
    const processRef = new EventEmitter();
    const app = Fastify();
    app.get('/synthetic-runtime', async () => ({ available: true }));
    let currentLease = lease;
    let closed;
    const closedPromise = new Promise((resolve) => { closed = resolve; });
    const started = await listenWithProductionShutdownHandlers({
      processRef,
      app,
      host: '127.0.0.1',
      port: 0,
      close: async () => {
        try { await app.close(); }
        finally {
          try { await leaseProvider.release(currentLease); } catch {}
          closed();
        }
      },
      runtimeLease: lease,
      runtimeLeaseProvider: leaseProvider,
      heartbeatIntervalMs: 1_000,
      initialRemainingLeaseMs: lease.leaseDurationMs,
      onLeaseRenewed(nextLease) { currentLease = nextLease; },
      onLeaseLost,
    });
    const address = app.server.address();
    assert.equal(address?.address, '127.0.0.1', 'synthetic API listener must bind loopback only');
    assert.ok(Number.isSafeInteger(address.port) && address.port > 0);
    return { app, processRef, closedPromise, started, origin: `http://127.0.0.1:${address.port}` };
  };
  let apiLeaseLost = false;
  const activeApi = await startFastifyApi({ lease: activeApiLease, onLeaseLost() { apiLeaseLost = true; } });
  assert.equal(activeApi.started, true);
  const acceptedBeforePromotion = await fetch(`${activeApi.origin}/synthetic-runtime`);
  assert.equal(acceptedBeforePromotion.status, 200);
  assert.deepEqual(await acceptedBeforePromotion.json(), { available: true });
  const apiPromotion = await rotatedRepository.promote({
    agencyId, deploymentId: apiCandidate.manifest.deploymentId, expectedGeneration: 3,
    priorDeploymentId: postCutoffDraft.manifest.deploymentId, priorExpectedGeneration: reactivated.manifest.generation,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...apiCandidate.manifest, generation: 4, status: 'active' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey),
  });
  const rejectedAfterDatabaseCutoff = await fetch(`${activeApi.origin}/synthetic-runtime`);
  assert.equal(rejectedAfterDatabaseCutoff.status, 503);
  assert.equal(rejectedAfterDatabaseCutoff.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await rejectedAfterDatabaseCutoff.json(), { error: 'service_unavailable' });
  await activeApi.closedPromise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(apiLeaseLost, true);
  assert.equal(activeApi.processRef.listenerCount('SIGTERM'), 0);
  assert.equal(await leaseProvider.assertCurrent(activeApiLease), false);

  const freshApiLease = await leaseProvider.acquire({
    agencyId, deploymentId: apiPromotion.manifest.deploymentId, workerKind: 'agency-api',
    workerRuntimeId: apiPromotion.manifest.runtimeId, deploymentGeneration: apiPromotion.manifest.generation,
    leaseDurationMs: 5_000,
  });
  assert.notEqual(freshApiLease.leaseId, activeApiLease.leaseId);
  const replacementApi = await startFastifyApi({ lease: freshApiLease });
  assert.equal(replacementApi.started, true);
  const acceptedByReplacement = await fetch(`${replacementApi.origin}/synthetic-runtime`);
  assert.equal(acceptedByReplacement.status, 200);
  assert.deepEqual(await acceptedByReplacement.json(), { available: true });
  replacementApi.processRef.emit('SIGTERM');
  await replacementApi.closedPromise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(replacementApi.processRef.listenerCount('SIGTERM'), 0);
  assert.equal(await leaseProvider.assertCurrent(freshApiLease), false);
  checks.push('Fastify API with PostgreSQL lease provider rejects after atomic promotion, closes, and replacement serves only with a fresh durable lease');


  const startSeparateApiProcess = async () => {
    const encodeKey = (key, type) => key.export({ format: 'der', type }).toString('base64url');
    const activeSigningKeyState = await repositoryPool.query('SELECT active_key_id FROM ocs_control.signing_key_state WHERE singleton=true');
    const activeSigningKeyId = activeSigningKeyState.rows[0]?.active_key_id;
    const signingPrivateKeys = new Map([
      ['smoke-test-key', privateKey],
      ['smoke-test-key-v2', rotatedSigningPair.privateKey],
    ]);
    assert.ok(signingPrivateKeys.has(activeSigningKeyId), 'synthetic API process must use the current disposable control-plane signing key');
    const processConfig = {
      connectionString: repositoryUrl.toString(),
      agencyId,
      deploymentId: apiPromotion.manifest.deploymentId,
      runtimeId: apiPromotion.manifest.runtimeId,
      deploymentGeneration: apiPromotion.manifest.generation,
      occurredAt,
      activeSigningKeyId,
      signingPrivateKey: encodeKey(signingPrivateKeys.get(activeSigningKeyId), 'pkcs8'),
      signingPublicKeys: [...rotatedTrustSet].map(([id, key]) => [id, encodeKey(key, 'spki')]),
      attestationPublicKeys: [...trustedResourceAttestationKeys.get(agencyId)].map(([id, key]) => [id, encodeKey(key, 'spki')]),
      recoveryPublicKeys: [...trustedResourceAttestationRecoveryKeys.get(agencyId)].map(([id, key]) => [id, encodeKey(key, 'spki')]),
    };
    const child = fork(path.resolve('server/control-plane/api-runtime-process-child.js'), [], {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '', OCS_SYNTHETIC_API_PROCESS_CONFIG: JSON.stringify(processConfig) },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    let currentLease;
    let childStderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { childStderr = `${childStderr}${chunk}`.slice(-1200); });
    const messages = [];
    const waiters = new Map();
    let exitResolve;
    const exited = new Promise((resolve) => { exitResolve = resolve; });
    child.on('message', (message) => {
      if (message?.type === 'lease-renewed' || message?.type === 'ready' || message?.type === 'closed') {
        currentLease = message.lease;
      }
      if (message?.type === 'lease-rpc') {
        return;
      }
      messages.push(message);
      const pending = waiters.get(message?.type);
      if (pending) {
        waiters.delete(message.type);
        clearTimeout(pending.timer);
        pending.resolve(message);
      }
    });
    child.once('error', (error) => exitResolve({ error }));
    child.once('exit', (code, signal) => exitResolve({ code, signal }));
    const waitFor = (type, timeoutMs = 5000) => {
      const existing = messages.find((message) => message?.type === type);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(type);
          reject(new Error(`synthetic API process did not report ${type}${childStderr ? `: ${childStderr.trim()}` : ''}`));
        }, timeoutMs);
        waiters.set(type, { resolve, timer });
      });
    };
    const ready = await waitFor('ready');
    assert.equal(ready.host, '127.0.0.1');
    return { child, ready, waitFor, exited, currentLease: () => currentLease };
  };

  const crashedRuntime = await startSeparateApiProcess();
  const processBeforeCrash = await fetch(`http://127.0.0.1:${crashedRuntime.ready.port}/synthetic-runtime`);
  assert.equal(processBeforeCrash.status, 200);
  assert.equal((await processBeforeCrash.json()).pid, crashedRuntime.ready.pid);
  crashedRuntime.child.kill('SIGKILL');
  const crashExit = await crashedRuntime.exited;
  assert.equal(crashExit.signal, 'SIGKILL');
  const abandonedProcessLease = crashedRuntime.currentLease();
  await delay(abandonedProcessLease.leaseDurationMs + 150);
  assert.equal(await leaseProvider.assertCurrent(abandonedProcessLease), false);

  const restartedRuntime = await startSeparateApiProcess();
  assert.notEqual(restartedRuntime.currentLease().leaseId, abandonedProcessLease.leaseId);
  const processAfterRestart = await fetch(`http://127.0.0.1:${restartedRuntime.ready.port}/synthetic-runtime`);
  assert.equal(processAfterRestart.status, 200);
  assert.equal((await processAfterRestart.json()).pid, restartedRuntime.ready.pid);
  restartedRuntime.child.kill('SIGTERM');
  const cleanExit = await restartedRuntime.exited;
  assert.equal(cleanExit.code, 0);
  assert.equal((await leaseProvider.assertCurrent(restartedRuntime.currentLease())), false);
  checks.push('separate API process connects directly to disposable PostgreSQL, SIGKILL leaves only an expiring lease, and restarted process serves with a fresh lease then releases on SIGTERM');

  // T925 composes the production API, dedicated tenant DB identity, and each
  // agency's independent control-plane lease authority in real child processes.
  const encodeKey = (key, type) => key.export({ format: 'der', type }).toString('base64url');
  const apiAgencyA = tenantApiConfigs.find(({ label }) => label === 'agency-a');
  const apiAgencyB = tenantApiConfigs.find(({ label }) => label === 'agency-b');
  const resourceKeysByAgency = new Map([
    [agencyId, { keyId: 'smoke-provisioner-v3', privateKey: recoveredReadinessAttestationPair.privateKey }],
    [secondIdentityAgencyId, { keyId: 'smoke-second-agency-provisioner', privateKey: secondAgencyResourceAttestationPair.privateKey }],
  ]);
  const createCandidateEvidence = (manifest, agency) => {
    const payload = createTenantResourceReadinessChallenge({
      manifest, evidenceId: randomUUID(), providerId: `synthetic-${agency.label}-provider`, checkedAt: occurredAt,
    });
    const key = resourceKeysByAgency.get(agency.agencyId);
    return { payload, signature: sign(null, payload, key.privateKey), keyId: key.keyId };
  };
  const provisionAndPromote = async ({ agency, authority, incumbent, expectedMarkerCreated }) => {
    const draft = await authority.createDraft({
      manifest: makeManifest(agency.agencyId, agency.databaseResourceId),
      operationId: randomUUID(), actorId, occurredAt,
    });
    const provisioning = await authority.transition({
      deploymentId: draft.manifest.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
      operationId: randomUUID(), actorId, occurredAt,
    });
    const authorityKeys = agency.agencyId === agencyId ? rotatedTrustSet : secondAgencyTrustedPublicKeys;
    const marker = await provisionTenantRuntimeIdentityFromControlPlane({
      envelope: provisioning.envelope,
      trustedPublicKeys: authorityKeys,
      databaseAdapter: {
        async openDedicatedDatabase({ agencyId: requestedAgency, databaseResourceId }) {
          assert.equal(requestedAgency, agency.agencyId);
          assert.equal(databaseResourceId, agency.databaseResourceId);
          return { databaseResourceId, pool: agency.databasePool, async close() {} };
        },
      },
    });
    assert.deepEqual(marker, { agencyId: agency.agencyId, databaseResourceId: agency.databaseResourceId, created: expectedMarkerCreated });
    assert.deepEqual(await assertProductionAgencyBinding({
      database: agency.databasePool, agencyId: agency.agencyId, databaseResourceId: agency.databaseResourceId,
    }), { agencyId: agency.agencyId, databaseResourceId: agency.databaseResourceId, status: 'active' });
    await authority.transition({
      deploymentId: draft.manifest.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
      operationId: randomUUID(), actorId, occurredAt,
      resourceAttestation: createCandidateEvidence({ ...draft.manifest, generation: 3, status: 'provisioned' }, agency),
    });
    const promoted = await authority.promote({
      agencyId: agency.agencyId,
      deploymentId: draft.manifest.deploymentId,
      expectedGeneration: 3,
      priorDeploymentId: incumbent.deploymentId,
      priorExpectedGeneration: incumbent.generation,
      operationId: randomUUID(), actorId, occurredAt,
      resourceAttestation: createCandidateEvidence({ ...draft.manifest, generation: 4, status: 'active' }, agency),
    });
    return promoted.manifest;
  };
  const currentAgencyADeployment = await provisionAndPromote({
    agency: apiAgencyA, authority: rotatedRepository, incumbent: apiPromotion.manifest, expectedMarkerCreated: true,
  });
  const currentAgencyBDeployment = await provisionAndPromote({
    agency: apiAgencyB, authority: secondAgencyRepository, incumbent: secondAgencyPromotion.manifest, expectedMarkerCreated: true,
  });

  // Exercise the production resource factory and AI ledger adapter together
  // against one disposable, fully migrated agency database. No provider runs.
  const policyTenant = apiTenantConfigs[0];
  const policyWorkerActorId = randomUUID();
  const policyWorkerLogin = `ocs_policy_smoke_${process.pid}_${randomBytes(3).toString('hex')}`;
  const policyWorkerPassword = randomBytes(24).toString('base64url');
  const policyWorkerRuntimeId = randomUUID();
  const policyStorageResourceId = `objects:policy-smoke-${randomUUID()}`;
  const policyDatabaseResourceId = policyTenant.databaseResourceId;
  await policyTenant.adminPool.query(`CREATE ROLE "${policyWorkerLogin}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${policyWorkerPassword}'`);
  await policyTenant.adminPool.query(`GRANT ocs_policy_worker TO "${policyWorkerLogin}"`);
  const policyWorkerDatabaseUrl = new URL(policyTenant.connectionString);
  policyWorkerDatabaseUrl.pathname = `/${policyTenant.name}`;
  policyWorkerDatabaseUrl.username = policyWorkerLogin;
  policyWorkerDatabaseUrl.password = policyWorkerPassword;
  policyExtractionIntegrationPool = new Pool({ connectionString: policyWorkerDatabaseUrl.toString(), max: 2, application_name: 'ocs-policy-resource-ledger-smoke' });
  const policyDocumentId = randomUUID();
  const policyJobIds = Array.from({ length: 6 }, () => randomUUID());
  const policyLeaseTokens = Array.from({ length: 6 }, () => randomUUID());
  const modelDecisionTime = new Date();
  const commercialModelProposal = getAiModelProposal('anthropic', 'claude-haiku-5-5');
  const commercialModelDecision = transitionAiModelApproval(
    transitionAiModelApproval(null, { action: 'propose', provider: 'anthropic', model: commercialModelProposal.model },
      { actorId: policyTenant.actorId, monthlyBudget: 1, now: modelDecisionTime }),
    { action: 'approve' }, { actorId: policyTenant.actorId, monthlyBudget: 1, now: modelDecisionTime },
  );
  const commercialModelBinding = resolveApprovedAiModelUsageBinding(commercialModelDecision, { monthlyBudget: 1, now: modelDecisionTime });
  await policyTenant.databasePool.query(`INSERT INTO policy_extraction_worker_identities(agency_id,db_role,worker_actor_id,status)
    VALUES($1,$2,$3,'active')`, [policyTenant.agencyId, policyWorkerLogin, policyWorkerActorId]);
  await policyTenant.databasePool.query(`INSERT INTO agency_ai_policies(agency_id,settings,version,updated_by)
    VALUES($1,$2::jsonb,1,$3)`, [policyTenant.agencyId, JSON.stringify({ provider: 'anthropic', model: 'demo-balanced', monthlyBudget: 1,
      modelApproval: commercialModelDecision }), policyTenant.actorId]);
  await policyTenant.databasePool.query(`INSERT INTO documents(id,agency_id,claim_id,client_id,property_id,document_type,file_name,media_type,byte_size,
    classification,scan_status,status,visibility,created_by,content_sha256,storage_key)
    VALUES($1,$2,$3,$4,$5,'policy_source','synthetic-policy.pdf','application/pdf',1,'internal','clean','available_internal','internal',$6,repeat('b',64),'synthetic/policy-resource-smoke.pdf')`,
  [policyDocumentId, policyTenant.agencyId, policyTenant.claimId, policyTenant.clientId, policyTenant.propertyId, policyTenant.actorId]);
  await Promise.all(policyJobIds.map((jobId, index) => policyTenant.databasePool.query(`INSERT INTO policy_extraction_jobs(
    id,agency_id,client_id,document_id,requested_by,source_content_sha256,idempotency_key_hash,request_hash,status,attempts,lease_actor_id,lease_token,lease_expires_at)
    VALUES($1,$2,$3,$4,$5,repeat('b',64),$6,$7,'processing',1,$8,$9,clock_timestamp()+interval '10 minutes')`,
  [jobId, policyTenant.agencyId, policyTenant.clientId, policyDocumentId, policyTenant.actorId,
    createHash('sha256').update(`policy-resource-idempotency-${index}`).digest('hex'),
    createHash('sha256').update(`policy-resource-request-${index}`).digest('hex'), policyWorkerActorId, policyLeaseTokens[index]])));
  const policyManifest = {
    schemaVersion: 3,
    deploymentId: randomUUID(), agencyId: policyTenant.agencyId, generation: 1, status: 'active', runtimeId: randomUUID(),
    publicOrigin: 'https://policy-resource-smoke.example.test', releaseId: 'policy-resource-smoke',
    resourceBindings: {
      database: policyDatabaseResourceId, objectStorage: policyStorageResourceId,
      encryptionKeys: `keys:${randomUUID()}`, workerQueue: `queue:${randomUUID()}`, backups: `backups:${randomUUID()}`,
    },
    workerRuntimeIds: Object.fromEntries([
      'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
      'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
      'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
    ].map((kind) => [kind, kind === 'policyExtraction' ? policyWorkerRuntimeId : randomUUID()])),
    workerLeasePolicies: Object.fromEntries([
      'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
      'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
      'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
    ].map((kind) => [kind, { ttlMs: 3000, heartbeatMs: 500 }])),
  };
  const policyManifestKeys = generateKeyPairSync('ed25519');
  const policyManifestPayload = Buffer.from(JSON.stringify(policyManifest));
  const policyContext = Object.freeze({
    runtime: 'production', workerKind: 'policy-extraction', agencyId: policyTenant.agencyId,
    workerRuntimeId: policyWorkerRuntimeId, releaseId: policyManifest.releaseId,
    tenantDeployment: verifyTenantDeploymentManifestEnvelope({
      payload: policyManifestPayload, signature: sign(null, policyManifestPayload, policyManifestKeys.privateKey),
      keyId: 'policy-resource-smoke', trustedPublicKeys: new Map([['policy-resource-smoke', policyManifestKeys.publicKey]]),
    }),
  });
  let policyResourceCloseCount = 0;
  let policyResources;
  try {
    policyResources = await createProductionPolicyExtractionResources({
      context: policyContext, database: policyExtractionIntegrationPool, databaseResourceId: policyDatabaseResourceId,
      privateStorageAdapter: {
        kind: 'synthetic-private-store', resourceId: policyStorageResourceId,
        async read() { return Buffer.from([1]); }, async write() {}, async remove() {},
      },
      workerActorId: policyWorkerActorId,
      async close() { policyResourceCloseCount += 1; await policyExtractionIntegrationPool?.end(); policyExtractionIntegrationPool = undefined; },
    });
    const syntheticPricing = {
      provider: 'anthropic', model: 'demo-balanced', rateCardVersion: 'synthetic-rate-v1', currency: 'USD',
      ratesPerMillionMicros: { input: 50_000, cachedInput: 5_000, cacheWrite: 62_500, output: 250_000 },
    };
    const boundLedger = policyResources.createUsageLedger({
      pricing: syntheticPricing, reservationCostMicros: 600_000,
      tokenCaps: { maxInputTokens: 100, maxOutputTokens: 20 },
    });
    const leaseFor = (index) => ({
      agency_id: policyTenant.agencyId, id: policyJobIds[index], attempts: 1,
      lease_token: policyLeaseTokens[index], lease_actor_id: policyWorkerActorId,
    });
    const reserved = await boundLedger.reserve({ lease: leaseFor(0), provider: { provider: 'anthropic', model: 'demo-balanced' } });
    assert.equal(reserved.allowed, true);
    const reserveReplay = await boundLedger.reserve({ lease: leaseFor(0), provider: { provider: 'anthropic', model: 'demo-balanced' } });
    assert.deepEqual({ allowed: reserveReplay.allowed, duplicate: reserveReplay.duplicate, reason: reserveReplay.reason },
      { allowed: false, duplicate: true, reason: 'reservation_exists' });
    const budgetDenied = await boundLedger.reserve({ lease: leaseFor(1), provider: { provider: 'anthropic', model: 'demo-balanced' } });
    assert.deepEqual({ allowed: budgetDenied.allowed, reason: budgetDenied.reason }, { allowed: false, reason: 'budget_exceeded' });
    const started = await boundLedger.markStarted({ lease: leaseFor(0), reservationId: reserved.reservationId });
    assert.ok(started.providerStartedAt);
    assert.equal((await boundLedger.markStarted({ lease: leaseFor(0), reservationId: reserved.reservationId })).duplicate, true);
    const usage = { inputTokens: 100, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 20 };
    assert.equal((await boundLedger.settle({ lease: leaseFor(0), reservationId: reserved.reservationId, usage })).status, 'settled');
    assert.equal((await boundLedger.settle({ lease: leaseFor(0), reservationId: reserved.reservationId, usage })).duplicate, true);
    await assert.rejects(boundLedger.settle({ lease: leaseFor(0), reservationId: reserved.reservationId,
      usage: { inputTokens: 101, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 20 } }), error => error.code === 'AI_USAGE_LEDGER_FAILED');
    const releasable = await boundLedger.reserve({ lease: leaseFor(2), provider: { provider: 'anthropic', model: 'demo-balanced' } });
    assert.equal(releasable.allowed, true);
    assert.deepEqual(await boundLedger.release({ lease: leaseFor(2), reservationId: releasable.reservationId, reason: 'worker_interrupted' }),
      { status: 'released', duplicate: false });
    assert.equal((await boundLedger.release({ lease: leaseFor(2), reservationId: releasable.reservationId, reason: 'worker_interrupted' })).duplicate, true);
    const recovery = await boundLedger.reserve({ lease: leaseFor(3), provider: { provider: 'anthropic', model: 'demo-balanced' } });
    assert.equal(recovery.allowed, true);
    await policyTenant.databasePool.query('UPDATE agency_ai_usage_reservations SET created_at=clock_timestamp()-interval \'10 minutes\' WHERE agency_id=$1 AND id=$2',
      [policyTenant.agencyId, recovery.reservationId]);
    await policyTenant.databasePool.query('UPDATE policy_extraction_jobs SET lease_expires_at=clock_timestamp()-interval \'1 second\' WHERE agency_id=$1 AND id=$2',
      [policyTenant.agencyId, policyJobIds[3]]);
    assert.deepEqual(await boundLedger.reapUnstarted({ olderThanSeconds: 60, limit: 10 }), { releasedCount: 1, startedReconciliationCount: 0 });

    const commercialLedger = policyResources.createUsageLedger({
      pricing: commercialModelProposal,
      tokenCaps: { maxInputTokens: commercialModelBinding.maxInputTokens, maxOutputTokens: commercialModelBinding.maxOutputTokens },
      reservationCostMicros: commercialModelBinding.maxRequestCostMicros,
      modelApproval: commercialModelDecision,
      monthlyBudget: 1,
    });
    const commercialSnapshot = {
      provider: commercialModelBinding.provider, model: commercialModelBinding.model,
      rateCardVersion: commercialModelBinding.rateCardVersion, sourceCheckedAt: commercialModelBinding.sourceCheckedAt,
      currency: commercialModelBinding.currency, ratesPerMillionMicros: commercialModelBinding.ratesPerMillionMicros,
      maxInputTokens: commercialModelBinding.maxInputTokens, maxOutputTokens: commercialModelBinding.maxOutputTokens,
      maxRequestCostMicros: commercialModelBinding.maxRequestCostMicros,
    };
    const directCommercialReserve = async (lease, pricingSnapshot, reservedCostMicros, targetAgencyId = policyTenant.agencyId) => {
      const client = await policyExtractionIntegrationPool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",
          [targetAgencyId, policyWorkerActorId]);
        await client.query('SET LOCAL ROLE ocs_policy_worker');
        const requestDigest = createHash('sha256').update(`t943-commercial-${randomUUID()}`).digest();
        const result = await client.query(`SELECT * FROM app_reserve_policy_extraction_ai_usage(
          $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`, [targetAgencyId, lease.id, lease.attempts,
          lease.lease_token, requestDigest, 'anthropic', commercialSnapshot.model, commercialSnapshot.rateCardVersion,
          JSON.stringify(pricingSnapshot), reservedCostMicros]);
        await client.query('ROLLBACK');
        return result.rows[0];
      } finally {
        await client.query('ROLLBACK').catch(() => {});
        client.release();
      }
    };
    const policyWithApproval = { provider: 'anthropic', model: 'demo-balanced', monthlyBudget: 1, modelApproval: commercialModelDecision };
    const alteredSnapshot = { ...commercialSnapshot, ratesPerMillionMicros: { ...commercialSnapshot.ratesPerMillionMicros,
      input: commercialSnapshot.ratesPerMillionMicros.input + 1 } };
    const commercialLease = leaseFor(4);
    await assert.rejects(directCommercialReserve(commercialLease, alteredSnapshot, commercialSnapshot.maxRequestCostMicros),
      /AI usage reservation failed|AI usage reservation is invalid|AI model approval/);
    await assert.rejects(directCommercialReserve(commercialLease, commercialSnapshot,
      commercialSnapshot.maxRequestCostMicros, secondIdentityAgencyId), /worker identity is not active|unauthorized/);
    await policyTenant.databasePool.query(`UPDATE agency_ai_policies SET settings=jsonb_set(settings,'{modelApproval,sourceCheckedAt}','"2026-10-01"'::jsonb),version=version+1
      WHERE agency_id=$1`, [policyTenant.agencyId]);
    await assert.rejects(directCommercialReserve(commercialLease, commercialSnapshot, commercialSnapshot.maxRequestCostMicros),
      /AI usage reservation failed|AI usage reservation is invalid|AI model approval/);
    await policyTenant.databasePool.query('UPDATE agency_ai_policies SET settings=$2::jsonb,version=version+1 WHERE agency_id=$1',
      [policyTenant.agencyId, JSON.stringify(policyWithApproval)]);
    const commercialReservation = await commercialLedger.reserve({ lease: commercialLease,
      provider: { provider: 'anthropic', model: commercialSnapshot.model } });
    assert.equal(commercialReservation.allowed, true, 'valid Claude model can reserve usage under agency approval');
    await policyTenant.databasePool.query(`UPDATE agency_ai_policies SET settings=jsonb_set(settings,'{modelApproval,status}','"rejected"'::jsonb),version=version+1
      WHERE agency_id=$1`, [policyTenant.agencyId]);
    await assert.rejects(commercialLedger.markStarted({ lease: commercialLease, reservationId: commercialReservation.reservationId }),
      error => error.code === 'AI_USAGE_LEDGER_FAILED');
    await policyTenant.databasePool.query('UPDATE agency_ai_policies SET settings=$2::jsonb,version=version+1 WHERE agency_id=$1',
      [policyTenant.agencyId, JSON.stringify(policyWithApproval)]);
    const commercialStarted = await commercialLedger.markStarted({ lease: commercialLease, reservationId: commercialReservation.reservationId });
    assert.ok(commercialStarted.providerStartedAt, 'current agency approval permits the fenced start transition');
    assert.equal((await commercialLedger.settle({ lease: commercialLease, reservationId: commercialReservation.reservationId,
      usage: { inputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 1 } })).status, 'settled');

    const sonnetProposal = getAiModelProposal('anthropic', 'claude-sonnet-5-5');
    const sonnetDecision = transitionAiModelApproval(
      transitionAiModelApproval(null, { action: 'propose', provider: 'anthropic', model: sonnetProposal.model },
        { actorId: policyTenant.actorId, monthlyBudget: 1, now: modelDecisionTime }),
      { action: 'approve' }, { actorId: policyTenant.actorId, monthlyBudget: 1, now: modelDecisionTime },
    );
    const sonnetBinding = resolveApprovedAiModelUsageBinding(sonnetDecision, { monthlyBudget: 1, now: modelDecisionTime });
    const sonnetLedger = policyResources.createUsageLedger({
      pricing: sonnetProposal,
      tokenCaps: { maxInputTokens: sonnetBinding.maxInputTokens, maxOutputTokens: sonnetBinding.maxOutputTokens },
      reservationCostMicros: sonnetBinding.maxRequestCostMicros,
      modelApproval: sonnetDecision,
      monthlyBudget: 1,
    });
    await policyTenant.databasePool.query('UPDATE agency_ai_policies SET settings=$2::jsonb,version=version+1 WHERE agency_id=$1',
      [policyTenant.agencyId, JSON.stringify({ ...policyWithApproval, modelApproval: sonnetDecision })]);
    const sonnetLease = leaseFor(5);
    const sonnetReservation = await sonnetLedger.reserve({ lease: sonnetLease,
      provider: { provider: 'anthropic', model: sonnetBinding.model } });
    assert.equal(sonnetReservation.allowed, true, 'valid Sonnet model can reserve under the matching agency approval');
    assert.ok((await sonnetLedger.markStarted({ lease: sonnetLease, reservationId: sonnetReservation.reservationId })).providerStartedAt);
    assert.equal((await sonnetLedger.settle({ lease: sonnetLease, reservationId: sonnetReservation.reservationId,
      usage: { inputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 1 } })).status, 'settled');
    await policyResources.close();
    assert.equal(policyResourceCloseCount, 1);
    await assert.rejects(Promise.resolve().then(() => boundLedger.reapUnstarted({ olderThanSeconds: 60, limit: 10 })), /resources are invalid/);
  } finally {
    if (policyResources) await policyResources.close().catch(() => {});
    await policyExtractionIntegrationPool?.end();
    policyExtractionIntegrationPool = undefined;
  }
  checks.push('signed policy-extraction resources bind private storage and the AI usage ledger to one dedicated PostgreSQL agency; demo, approved Haiku and Sonnet reservations, altered/stale pricing rejection, revoked-approval start rejection, cross-agency worker rejection, settlement, release, recovery, and budget fences pass without invoking a provider');

  const createLeasedProcessConfig = async ({ agency, authority, controlPlanePool, deployment, controlPlaneUrl, signingKeys, signingPublicKeys, attestationKeys, recoveryKeys }) => {
    const signingState = await controlPlanePool.query('SELECT active_key_id FROM ocs_control.signing_key_state WHERE singleton=true');
    const activeSigningKeyId = signingState.rows[0]?.active_key_id;
    assert.ok(signingKeys.has(activeSigningKeyId), `${agency.label} process must load its authority's active signing key`);
    const databaseUrl = new URL(agency.connectionString);
    databaseUrl.pathname = `/${agency.name}`;
    databaseUrl.username = 'ocs_app';
    databaseUrl.password = tenantAppRolePassword;
    const documentRoot = path.join(tempDirectory, `leased-${agency.label}`);
    await mkdir(documentRoot, { recursive: true });
    return {
      label: agency.label,
      agencyId: agency.agencyId,
      actorId: agency.actorId,
      membershipId: agency.membershipId,
      role: agency.role,
      deploymentId: deployment.deploymentId,
      runtimeId: deployment.runtimeId,
      deploymentGeneration: deployment.generation,
      databaseResourceId: agency.databaseResourceId,
      databaseUrl: databaseUrl.toString(),
      controlPlaneUrl: controlPlaneUrl.toString(),
      documentRoot,
      occurredAt,
      activeSigningKeyId,
      signingPrivateKey: encodeKey(signingKeys.get(activeSigningKeyId), 'pkcs8'),
      signingPublicKeys: [...signingPublicKeys].map(([id, key]) => [id, encodeKey(key, 'spki')]),
      attestationPublicKeys: [...attestationKeys].map(([id, key]) => [id, encodeKey(key, 'spki')]),
      recoveryPublicKeys: [...recoveryKeys].map(([id, key]) => [id, encodeKey(key, 'spki')]),
    };
  };
  const agencyAProcessConfig = await createLeasedProcessConfig({
    agency: apiAgencyA, authority: rotatedRepository, controlPlanePool: repositoryPool, deployment: currentAgencyADeployment,
    controlPlaneUrl: repositoryUrl,
    signingKeys: new Map([['smoke-test-key', privateKey], ['smoke-test-key-v2', rotatedSigningPair.privateKey]]),
    signingPublicKeys: rotatedTrustSet,
    attestationKeys: trustedResourceAttestationKeys.get(agencyId),
    recoveryKeys: trustedResourceAttestationRecoveryKeys.get(agencyId),
  });
  const agencyBProcessConfig = await createLeasedProcessConfig({
    agency: apiAgencyB, authority: secondAgencyRepository, controlPlanePool: secondRepositoryPool, deployment: currentAgencyBDeployment,
    controlPlaneUrl: secondRepositoryUrl,
    signingKeys: new Map([['smoke-second-agency-key', secondAgencySigningPair.privateKey]]),
    signingPublicKeys: secondAgencyTrustedPublicKeys,
    attestationKeys: secondTrustedResourceAttestationKeys.get(secondIdentityAgencyId),
    recoveryKeys: new Map(),
  });
  const agencyALeaseProvider = createTenantRuntimeLeaseProvider({ repository: rotatedRepository, maxLeaseDurationMs: 5_000 });
  const agencyBLeaseProvider = createTenantRuntimeLeaseProvider({ repository: secondAgencyRepository, maxLeaseDurationMs: 5_000 });
  const leasedApiA = await startLeasedTenantApiProcess(agencyAProcessConfig);
  const leasedApiB = await startLeasedTenantApiProcess(agencyBProcessConfig);
  const initialLeases = await Promise.all([
    waitForCurrentProcessLease(agencyALeaseProvider, leasedApiA),
    waitForCurrentProcessLease(agencyBLeaseProvider, leasedApiB),
  ]);
  assert.ok(initialLeases.every(Boolean), 'both child processes publish a latest durable lease generation');
  const [leasedClaimsA, leasedClaimsB] = await Promise.all([
    fetch(`${leasedApiA.ready.address}/v1/claims`),
    fetch(`${leasedApiB.ready.address}/v1/claims`),
  ]);
  assert.equal(leasedClaimsA.status, 200, await leasedClaimsA.clone().text());
  assert.equal(leasedClaimsB.status, 200, await leasedClaimsB.clone().text());
  assert.ok(await waitForCurrentProcessLease(agencyALeaseProvider, leasedApiA));
  assert.ok(await waitForCurrentProcessLease(agencyBLeaseProvider, leasedApiB));
  assert.notEqual(initialLeases[0].agencyId, initialLeases[1].agencyId);

  const agencyANextDeployment = await provisionAndPromote({
    agency: apiAgencyA, authority: rotatedRepository, incumbent: currentAgencyADeployment, expectedMarkerCreated: false,
  });
  const agencyARevokedResponse = await fetch(`${leasedApiA.ready.address}/v1/claims`);
  assert.equal(agencyARevokedResponse.status, 503);
  assert.equal(agencyARevokedResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await agencyARevokedResponse.json(), { error: 'service_unavailable' });
  await leasedApiA.waitFor('lease-lost');
  await leasedApiA.waitFor('closed');
  assert.deepEqual(leasedApiA.messages.filter(({ type }) => type === 'close-stage').map(({ step }) => step), [
    'app-close-start', 'app-close-complete', 'lease-release-start', 'lease-release-complete', 'pool-close-start', 'pool-close-complete',
  ]);
  assert.equal((await leasedApiA.exited).code, 0);
  assert.equal(await agencyALeaseProvider.assertCurrent(leasedApiA.currentLease()), false);
  assert.ok(await waitForCurrentProcessLease(agencyBLeaseProvider, leasedApiB), 'agency B must retain a current heartbeat while agency A is promoted');
  assert.equal((await fetch(`${leasedApiB.ready.address}/v1/claims`)).status, 200);

  const agencyAReplacementConfig = await createLeasedProcessConfig({
    agency: apiAgencyA, authority: rotatedRepository, controlPlanePool: repositoryPool, deployment: agencyANextDeployment,
    controlPlaneUrl: repositoryUrl,
    signingKeys: new Map([['smoke-test-key', privateKey], ['smoke-test-key-v2', rotatedSigningPair.privateKey]]),
    signingPublicKeys: rotatedTrustSet,
    attestationKeys: trustedResourceAttestationKeys.get(agencyId),
    recoveryKeys: trustedResourceAttestationRecoveryKeys.get(agencyId),
  });
  const replacementLeasedApiA = await startLeasedTenantApiProcess(agencyAReplacementConfig);
  assert.notEqual(replacementLeasedApiA.currentLease().leaseId, initialLeases[0].leaseId);
  assert.equal((await fetch(`${replacementLeasedApiA.ready.address}/v1/claims`)).status, 200);

  const agencyBNextDeployment = await provisionAndPromote({
    agency: apiAgencyB, authority: secondAgencyRepository, incumbent: currentAgencyBDeployment, expectedMarkerCreated: false,
  });
  const agencyBRevokedResponse = await fetch(`${leasedApiB.ready.address}/v1/claims`);
  assert.equal(agencyBRevokedResponse.status, 503);
  assert.equal(agencyBRevokedResponse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await agencyBRevokedResponse.json(), { error: 'service_unavailable' });
  await leasedApiB.waitFor('lease-lost');
  await leasedApiB.waitFor('closed');
  assert.deepEqual(leasedApiB.messages.filter(({ type }) => type === 'close-stage').map(({ step }) => step), [
    'app-close-start', 'app-close-complete', 'lease-release-start', 'lease-release-complete', 'pool-close-start', 'pool-close-complete',
  ]);
  assert.equal((await leasedApiB.exited).code, 0);
  assert.equal(await agencyBLeaseProvider.assertCurrent(leasedApiB.currentLease()), false);
  assert.ok(await waitForCurrentProcessLease(agencyALeaseProvider, replacementLeasedApiA, 100, 50), 'agency A must retain a current heartbeat while agency B is promoted');
  assert.equal((await fetch(`${replacementLeasedApiA.ready.address}/v1/claims`)).status, 200);

  const agencyBReplacementConfig = await createLeasedProcessConfig({
    agency: apiAgencyB, authority: secondAgencyRepository, controlPlanePool: secondRepositoryPool, deployment: agencyBNextDeployment,
    controlPlaneUrl: secondRepositoryUrl,
    signingKeys: new Map([['smoke-second-agency-key', secondAgencySigningPair.privateKey]]),
    signingPublicKeys: secondAgencyTrustedPublicKeys,
    attestationKeys: secondTrustedResourceAttestationKeys.get(secondIdentityAgencyId),
    recoveryKeys: new Map(),
  });
  const replacementLeasedApiB = await startLeasedTenantApiProcess(agencyBReplacementConfig);
  assert.notEqual(replacementLeasedApiB.currentLease().leaseId, initialLeases[1].leaseId);
  assert.equal((await fetch(`${replacementLeasedApiB.ready.address}/v1/claims`)).status, 200);
  await Promise.all([replacementLeasedApiA, replacementLeasedApiB].map(async (process) => {
    await stopDedicatedTenantApi(process.child);
    assert.equal((await process.exited).code, 0);
  }));
  assert.deepEqual(await Promise.all([
    agencyALeaseProvider.assertCurrent(replacementLeasedApiA.currentLease()),
    agencyBLeaseProvider.assertCurrent(replacementLeasedApiB.currentLease()),
  ]), [false, false]);
  checks.push('T925 composes two full tenant APIs with separate dedicated database identities and lease authorities; agency promotion returns 503/no-store only for the revoked process, closes it, preserves the other agency, and fresh processes restart with new leases');

  const beforeRollbackLineage = (await repository.readTenantDeploymentInventory()).deployments;
  const activeForLineage = beforeRollbackLineage.find((item) => item.agencyId === agencyId && item.status === 'active');
  const olderDrainingForLineage = beforeRollbackLineage.find((item) => item.agencyId === agencyId && item.status === 'draining'
    && item.deploymentId !== activeForLineage?.deploymentId && item.deploymentId !== currentAgencyADeployment.deploymentId);
  assert.ok(activeForLineage && olderDrainingForLineage, 'lineage fixture must contain one active and one older draining deployment');
  assert.equal(activeForLineage.deploymentId, agencyANextDeployment.deploymentId);
  assert.notEqual(olderDrainingForLineage.deploymentId, currentAgencyADeployment.deploymentId, 'rollback target must be older than the immediate predecessor');
  const lineageCandidateInput = { manifest: makeManifest(), operationId: randomUUID(), actorId, occurredAt };
  const newestLineageCandidate = (await rotatedRepository.createDraft(lineageCandidateInput)).manifest;
  assert.equal((await rotatedRepository.createDraft(lineageCandidateInput)).replayed, true);
  await rotatedRepository.transition({ deploymentId: newestLineageCandidate.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1, operationId: randomUUID(), actorId, occurredAt });
  await rotatedRepository.transition({ deploymentId: newestLineageCandidate.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2, operationId: randomUUID(), actorId, occurredAt, resourceAttestation: resourceAttestation({ ...newestLineageCandidate, generation: 3, status: 'provisioned' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey) });
  const newestPromotion = await rotatedRepository.promote({
    agencyId, deploymentId: newestLineageCandidate.deploymentId, expectedGeneration: 3,
    priorDeploymentId: activeForLineage.deploymentId, priorExpectedGeneration: activeForLineage.generation,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...newestLineageCandidate, generation: 4, status: 'active' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey),
  });
  assert.equal(newestPromotion.manifest.status, 'active');
  assert.equal(newestPromotion.priorManifest.status, 'draining');
  await assert.rejects(rotatedRepository.rollbackPromotion({
    agencyId, deploymentId: olderDrainingForLineage.deploymentId, expectedGeneration: olderDrainingForLineage.generation,
    priorDeploymentId: newestLineageCandidate.deploymentId, priorExpectedGeneration: newestPromotion.manifest.generation,
    operationId: randomUUID(), actorId, occurredAt,
    resourceAttestation: resourceAttestation({ ...olderDrainingForLineage, generation: olderDrainingForLineage.generation + 1, status: 'active' }, 'smoke-provisioner-v3', recoveredReadinessAttestationPair.privateKey),
  }), (error) => error.code === 'CONTROL_PLANE_CONFLICT');
  const finalLineageInventory = (await rotatedRepository.readTenantDeploymentInventory()).deployments;
  assert.equal(finalLineageInventory.find((item) => item.deploymentId === newestLineageCandidate.deploymentId)?.status, 'active');
  assert.equal(finalLineageInventory.find((item) => item.deploymentId === olderDrainingForLineage.deploymentId)?.status, 'draining');
  checks.push('PostgreSQL control-plane rollback rejects a historical draining deployment and preserves the active immediate-predecessor lineage');

  console.log(JSON.stringify({ status: 'pass', checks, measurements, postgres: 'local disposable PostgreSQL 17', externalConnections: false, syntheticDataOnly: true }));
} finally {
  await Promise.all(apiProcesses.map((child) => stopDedicatedTenantApi(child).catch(() => {})));
  await Promise.all(apiTenantPools.map((apiTenantPool) => apiTenantPool.end()));
  await scannerIdentityPool?.end();
  await policyWorkerIdentityPool?.end();
  await Promise.all(benchmarkPools.map((benchmarkPool) => benchmarkPool.end()));
  await repositoryPool?.end();
  await secondRepositoryPool?.end();
  await secondTenantPool?.end();
  await tenantPool?.end();
  await pool?.end();
  if (tempDirectory) await rm(tempDirectory, { recursive: true, force: true });
  if (containerCreated) {
    try { docker(['rm', '--force', container]); } catch { /* `--rm` may have already removed it. */ }
  }
  for (const additionalContainer of additionalContainers) {
    try { docker(['rm', '--force', additionalContainer]); } catch { /* `--rm` may have already removed it. */ }
  }
  if (networkCreated) {
    try { docker(['network', 'rm', network]); } catch { /* Keep cleanup idempotent. */ }
  }
}
