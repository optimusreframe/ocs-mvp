import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  assertBackupWorkerCompositionRegistered,
  createBackupWorkerCompositionRegistry,
  parseBackupWorkerRuntimeConfig,
  resolveRegisteredBackupWorkerComposition,
} from '../db/backup-worker-runtime-config.js';
import { productionBackupWorkerRegistry } from '../db/backup-worker-production-registry.js';

const validEnv = {
  OCS_RUNTIME: 'production',
  OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
  OCS_BACKUP_WORKER_RUNTIME_ID: 'a1111111-1111-4111-8111-111111111111',
  OCS_RELEASE_ID: 'ocs-2026.11.04+test',
  OCS_TENANT_PUBLIC_ORIGIN: 'https://backup-tenant.example.invalid',
  OCS_BACKUP_WORKER_ENABLED: '1',
  OCS_BACKUP_WORKER_COMPOSITION_ID: 'ocs-backup-synthetic-v1',
  OCS_BACKUP_RUNTIME_LEASE_TTL_MS: '3000',
  OCS_BACKUP_RUNTIME_LEASE_HEARTBEAT_MS: '1000',
  DATABASE_URL: 'postgres://must-not-be-read:fake@db.invalid/ocs',
  AWS_SECRET_ACCESS_KEY: 'must-not-be-read',
};
const manifestKeys = generateKeyPairSync('ed25519');
function manifestDependencies({ wrongWorkerId = false, wrongLeasePolicy = false } = {}) {
  const leaseEvents = [];
  const manifest = {
    schemaVersion: 3, deploymentId: '41111111-1111-4111-8111-111111111111',
    agencyId: validEnv.OCS_AGENCY_ID, generation: 1, status: 'active',
    runtimeId: '31111111-1111-4111-8111-111111111111',
    publicOrigin: validEnv.OCS_TENANT_PUBLIC_ORIGIN, releaseId: validEnv.OCS_RELEASE_ID,
    resourceBindings: { database: 'db:backup-test', objectStorage: 'objects:backup-test', encryptionKeys: 'keys:backup-test', workerQueue: 'queue:backup-test', backups: 'backup:backup-test' },
    workerRuntimeIds: {
      documentScanner: '51111111-1111-4111-8111-111111111111', policyExtraction: '61111111-1111-4111-8111-111111111111',
      claimExport: '71111111-1111-4111-8111-111111111111', portalDelivery: '81111111-1111-4111-8111-111111111111',
      automationSchedule: '91111111-1111-4111-8111-111111111111', backup: wrongWorkerId ? 'f1111111-1111-4111-8111-111111111111' : validEnv.OCS_BACKUP_WORKER_RUNTIME_ID,
      idempotencyRetention: 'b1111111-1111-4111-8111-111111111111', rateLimitRetention: 'c1111111-1111-4111-8111-111111111111',
      policyJobRetention: 'd1111111-1111-4111-8111-111111111111', oidcLoginTransactionRetention: 'e1111111-1111-4111-8111-111111111111',
      claimExportRetention: 'f2111111-1111-4111-8111-111111111111', contactChallengeExpiry: 'f3111111-1111-4111-8111-111111111111',
      backupRestoreSessionReconciliation: 'a7111111-1111-4111-8111-111111111111',
    },
    workerLeasePolicies: Object.fromEntries(['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation'].map((field) => [field, wrongLeasePolicy && field === 'backup' ? { ttlMs: 600, heartbeatMs: 200 } : { ttlMs: 3000, heartbeatMs: 1000 }])),
  };
  const payload = Buffer.from(JSON.stringify(manifest));
  return {
    tenantDeploymentProvider: {
      kind: 'tenant-deployment-manifest-provider',
      async readDeployment({ agencyId, workerKind, workerRuntimeId }) {
        assert.equal(agencyId, validEnv.OCS_AGENCY_ID);
        assert.equal(workerKind, 'backup');
        assert.equal(workerRuntimeId, validEnv.OCS_BACKUP_WORKER_RUNTIME_ID);
        return { payload, signature: sign(null, payload, manifestKeys.privateKey), keyId: 'backup-manifest-v1' };
      },
    },
    leaseEvents,
    runtimeLeaseProvider: {
      kind: 'ocs-runtime-lease-provider',
      async acquire(scope) {
        leaseEvents.push({ kind: 'acquired', scope });
        return { ...scope, leaseId: 'c1111111-1111-4111-8111-111111111111', generation: 1 };
      },
      async renew(lease) {
        leaseEvents.push({ kind: 'renewed', generation: lease.generation });
        return { ...lease, generation: lease.generation + 1 };
      },
      async release(lease) {
        leaseEvents.push({ kind: 'released', generation: lease.generation });
        return { released: true };
      },
    },
    trustedTenantManifestPublicKeys: new Map([['backup-manifest-v1', manifestKeys.publicKey]]),
  };
}

