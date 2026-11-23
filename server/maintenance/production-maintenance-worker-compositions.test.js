import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { createProductionBackupRestoreReconciliationResources, createProductionMaintenanceWorkerRegistry, createProductionTenantMaintenanceResources, PRODUCTION_MAINTENANCE_COMPOSITION_ID } from './production-maintenance-worker-compositions.js';
import { PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS, runRegisteredProductionWorker } from '../production-worker-runtime.js';
import { PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from '../runtime-lease-policy.js';
import { createAgencyScopedBackupRestoreTarget } from '../db/backup-restore-worker.js';
import { createBackupRestoreTargetProviderAdapter, createControlPlaneBackupRestoreTargetProviderAdapter } from '../db/backup-restore-target-provider.js';
import { countBackupRestoreTargetProviderRegistrations, createBackupRestoreTargetProviderRegistry } from '../db/backup-restore-target-provider-registry.js';
import { productionBackupRestoreTargetProviderRegistry } from '../db/backup-restore-target-production-registry.js';
import { createBackupRestoreTargetLeaseChallenge } from '../db/backup-restore-target-attestation.js';
import { createBackupRestoreSessionPoolProviderAdapter } from '../control-plane/backup-restore-session-pool-provider.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const releaseId = 'ocs-maintenance-test.1';
const publicOrigin = 'https://agency.example.invalid';
const workerFields = {
  'idempotency-retention': 'idempotencyRetention', 'rate-limit-retention': 'rateLimitRetention',
  'policy-job-retention': 'policyJobRetention', 'oidc-login-transaction-retention': 'oidcLoginTransactionRetention',
  'claim-export-retention': 'claimExportRetention', 'contact-challenge-expiry': 'contactChallengeExpiry',
  'backup-restore-session-reconciliation': 'backupRestoreSessionReconciliation',
};
const runtimePrefixes = ['b1', 'c2', 'd3', 'e4', 'f5', 'a6', 'a7'];
const runtimeIds = Object.fromEntries(Object.keys(workerFields).map((kind, index) => [kind, `${runtimePrefixes[index]}111111-1111-4111-8111-111111111111`]));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const trustedTenantManifestPublicKeys = new Map([['maintenance-test-key', publicKey]]);
const trustedTargetProviderKeys = new Map([[agencyId, new Map([['maintenance-test-key', publicKey]])]]);
const manifest = {
  schemaVersion: 3, deploymentId: '41111111-1111-4111-8111-111111111111', agencyId,
  generation: 4, status: 'active', runtimeId: '31111111-1111-4111-8111-111111111111', publicOrigin, releaseId,
  resourceBindings: {
    database: 'db:agency-a', objectStorage: 'objects:agency-a', encryptionKeys: 'keys:agency-a',
    workerQueue: 'queue:agency-a', backups: 'backup:agency-a',
  },
  workerRuntimeIds: {
    documentScanner: '51111111-1111-4111-8111-111111111111', policyExtraction: '61111111-1111-4111-8111-111111111111',
    claimExport: '71111111-1111-4111-8111-111111111111', portalDelivery: '81111111-1111-4111-8111-111111111111',
    automationSchedule: '91111111-1111-4111-8111-111111111111', backup: 'a1111111-1111-4111-8111-111111111111',
    ...Object.fromEntries(Object.entries(workerFields).map(([kind, field]) => [field, runtimeIds[kind]])),
  },
  workerLeasePolicies: Object.fromEntries(['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation'].map((field) => [field, { ttlMs: 900, heartbeatMs: 200 }])),
};
const payload = Buffer.from(JSON.stringify(manifest));
const envelope = { payload, signature: sign(null, payload, privateKey), keyId: 'maintenance-test-key' };

function runtimeLeaseProvider(workerKind) {
  return {
    kind: 'ocs-runtime-lease-provider',
    async acquire({ agencyId: scopedAgencyId, deploymentId, workerRuntimeId, deploymentGeneration }) {
      return {
        leaseId: randomUUID(), agencyId: scopedAgencyId, deploymentId, workerKind,
        workerRuntimeId, deploymentGeneration, generation: 1, leaseDurationMs: 900,
      };
    },
    async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
    async release() { return { released: true }; },
  };
}

function configFor(workerKind) {
  const variables = PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[workerKind];
  const [enabledKey, compositionKey] = variables.slice(-2);
  const leasePolicy = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[workerKind];
  return {
    enabledKey, compositionKey,
    env: {
      OCS_RUNTIME: 'production', OCS_AGENCY_ID: agencyId, OCS_WORKER_RUNTIME_ID: runtimeIds[workerKind],
      OCS_RELEASE_ID: releaseId, OCS_TENANT_PUBLIC_ORIGIN: publicOrigin,
      [leasePolicy.ttlMs]: '900', [leasePolicy.heartbeatMs]: '200',
      [enabledKey]: '1', [compositionKey]: PRODUCTION_MAINTENANCE_COMPOSITION_ID,
    },
  };
}

function operationsFor(workerKind, controller) {
  const run = async () => { controller.abort(); return 0; };
  if (workerKind === 'idempotency-retention') return { [workerKind]: async () => { controller.abort(); return 0; } };
  if (workerKind === 'contact-challenge-expiry') return {};
  return { [workerKind]: run };
}

function targetProviderForScope(scope) {
  return createTestControlPlaneTargetProvider({
    agencyId: scope.agencyId,
    async openDedicatedTarget({ scope: requestedScope }) {
      assert.deepEqual(requestedScope, scope);
      return {
        databaseResourceId: scope.databaseResourceId,
        ...signedTargetLease(scope),
        target: createAgencyScopedBackupRestoreTarget({
          ...scope,
          async prepare() { throw new Error('not used'); }, async restore() { throw new Error('not used'); },
          async verify() { throw new Error('not used'); }, async cleanup() { return { removed: true }; },
        }),
        async close() {},
      };
    },
  });
}

function targetProviderRegistryForScope(scope, provider = targetProviderForScope(scope)) {
  return createBackupRestoreTargetProviderRegistry({
    [scope.agencyId]: async (selectedScope) => {
      assert.deepEqual(selectedScope, scope);
      return provider;
    },
  });
}

function createTestControlPlaneTargetProvider({ agencyId: providerAgencyId, openDedicatedTarget }) {
  return createControlPlaneBackupRestoreTargetProviderAdapter({
    controlPlaneRepository: {
      async verifyBackupRestoreTargetLeaseAttestation({ attestation, leaseId, generation, leaseDurationMs }) {
        return { providerKeyId: attestation.keyId, leaseId, generation, leaseDurationMs };
      },
    },
    agencyId: providerAgencyId,
    timeoutPolicy: { targetOperationMs: 30_000, providerCallMs: 5_000, closeDrainMs: 5_000 },
    onLifecycleEvent() {},
    openDedicatedTarget,
  });
}

function signedTargetLease(scope, generation = 1, leaseDurationMs = 30_000, leaseId = randomUUID()) {
  const issuedAt = new Date().toISOString();
  const payload = createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt });
  return {
    leaseId, leaseGeneration: generation, leaseDurationMs,
    attestation: { keyId: 'maintenance-test-key', payload, signature: sign(null, payload, privateKey) },
    async renew({ generation: prior }) { return signedTargetRenewal(scope, leaseId, prior + 1, leaseDurationMs); },
  };
}

