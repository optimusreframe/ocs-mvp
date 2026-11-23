import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { generateKeyPairSync, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  assertDocumentScannerWorkerRegistered,
  createDocumentScannerWorkerRegistry,
  createDocumentScannerWorkerComposition,
  parseDocumentScannerWorkerRuntimeConfig,
  resolveDocumentScannerWorkerComposition,
} from './scanner-worker-runtime-config.js';
import { productionDocumentScannerWorkerRegistry } from './scanner-worker-production-registry.js';
import { formatScannerWorkerStatus, installDocumentScannerWorkerShutdownHandlers, runProductionDocumentScannerWorker } from './scanner-worker-production.js';
import { assertVerifiedTenantWorkerMatches, verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';

const valid = (compositionId = 'ocs-scanner-synthetic-v1') => ({
  OCS_RUNTIME: 'production',
  OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
  OCS_WORKER_RUNTIME_ID: '44444444-4444-4444-8444-444444444444',
  OCS_RELEASE_ID: 'ocs-scanner-test.1',
  OCS_TENANT_PUBLIC_ORIGIN: 'https://agency.example.invalid',
  OCS_SCANNER_WORKER_ENABLED: '1',
  OCS_SCANNER_WORKER_COMPOSITION_ID: compositionId,
  OCS_DOCUMENT_SCANNER_RUNTIME_LEASE_TTL_MS: '900',
  OCS_DOCUMENT_SCANNER_RUNTIME_LEASE_HEARTBEAT_MS: '200',
  OCS_DATABASE_URL: 'postgres://must-not-be-read.invalid/private',
  CLAMAV_DATABASE_PATH: '/must-not-be-read/private',
});

const scannerDeployment = {
  schemaVersion: 3, deploymentId: '22222222-2222-4222-8222-222222222222', agencyId: '11111111-1111-4111-8111-111111111111',
  generation: 1, status: 'active', runtimeId: '33333333-3333-4333-8333-333333333333',
  publicOrigin: 'https://agency.example.invalid', releaseId: 'ocs-scanner-test.1',
  resourceBindings: { database: 'db:scanner-test', objectStorage: 'objects:scanner-test', encryptionKeys: 'keys:scanner-test', workerQueue: 'queue:scanner-test', backups: 'backups:scanner-test' },
  workerRuntimeIds: {
    documentScanner: '44444444-4444-4444-8444-444444444444', policyExtraction: '55555555-5555-4555-8555-555555555555',
    claimExport: '66666666-6666-4666-8666-666666666666', portalDelivery: '77777777-7777-4777-8777-777777777777',
    automationSchedule: '88888888-8888-4888-8888-888888888888', backup: '99999999-9999-4999-8999-999999999999',
    idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    backupRestoreSessionReconciliation: '12121212-1212-4121-8121-121212121212',
  },
  workerLeasePolicies: Object.fromEntries([
    'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
    'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
    'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
  ].map((worker) => [worker, { ttlMs: 900, heartbeatMs: 200 }])),
};
const { privateKey: deploymentPrivateKey, publicKey: deploymentPublicKey } = generateKeyPairSync('ed25519');
const deploymentPayload = Buffer.from(JSON.stringify(scannerDeployment));
const tenantDeploymentProvider = {
  kind: 'tenant-deployment-manifest-provider',
  async readDeployment() { return { payload: deploymentPayload, signature: sign(null, deploymentPayload, deploymentPrivateKey), keyId: 'scanner-test-key' }; },
};
const runtimeLeaseProvider = {
  kind: 'ocs-runtime-lease-provider',
  async acquire({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseDurationMs }) {
    return { leaseId: '13131313-1313-4131-8131-131313131313', agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, generation: 1, leaseDurationMs };
  },
  async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
  async release() { return { released: true }; },
};
const trustedTenantManifestPublicKeys = new Map([['scanner-test-key', deploymentPublicKey]]);

test('scanner worker config accepts only the explicit production selector and omits ambient values', () => {
  const config = parseDocumentScannerWorkerRuntimeConfig(valid());
  assert.deepEqual(config, {
    runtime: 'production', workerKind: 'document-scanner', compositionId: 'ocs-scanner-synthetic-v1',
    agencyId: scannerDeployment.agencyId, workerRuntimeId: scannerDeployment.workerRuntimeIds.documentScanner,
    releaseId: scannerDeployment.releaseId, publicOrigin: scannerDeployment.publicOrigin,
  });
  assert.deepEqual(Object.keys(config).sort(), ['agencyId', 'compositionId', 'publicOrigin', 'releaseId', 'runtime', 'workerKind', 'workerRuntimeId']);
});

test('scanner worker config rejects local, disabled, missing, and path-like selectors', () => {
  for (const env of [
    { ...valid(), OCS_RUNTIME: 'local-development' },
    { ...valid(), OCS_SCANNER_WORKER_ENABLED: '0' },
    { OCS_RUNTIME: 'production', OCS_SCANNER_WORKER_ENABLED: '1' },
    { ...valid(), OCS_SCANNER_WORKER_COMPOSITION_ID: '../factory.js' },
  ]) assert.throws(() => parseDocumentScannerWorkerRuntimeConfig(env), /configuration or composition is invalid/);
});

test('scanner worker registry accepts static factories but remains empty for production', () => {
  let invoked = false;
  const registry = createDocumentScannerWorkerRegistry({ 'ocs-scanner-synthetic-v1': async () => {
    invoked = true;
    return createDocumentScannerWorkerComposition({ run: async () => ({ status: 'idle' }), close: async () => {} });
  } });
  const config = parseDocumentScannerWorkerRuntimeConfig(valid());
  assert.equal(assertDocumentScannerWorkerRegistered({ config, registry }), config);
  assert.equal(invoked, false);
  assert.throws(() => assertDocumentScannerWorkerRegistered({ config, registry: productionDocumentScannerWorkerRegistry }), /configuration or composition is invalid/);
  assert.throws(() => createDocumentScannerWorkerRegistry({ '../dynamic.js': () => {} }), /configuration or composition is invalid/);
});

test('scanner worker status formatter omits tenant volume and allowlists status', () => {
  const hostile = formatScannerWorkerStatus({
    status: 'clean\nprivate tenant document.pdf',
    processed: 12,
    tenantId: 'private-tenant',
    documentId: 'private-document',
    error: 'provider credential',
  });
  assert.equal(hostile, 'document scanner worker: unknown');
  assert.doesNotMatch(hostile, /private|credential|document\.pdf/);
  assert.equal(formatScannerWorkerStatus({ status: 'clean', processed: '12; secret=token' }), 'document scanner worker: clean');
  assert.equal(formatScannerWorkerStatus({ status: 'rejected', processed: -1 }), 'document scanner worker: rejected');
});

test('scanner worker composition resolves its loop and closes resources if preparation is incomplete', async () => {
  const context = [];
  const registry = createDocumentScannerWorkerRegistry({ 'ocs-scanner-synthetic-v1': async (request) => {
    context.push(request);
    return createDocumentScannerWorkerComposition({ run: async ({ onResult }) => {
      onResult({ status: 'clean', documentId: 'private-data' });
      return { status: 'stopped', processed: 1, tenant: 'private-data' };
    }, close: async () => {} });
  } });
  const config = parseDocumentScannerWorkerRuntimeConfig(valid());
  const envelope = await tenantDeploymentProvider.readDeployment();
  const verifiedManifest = verifyTenantDeploymentManifestEnvelope({ ...envelope, trustedPublicKeys: trustedTenantManifestPublicKeys });
  const verifiedWorker = assertVerifiedTenantWorkerMatches({
    verified: verifiedManifest, agencyId: config.agencyId, publicOrigin: config.publicOrigin,
    workerKind: config.workerKind, workerRuntimeId: config.workerRuntimeId, releaseId: config.releaseId,
  });
  assert.equal(verifiedWorker.manifest.workerLeasePolicies.documentScanner.ttlMs, 900);
  const composition = await resolveDocumentScannerWorkerComposition({ config, registry, env: valid(), tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys });
  assert.equal(context.length, 1);
  assert.deepEqual({ runtime: context[0].runtime, workerKind: context[0].workerKind, compositionId: context[0].compositionId,
    agencyId: context[0].agencyId, workerRuntimeId: context[0].workerRuntimeId, releaseId: context[0].releaseId,
    manifestAgencyId: context[0].tenantDeployment.manifest.agencyId }, {
    runtime: 'production', workerKind: 'document-scanner', compositionId: 'ocs-scanner-synthetic-v1',
    agencyId: scannerDeployment.agencyId, workerRuntimeId: scannerDeployment.workerRuntimeIds.documentScanner,
    releaseId: scannerDeployment.releaseId, manifestAgencyId: scannerDeployment.agencyId,
  });
  assert.deepEqual(await composition.run({ onResult: () => {} }), { status: 'stopped', processed: 1, tenant: 'private-data' });
  await composition.close();

  const output = [];
  const runnableRegistry = createDocumentScannerWorkerRegistry({ 'ocs-scanner-synthetic-v1': async () => createDocumentScannerWorkerComposition({
    run: async ({ onResult }) => { onResult({ status: 'clean', fileName: 'private.pdf', processed: 1 }); return { status: 'stopped', processed: 1, claimId: 'secret' }; },
    close: async () => {},
  }) });
  const result = await runProductionDocumentScannerWorker({ env: valid(), registry: runnableRegistry, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys, onResult: (value) => output.push(value) });
  assert.deepEqual(output, [{ status: 'clean', fileName: 'private.pdf', processed: 1 }], 'an explicitly injected observer keeps its full callback event');
  assert.equal(formatScannerWorkerStatus(output[0]), 'document scanner worker: clean');
  assert.equal(formatScannerWorkerStatus(result), 'document scanner worker: stopped');

  let closed = false;
  const incompleteRegistry = createDocumentScannerWorkerRegistry({ 'ocs-scanner-synthetic-v1': async () => ({
    close: async () => { closed = true; },
  }) });
  await assert.rejects(resolveDocumentScannerWorkerComposition({ config, registry: incompleteRegistry, env: valid(), tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys }), /configuration or composition is invalid/);
  assert.equal(closed, true);

  let closedAfterFailure = false;
  const failingRegistry = createDocumentScannerWorkerRegistry({ 'ocs-scanner-synthetic-v1': async () => createDocumentScannerWorkerComposition({
    run: async () => { throw new Error('secret provider detail'); },
    close: async () => { closedAfterFailure = true; },
  }) });
  await assert.rejects(runProductionDocumentScannerWorker({ env: valid(), registry: failingRegistry, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys }), /secret provider detail/);
  assert.equal(closedAfterFailure, true);
});

test('scanner worker production preflight refuses the empty registry without printing environment values', () => {
  const result = spawnSync(process.execPath, [new URL('./scanner-worker-config-preflight.js', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { ...process.env, ...valid(), OCS_DATABASE_URL: 'postgres://private-secret@db.invalid/ocs' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /preflight failed/);
  assert.match(result.stderr, /no factory or infrastructure was opened/);
  assert.match(result.stderr, /OCS_SCANNER_WORKER_ENABLED/);
  assert.match(result.stderr, /OCS_SCANNER_WORKER_COMPOSITION_ID/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-secret|db\.invalid|must-not-be-read/);
});

test('production scanner entrypoint refuses the empty registry without announcing startup or leaking configuration', () => {
  const result = spawnSync(process.execPath, [new URL('./scanner-worker-production.js', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { ...process.env, ...valid(), OCS_DATABASE_URL: 'postgres://private-secret@db.invalid/ocs' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /did not start/);
  assert.doesNotMatch(result.stdout + result.stderr, /started|private-secret|db\.invalid|must-not-be-read/);
});

test('scanner worker shutdown handlers abort on either termination signal and remove cleanly', () => {
  const processObject = new EventEmitter();
  const shutdown = installDocumentScannerWorkerShutdownHandlers({ processObject });
  assert.equal(shutdown.controller.signal.aborted, false);
  processObject.emit('SIGTERM');
  assert.equal(shutdown.controller.signal.aborted, true);
  shutdown.remove();
  assert.equal(processObject.listenerCount('SIGINT'), 0);
  assert.equal(processObject.listenerCount('SIGTERM'), 0);
});