test('worker config binds dedicated agency identity while omitting ambient service variables', () => {
  const config = parseBackupWorkerRuntimeConfig(validEnv);
  assert.deepEqual(config, {
    runtime: 'production', compositionId: 'ocs-backup-synthetic-v1', agencyId: validEnv.OCS_AGENCY_ID,
    workerRuntimeId: validEnv.OCS_BACKUP_WORKER_RUNTIME_ID, releaseId: validEnv.OCS_RELEASE_ID,
    publicOrigin: validEnv.OCS_TENANT_PUBLIC_ORIGIN,
    runtimeLeasePolicy: { workerKind: 'backup', ttlMs: 3000, heartbeatMs: 1000 },
  });
  assert.deepEqual(Object.keys(config).sort(), ['agencyId', 'compositionId', 'publicOrigin', 'releaseId', 'runtime', 'runtimeLeasePolicy', 'workerRuntimeId']);
  assert.ok(Object.isFrozen(config));
});

test('backup worker rejects a signed manifest assigned to a different runtime before preparing its factory', async () => {
  let preparations = 0;
  const registry = createBackupWorkerCompositionRegistry({
    'ocs-backup-synthetic-v1': async () => {
      preparations += 1;
      return Object.freeze({ kind: 'lookalike' });
    },
  });
  const config = parseBackupWorkerRuntimeConfig(validEnv);
  await assert.rejects(resolveRegisteredBackupWorkerComposition({ config, registry, ...manifestDependencies({ wrongWorkerId: true }) }), /runtime configuration is invalid/);
  assert.equal(preparations, 0);
});

test('backup worker rejects a signed lease policy that differs from its deployment environment', async () => {
  let preparations = 0;
  const registry = createBackupWorkerCompositionRegistry({
    'ocs-backup-synthetic-v1': async () => { preparations += 1; return Object.freeze({ kind: 'lookalike' }); },
  });
  const config = parseBackupWorkerRuntimeConfig(validEnv);
  await assert.rejects(resolveRegisteredBackupWorkerComposition({ config, registry, ...manifestDependencies({ wrongLeasePolicy: true }) }), /runtime configuration is invalid/);
  assert.equal(preparations, 0);
});

test('backup runtime refuses to compose without a durable runtime lease provider', async () => {
  let prepared = 0;
  let manifestReads = 0;
  const registry = createBackupWorkerCompositionRegistry({
    'ocs-backup-synthetic-v1': async () => { prepared += 1; return Object.freeze({ kind: 'lookalike' }); },
  });
  const dependencies = manifestDependencies();
  const tenantDeploymentProvider = {
    ...dependencies.tenantDeploymentProvider,
    async readDeployment(args) { manifestReads += 1; return dependencies.tenantDeploymentProvider.readDeployment(args); },
  };
  await assert.rejects(resolveRegisteredBackupWorkerComposition({
    config: parseBackupWorkerRuntimeConfig(validEnv), registry, tenantDeploymentProvider,
    trustedTenantManifestPublicKeys: dependencies.trustedTenantManifestPublicKeys,
  }), /runtime configuration is invalid/);
  assert.equal(manifestReads, 0);
  assert.equal(prepared, 0);
});