function signedTargetRenewal(scope, leaseId, generation, leaseDurationMs) {
  const issuedAt = new Date().toISOString();
  const payload = createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt });
  return { generation, leaseDurationMs,
    attestation: { keyId: 'maintenance-test-key', payload, signature: sign(null, payload, privateKey) } };
}

function createTestTargetProvider({ openDedicatedTarget }) {
  return createBackupRestoreTargetProviderAdapter({
    openDedicatedTarget, trustedProviderKeys: trustedTargetProviderKeys,
    attestationPolicy: { maxAgeMs: 300_000 },
    timeoutPolicy: { targetOperationMs: 30_000, providerCallMs: 5_000, closeDrainMs: 5_000 },
  });
}

function sessionPoolProviderForScope(scope, { close = async () => {} } = {}) {
  return createBackupRestoreSessionPoolProviderAdapter({
    async openControlPlanePool({ scope: requestedScope }) {
      assert.deepEqual(requestedScope, scope);
      return { pool: { async query() { return { rows: [], rowCount: 0 }; } }, close };
    },
  });
}

test('tenant-bound maintenance factories run only after signed identity and scoped resources match', async () => {
  for (const workerKind of Object.keys(workerFields)) {
    const { env } = configFor(workerKind);
    const controller = new AbortController();
    const database = { async query() { return { rows: [], rowCount: 0 }; }, async connect() { return { query: this.query, release() {} }; } };
    let opened = 0;
    let closed = 0;
    const registry = createProductionMaintenanceWorkerRegistry({
      workerKind,
      settings: workerKind === 'policy-job-retention' ? { retentionMs: 24 * 60 * 60 * 1000 }
        : workerKind === 'oidc-login-transaction-retention' ? { retentionMs: 10 * 60 * 1000 } : {},
      operations: operationsFor(workerKind, controller),
      openTenantResources: async (context) => {
        opened += 1;
        if (workerKind === 'backup-restore-session-reconciliation') {
          const scope = { agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId, databaseResourceId: 'db:agency-a' };
          return createProductionBackupRestoreReconciliationResources({
            context, controlPlanePoolProvider: sessionPoolProviderForScope({ agencyId, deploymentId: scope.deploymentId }, { close: async () => { closed += 1; } }),
            restoreTargetProviderRegistry: targetProviderRegistryForScope(scope),
            close: async () => { closed += 1; },
          });
        }
        return createProductionTenantMaintenanceResources({
          context, database, databaseResourceId: 'db:agency-a',
          ...(workerKind === 'claim-export-retention' ? { privateStorageResourceId: 'objects:agency-a', privateStorageAdapter: { async remove() {} } } : {}),
          ...(workerKind === 'contact-challenge-expiry' ? { expireContactChallenges: async () => { controller.abort(); return 0; } } : {}),
          close: async () => { closed += 1; },
        });
      },
    });
    const result = await runRegisteredProductionWorker({
      workerKind, env, registry, signal: controller.signal,
      onResult: () => controller.abort(),
      tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
      runtimeLeaseProvider: runtimeLeaseProvider(workerKind),
      trustedTenantManifestPublicKeys,
    });
    assert.equal(result.status, 'stopped', workerKind);
    assert.equal(opened, 1, workerKind);
    assert.equal(closed, 1, workerKind);
  }
});

