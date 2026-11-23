import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createProductionWorkerComposition, createProductionWorkerRegistry, runRegisteredProductionWorker } from '../production-worker-runtime.js';

const workerKind = 'document-scanner';
const agencyId = '11111111-1111-4111-8111-111111111111';
const workerRuntimeId = '51111111-1111-4111-8111-111111111111';
const deploymentId = '41111111-1111-4111-8111-111111111111';
const publicOrigin = 'https://tenant.example.invalid';
const releaseId = 'synthetic-timeout-test';
const compositionId = 'ocs-scanner-process-drain-timeout-v1';
const fields = {
  documentScanner: workerRuntimeId,
  policyExtraction: '61111111-1111-4111-8111-111111111111',
  claimExport: '71111111-1111-4111-8111-111111111111',
  portalDelivery: '81111111-1111-4111-8111-111111111111',
  automationSchedule: '91111111-1111-4111-8111-111111111111',
  backup: 'a1111111-1111-4111-8111-111111111111',
  idempotencyRetention: 'b1111111-1111-4111-8111-111111111111',
  rateLimitRetention: 'c1111111-1111-4111-8111-111111111111',
  policyJobRetention: 'd1111111-1111-4111-8111-111111111111',
  oidcLoginTransactionRetention: 'e1111111-1111-4111-8111-111111111111',
  claimExportRetention: 'f2111111-1111-4111-8111-111111111111',
  contactChallengeExpiry: 'f3111111-1111-4111-8111-111111111111',
  backupRestoreSessionReconciliation: 'a7111111-1111-4111-8111-111111111111',
};
const manifest = {
  schemaVersion: 3, deploymentId, agencyId, generation: 1, status: 'active',
  runtimeId: '31111111-1111-4111-8111-111111111111', publicOrigin, releaseId,
  resourceBindings: {
    database: 'db:synthetic-worker', objectStorage: 'objects:synthetic-worker',
    encryptionKeys: 'keys:synthetic-worker', workerQueue: 'queue:synthetic-worker',
    backups: 'backup:synthetic-worker',
  },
  workerRuntimeIds: fields,
  workerLeasePolicies: Object.fromEntries(Object.keys(fields).map((field) => [field, { ttlMs: 300, heartbeatMs: 100 }])),
};
const payload = Buffer.from(JSON.stringify(manifest));
const keys = generateKeyPairSync('ed25519');
const env = {
  OCS_RUNTIME: 'production', OCS_AGENCY_ID: agencyId, OCS_WORKER_RUNTIME_ID: workerRuntimeId,
  OCS_RELEASE_ID: releaseId, OCS_TENANT_PUBLIC_ORIGIN: publicOrigin,
  OCS_SCANNER_WORKER_ENABLED: '1', OCS_SCANNER_WORKER_COMPOSITION_ID: compositionId,
  OCS_DOCUMENT_SCANNER_RUNTIME_LEASE_TTL_MS: '300',
  OCS_DOCUMENT_SCANNER_RUNTIME_LEASE_HEARTBEAT_MS: '100',
};
let renewals = 0;
const registry = createProductionWorkerRegistry({ workerKind, factories: {
  [compositionId]: async () => createProductionWorkerComposition({
    workerKind,
    run: () => new Promise(() => {}),
    close: async () => { process.stdout.write('COMPOSITION_CLOSED\n'); },
  }),
} });

await runRegisteredProductionWorker({
  workerKind, env, registry, shutdownTimeoutMs: 20,
  tenantDeploymentProvider: {
    kind: 'tenant-deployment-manifest-provider',
    async readDeployment() { return { payload, signature: sign(null, payload, keys.privateKey), keyId: 'synthetic-test-key' }; },
  },
  runtimeLeaseProvider: {
    kind: 'ocs-runtime-lease-provider',
    async acquire(identity) { return { ...identity, leaseId: randomUUID(), generation: 1, leaseDurationMs: 300 }; },
    async renew(lease) {
      renewals += 1;
      if (renewals === 1) return { ...lease, generation: 2 };
      throw new Error('synthetic lease revocation');
    },
    async release() { process.stdout.write('LEASE_RELEASED\n'); return { released: true }; },
  },
  trustedTenantManifestPublicKeys: new Map([['synthetic-test-key', keys.publicKey]]),
});