test('worker config rejects disabled, local, absent, path-like, or malformed composition selectors', () => {
  for (const override of [
    { OCS_RUNTIME: 'local-development' },
    { OCS_BACKUP_WORKER_ENABLED: '0' },
    { OCS_BACKUP_WORKER_COMPOSITION_ID: '' },
    { OCS_BACKUP_WORKER_COMPOSITION_ID: '../../module.js' },
    { OCS_BACKUP_WORKER_COMPOSITION_ID: 'OCS_BACKUP_V1' },
    { OCS_BACKUP_WORKER_COMPOSITION_ID: 'x'.repeat(100) },
    { OCS_BACKUP_RUNTIME_LEASE_TTL_MS: undefined },
    { OCS_BACKUP_RUNTIME_LEASE_TTL_MS: '900', OCS_BACKUP_RUNTIME_LEASE_HEARTBEAT_MS: '301' },
  ]) assert.throws(() => parseBackupWorkerRuntimeConfig({ ...validEnv, ...override }), /runtime configuration is invalid/);
});

test('unknown IDs fail before any registered factory can run', async () => {
  let called = false;
  const registry = createBackupWorkerCompositionRegistry({ 'ocs-backup-known-v1': () => { called = true; } });
  const config = parseBackupWorkerRuntimeConfig(validEnv);
  assert.throws(() => assertBackupWorkerCompositionRegistered({ config, registry }), /runtime configuration is invalid/);
  assert.equal(called, false);
  await assert.rejects(resolveRegisteredBackupWorkerComposition({ config, registry, ...manifestDependencies() }), /runtime configuration is invalid/);
  assert.equal(called, false);
});

test('registry invokes only a statically registered factory with a minimal frozen selector and rejects unbranded results', async () => {
  let received;
  const registry = createBackupWorkerCompositionRegistry({
    'ocs-backup-synthetic-v1': (context) => { received = context; return Object.freeze({ kind: 'lookalike' }); },
  });
  const config = parseBackupWorkerRuntimeConfig(validEnv);
  const dependencies = manifestDependencies();
  assert.doesNotThrow(() => assertBackupWorkerCompositionRegistered({ config, registry }));
  const wrongId = parseBackupWorkerRuntimeConfig({ ...validEnv, OCS_BACKUP_WORKER_COMPOSITION_ID: 'ocs-backup-other-v1' });
  await assert.rejects(resolveRegisteredBackupWorkerComposition({ config: wrongId, registry, ...dependencies }), /runtime configuration is invalid/);
  assert.equal(received, undefined);
  await assert.rejects(resolveRegisteredBackupWorkerComposition({ config, registry, ...dependencies }), /runtime configuration is invalid/);
  assert.equal(received.runtime, 'production');
  assert.equal(received.compositionId, 'ocs-backup-synthetic-v1');
  assert.equal(received.agencyId, validEnv.OCS_AGENCY_ID);
  assert.equal(received.tenantDeployment.manifest.workerRuntimeIds.backup, validEnv.OCS_BACKUP_WORKER_RUNTIME_ID);
  assert.deepEqual(received.restoreScope, { agencyId: validEnv.OCS_AGENCY_ID, deploymentId: '41111111-1111-4111-8111-111111111111', databaseResourceId: 'db:backup-test' });
  assert.ok(Object.isFrozen(received.restoreScope));
  assert.deepEqual(received.runtimeLeasePolicy, config.runtimeLeasePolicy);
  assert.ok(Object.isFrozen(received));
  assert.deepEqual(dependencies.leaseEvents.map((event) => event.kind), ['acquired'],
    'an unbranded composition without a close hook retains its lease until expiry');
});