test('maintenance resource adapter is closed when its database or export storage is not the signed agency resource', async () => {
  for (const { workerKind, databaseResourceId, privateStorageResourceId } of [
    { workerKind: 'policy-job-retention', databaseResourceId: 'db:agency-b' },
    { workerKind: 'claim-export-retention', databaseResourceId: 'db:agency-a', privateStorageResourceId: 'objects:agency-b' },
  ]) {
    const { env } = configFor(workerKind);
    const controller = new AbortController();
    let closed = 0;
    let ran = 0;
    const registry = createProductionMaintenanceWorkerRegistry({
      workerKind,
      settings: workerKind === 'policy-job-retention' ? { retentionMs: 24 * 60 * 60 * 1000 } : { batchSize: 20 },
      operations: { [workerKind]: async () => { ran += 1; controller.abort(); return 0; } },
      openTenantResources: async (context) => createProductionTenantMaintenanceResources({
        context,
        database: { async query() { return { rows: [], rowCount: 0 }; }, async connect() { return { async query() { return { rows: [], rowCount: 0 }; }, release() {} }; } },
        databaseResourceId,
        ...(workerKind === 'claim-export-retention' ? { privateStorageResourceId, privateStorageAdapter: { async remove() {} } } : {}),
        close: async () => { closed += 1; },
      }),
    });
    await assert.rejects(runRegisteredProductionWorker({
      workerKind, env, registry, signal: controller.signal,
      tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
      runtimeLeaseProvider: runtimeLeaseProvider(workerKind),
      trustedTenantManifestPublicKeys,
    }), /invalid or unavailable/);
    assert.equal(closed, 1, workerKind);
    assert.equal(ran, 0, workerKind);
  }
});

test('restore reconciliation worker stops and closes its scoped resources when its dedicated runtime lease is lost', async () => {
  const workerKind = 'backup-restore-session-reconciliation';
  const { env } = configFor(workerKind);
  const controller = new AbortController();
  let closed = 0;
  let renewals = 0;
  const leaseProvider = runtimeLeaseProvider(workerKind);
  leaseProvider.renew = async (lease) => {
    renewals += 1;
    if (renewals > 1) throw new Error('synthetic lease provider failure');
    return { ...lease, generation: lease.generation + 1 };
  };
  const registry = createProductionMaintenanceWorkerRegistry({
    workerKind, settings: { batchSize: 10, intervalMs: 60_000 },
    openTenantResources: async (context) => {
      const scope = { agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId, databaseResourceId: 'db:agency-a' };
      return createProductionBackupRestoreReconciliationResources({
        context,
        controlPlanePoolProvider: sessionPoolProviderForScope({ agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId }, { close: async () => { closed += 1; } }),
        restoreTargetProviderRegistry: targetProviderRegistryForScope(scope),
        close: async () => { closed += 1; },
      });
    },
  });
  const result = await runRegisteredProductionWorker({
    workerKind, env, registry, signal: controller.signal,
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
    runtimeLeaseProvider: leaseProvider, trustedTenantManifestPublicKeys,
  });
  assert.equal(result.status, 'lease-lost');
  assert.ok(renewals >= 2, 'the runtime supervisor observes lease loss after startup');
  assert.equal(closed, 1, 'the dedicated control-plane and restore target resources close after lease loss');
});

test('restore composition closes both providers and rejects a target mapped to another agency database', async () => {
  const workerKind = 'backup-restore-session-reconciliation';
  const { env } = configFor(workerKind);
  let targetClosed = 0;
  let controlPlaneClosed = 0;
  const registry = createProductionMaintenanceWorkerRegistry({
    workerKind,
    openTenantResources: async (context) => {
      const signedScope = { agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId, databaseResourceId: 'db:agency-a' };
      const wrongScope = { ...signedScope, databaseResourceId: 'db:agency-b' };
      const restoreTargetProvider = createTestControlPlaneTargetProvider({
        agencyId,
        async openDedicatedTarget() {
          return {
            databaseResourceId: wrongScope.databaseResourceId,
            ...signedTargetLease(wrongScope),
            target: createAgencyScopedBackupRestoreTarget({
              ...wrongScope,
              async prepare() { throw new Error('not used'); }, async restore() { throw new Error('not used'); },
              async verify() { throw new Error('not used'); }, async cleanup() { return { removed: true }; },
            }),
            async close() { targetClosed += 1; },
          };
        },
      });
      return createProductionBackupRestoreReconciliationResources({
        context, controlPlanePoolProvider: sessionPoolProviderForScope({ agencyId, deploymentId: signedScope.deploymentId }, { close: async () => { controlPlaneClosed += 1; } }),
        restoreTargetProviderRegistry: targetProviderRegistryForScope(signedScope, restoreTargetProvider),
      });
    },
  });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry,
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
    runtimeLeaseProvider: runtimeLeaseProvider(workerKind), trustedTenantManifestPublicKeys,
  }), /invalid or unavailable/);
  assert.equal(targetClosed, 1);
  assert.equal(controlPlaneClosed, 1);
});

test('restore provider registry has no global fallback when the active agency has no static factory', async () => {
  const workerKind = 'backup-restore-session-reconciliation';
  const { env } = configFor(workerKind);
  let fallbackFactoryCalls = 0;
  let controlPlaneClosed = 0;
  const registry = createProductionMaintenanceWorkerRegistry({
    workerKind,
    openTenantResources: async (context) => {
      const scope = { agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId, databaseResourceId: 'db:agency-a' };
      const otherAgency = '22222222-2222-4222-8222-222222222222';
      const targetProviderRegistry = createBackupRestoreTargetProviderRegistry({
        [otherAgency]: async () => {
          fallbackFactoryCalls += 1;
          return targetProviderForScope({ agencyId: otherAgency, deploymentId: scope.deploymentId, databaseResourceId: 'db:agency-b' });
        },
      });
      const controlPlanePoolProvider = sessionPoolProviderForScope({ agencyId, deploymentId: scope.deploymentId }, {
        close: async () => { controlPlaneClosed += 1; },
      });
      return createProductionBackupRestoreReconciliationResources({
        context,
        controlPlanePoolProvider,
        restoreTargetProviderRegistry: targetProviderRegistry,
      });
    },
  });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry,
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
    runtimeLeaseProvider: runtimeLeaseProvider(workerKind), trustedTenantManifestPublicKeys,
  }), /invalid or unavailable/);
  assert.equal(fallbackFactoryCalls, 0, 'another tenant factory is never used as a default');
  assert.equal(controlPlaneClosed, 1, 'already opened control-plane pool closes after provider selection fails');
});

test('production restore target provider registry has no tenant registrations', () => {
  assert.equal(countBackupRestoreTargetProviderRegistrations(productionBackupRestoreTargetProviderRegistry), 0);
});

test('static target registry rejects duplicate normalized agency selectors', () => {
  const agencyLower = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
  const agencyUpper = agencyLower.toUpperCase();
  assert.throws(() => createBackupRestoreTargetProviderRegistry({
    [agencyLower]: () => {}, [agencyUpper]: () => {},
  }), /registry is invalid/);
});