test('backup runtime rejects a lease scoped to another deployment and releases it before resource preparation', async () => {
  let prepared = 0;
  const registry = createBackupWorkerCompositionRegistry({
    'ocs-backup-synthetic-v1': async () => { prepared += 1; return Object.freeze({ kind: 'lookalike' }); },
  });
  const dependencies = manifestDependencies();
  const acquire = dependencies.runtimeLeaseProvider.acquire;
  dependencies.runtimeLeaseProvider.acquire = async (scope) => ({
    ...(await acquire(scope)), deploymentId: '99999999-9999-4999-8999-999999999999',
  });
  await assert.rejects(resolveRegisteredBackupWorkerComposition({
    config: parseBackupWorkerRuntimeConfig(validEnv), registry, ...dependencies,
  }), /runtime configuration is invalid/);
  assert.equal(prepared, 0);
  assert.deepEqual(dependencies.leaseEvents.map((event) => event.kind), ['acquired', 'released']);
});

test('production registry is empty by default and preflight refuses without invoking providers', () => {
  const config = parseBackupWorkerRuntimeConfig(validEnv);
  assert.throws(() => assertBackupWorkerCompositionRegistered({ config, registry: productionBackupWorkerRegistry }), /runtime configuration is invalid/);
  const result = spawnSync(process.execPath, [new URL('../db/backup-worker-config-preflight.js', import.meta.url).pathname], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...validEnv, SECRET_VALUE: 'never-print-this' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /static composition is not registered/);
  assert.match(result.stderr, /OCS_BACKUP_WORKER_ENABLED/);
  assert.match(result.stderr, /OCS_BACKUP_WORKER_COMPOSITION_ID/);
  assert.doesNotMatch(result.stdout + result.stderr, /never-print-this|db\.invalid|must-not-be-read/);
  assert.doesNotMatch(result.stdout, /contacted/);
});

test('backup preflight names missing selectors without echoing environment values',()=>{
  const result=spawnSync(process.execPath,[new URL('../db/backup-worker-config-preflight.js',import.meta.url).pathname],{
    encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH??'',OCS_RUNTIME:'production',SECRET_VALUE:'synthetic-must-not-appear'},
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,/OCS_BACKUP_WORKER_ENABLED/);
  assert.match(result.stderr,/OCS_BACKUP_WORKER_COMPOSITION_ID/);
  assert.doesNotMatch(result.stdout+result.stderr,/synthetic-must-not-appear|https?:\/\//);
});

test('backup preflight rejects malformed selectors without reflecting their values',()=>{
  const marker='../../private-synthetic-backup-selector';
  const result=spawnSync(process.execPath,[new URL('../db/backup-worker-config-preflight.js',import.meta.url).pathname],{
    encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH??'',OCS_RUNTIME:'production',OCS_BACKUP_WORKER_ENABLED:'1',OCS_BACKUP_WORKER_COMPOSITION_ID:marker},
  });
  assert.equal(result.status,1);
  assert.match(result.stderr,/configuration preflight failed/);
  assert.match(result.stderr,/OCS_BACKUP_WORKER_ENABLED/);
  assert.match(result.stderr,/OCS_BACKUP_WORKER_COMPOSITION_ID/);
  assert.doesNotMatch(result.stdout+result.stderr,/private-synthetic-backup-selector|https?:\/\//);
});

test('direct CLI stays closed when production has no static composition', () => {
  const result = spawnSync(process.execPath, [new URL('../db/backup-worker-cli.js', import.meta.url).pathname,
    'backup', '--artifact-id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...validEnv },
  });
  assert.equal(result.status, 78);
  assert.match(result.stderr, /no valid static production composition/);
  assert.doesNotMatch(result.stdout + result.stderr, /db\.invalid|must-not-be-read/);
});