test('tenant registry rejects a local-keyring adapter without control-plane authority and observer', async () => {
  const workerKind = 'backup-restore-session-reconciliation';
  const { env } = configFor(workerKind);
  let targetOpens = 0;
  let controlPlaneClosed = 0;
  const registry = createProductionMaintenanceWorkerRegistry({
    workerKind,
    openTenantResources: async (context) => {
      const scope = { agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId, databaseResourceId: 'db:agency-a' };
      const localKeyringProvider = createTestTargetProvider({
        async openDedicatedTarget() { targetOpens += 1; throw new Error('must not open'); },
      });
      return createProductionBackupRestoreReconciliationResources({
        context,
        controlPlanePoolProvider: sessionPoolProviderForScope({ agencyId, deploymentId: scope.deploymentId }, {
          close: async () => { controlPlaneClosed += 1; },
        }),
        restoreTargetProviderRegistry: targetProviderRegistryForScope(scope, localKeyringProvider),
      });
    },
  });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry,
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
    runtimeLeaseProvider: runtimeLeaseProvider(workerKind), trustedTenantManifestPublicKeys,
  }), /invalid or unavailable/);
  assert.equal(targetOpens, 0);
  assert.equal(controlPlaneClosed, 1);
});

test('restore composition can retry a failed target close while keeping control-plane close idempotent', async () => {
  const workerKind = 'backup-restore-session-reconciliation';
  const { env } = configFor(workerKind);
  const controller = new AbortController();
  let resources;
  let targetCloseAttempts = 0;
  let poolCloseAttempts = 0;
  const registry = createProductionMaintenanceWorkerRegistry({
    workerKind, operations: operationsFor(workerKind, controller),
    openTenantResources: async (context) => {
      const scope = { agencyId, deploymentId: context.tenantDeployment.manifest.deploymentId, databaseResourceId: 'db:agency-a' };
      const restoreTargetProvider = createTestControlPlaneTargetProvider({
        agencyId,
        async openDedicatedTarget() {
          return {
            databaseResourceId: scope.databaseResourceId,
            ...signedTargetLease(scope),
            target: createAgencyScopedBackupRestoreTarget({
              ...scope,
              async prepare() { throw new Error('not used'); }, async restore() { throw new Error('not used'); },
              async verify() { throw new Error('not used'); }, async cleanup() { return { removed: true }; },
            }),
            async close() { targetCloseAttempts += 1; if (targetCloseAttempts === 1) throw new Error('private close failure'); },
          };
        },
      });
      resources = await createProductionBackupRestoreReconciliationResources({
        context,
        controlPlanePoolProvider: sessionPoolProviderForScope({ agencyId, deploymentId: scope.deploymentId }, {
          close: async () => { poolCloseAttempts += 1; },
        }),
        restoreTargetProviderRegistry: targetProviderRegistryForScope(scope, restoreTargetProvider),
      });
      return resources;
    },
  });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, signal: controller.signal,
    onResult: () => controller.abort(),
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
    runtimeLeaseProvider: runtimeLeaseProvider(workerKind), trustedTenantManifestPublicKeys,
  }), /invalid or unavailable/);
  assert.ok(resources);
  await resources.close();
  await resources.close();
  assert.equal(targetCloseAttempts, 2, 'target close retries after the first provider failure');
  assert.equal(poolCloseAttempts, 1, 'already closed control-plane pool remains idempotent');
});

test('worker ID mismatch is rejected before opening tenant resources', async () => {
  const workerKind = 'policy-job-retention';
  const { env } = configFor(workerKind);
  env.OCS_WORKER_RUNTIME_ID = randomUUID();
  let opened = 0;
  const registry = createProductionMaintenanceWorkerRegistry({
    workerKind, settings: { retentionMs: 24 * 60 * 60 * 1000 }, operations: operationsFor(workerKind, new AbortController()),
    openTenantResources: async () => { opened += 1; throw new Error('must not open'); },
  });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry,
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { return envelope; } },
    runtimeLeaseProvider: runtimeLeaseProvider(workerKind),
    trustedTenantManifestPublicKeys,
  }), /invalid or unavailable/);
  assert.equal(opened, 0);
});

test('invalid retention settings fail before a tenant database is opened', async () => {
  const workerKind = 'oidc-login-transaction-retention';
  let opened = 0;
  assert.throws(() => createProductionMaintenanceWorkerRegistry({
    workerKind, operations: operationsFor(workerKind, new AbortController()),
    openTenantResources: async () => { opened += 1; },
  }), /invalid or unavailable/);
  assert.equal(opened, 0);
});
