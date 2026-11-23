import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import {
  assertRuntimeMatchesTenantDeployment,
  assertTenantDeploymentInventory,
  applyTenantDeploymentTransition,
  assertVerifiedTenantDeploymentMatches,
  assertVerifiedTenantWorkerMatches,
  assertTenantObjectStorageBinding,
  deriveTenantObjectStorageBinding,
  getTenantApiRuntimeLeasePolicy,
  getTenantScannerSignatureProvenance,
  getTenantWorkerLeasePolicy,
  parseTenantDeploymentManifest,
  TENANT_DEPLOYMENT_MANIFEST_SCHEMA_VERSION,
  verifyTenantDeploymentManifestEnvelope,
} from './tenant-deployment-manifest.js';

const agencyA = '11111111-1111-4111-8111-111111111111';
const agencyB = '22222222-2222-4222-8222-222222222222';
const makeManifest = ({ agencyId = agencyA, status = 'active', generation = 1, publicOrigin = 'https://a.example.invalid', resourceBindings, deploymentId = randomUUID(), runtimeId = randomUUID() } = {}) => ({
  schemaVersion: 3,
  deploymentId,
  agencyId,
  generation,
  status,
  runtimeId,
  publicOrigin,
  releaseId: 'ocs-2026.11.04+test',
  resourceBindings: resourceBindings ?? {
    database: `db:${randomUUID()}`,
    objectStorage: `objects:${randomUUID()}`,
    encryptionKeys: `keys:${randomUUID()}`,
    workerQueue: `queue:${randomUUID()}`,
    backups: `backup:${randomUUID()}`,
  },
  workerRuntimeIds: {
    documentScanner: randomUUID(),
    policyExtraction: randomUUID(),
    claimExport: randomUUID(),
    portalDelivery: randomUUID(),
    automationSchedule: randomUUID(),
    backup: randomUUID(),
    idempotencyRetention: randomUUID(), rateLimitRetention: randomUUID(), policyJobRetention: randomUUID(),
    oidcLoginTransactionRetention: randomUUID(), claimExportRetention: randomUUID(), contactChallengeExpiry: randomUUID(),
    backupRestoreSessionReconciliation: randomUUID(),
  },
  workerLeasePolicies: Object.fromEntries(['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation'].map((field) => [field, { ttlMs: 900, heartbeatMs: 200 }])),
});

test('tenant deployment manifest accepts the exact non-secret agency deployment contract', () => {
  const raw = makeManifest();
  const parsed = parseTenantDeploymentManifest(raw);
  assert.equal(parsed.agencyId, agencyA);
  assert.equal(parsed.publicOrigin, 'https://a.example.invalid');
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.resourceBindings), true);
  assert.equal(Object.isFrozen(parsed.workerLeasePolicies), true);
  assert.throws(() => { parsed.status = 'suspended'; }, TypeError);
});

test('legacy signed manifests remain readable but cannot authorize worker leases without schema v2 policy', () => {
  const legacy = makeManifest();
  legacy.schemaVersion = 1;
  delete legacy.workerLeasePolicies;
  delete legacy.workerRuntimeIds.backupRestoreSessionReconciliation;
  const pair = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(legacy));
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload, signature: sign(null, payload, pair.privateKey), keyId: 'legacy', trustedPublicKeys: new Map([['legacy', pair.publicKey]]),
  });
  assert.equal(verified.manifest.schemaVersion, 1);
  const bound = assertVerifiedTenantWorkerMatches({
    verified, agencyId: legacy.agencyId, publicOrigin: legacy.publicOrigin,
    workerKind: 'document-scanner', workerRuntimeId: legacy.workerRuntimeIds.documentScanner, releaseId: legacy.releaseId,
  });
  assert.throws(() => getTenantWorkerLeasePolicy({ manifest: bound, workerKind: 'document-scanner' }), /manifest is invalid/);
});

test('tenant object-storage binding derives only from a runtime-bound active signed manifest',()=>{
  const manifest=makeManifest();const pair=generateKeyPairSync('ed25519');const payload=Buffer.from(JSON.stringify(manifest));
  const verified=verifyTenantDeploymentManifestEnvelope({payload,signature:sign(null,payload,pair.privateKey),keyId:'storage-binding',trustedPublicKeys:new Map([['storage-binding',pair.publicKey]])});
  assert.throws(()=>deriveTenantObjectStorageBinding({verified,agencyId:manifest.agencyId}),/Tenant deployment manifest is invalid/,
    'a valid signature alone is insufficient until the manifest matches the running tenant deployment');
  const runtimeBound=assertVerifiedTenantDeploymentMatches({verified,agencyId:manifest.agencyId,publicOrigin:manifest.publicOrigin,runtimeId:manifest.runtimeId,deploymentGeneration:manifest.generation,releaseId:manifest.releaseId});
  const binding=deriveTenantObjectStorageBinding({verified:runtimeBound,agencyId:manifest.agencyId});
  assert.deepEqual(binding,{agencyId:manifest.agencyId,deploymentId:manifest.deploymentId,generation:manifest.generation,resourceId:manifest.resourceBindings.objectStorage});
  assert.equal(assertTenantObjectStorageBinding(binding,{agencyId:manifest.agencyId}),binding);
  assert.throws(()=>assertTenantObjectStorageBinding(binding,{agencyId:agencyB}),/Tenant deployment manifest is invalid/);
  assert.throws(()=>assertTenantObjectStorageBinding(Object.freeze({...binding}),{agencyId:manifest.agencyId}),/Tenant deployment manifest is invalid/,
    'a copied token cannot replace the in-process binding');
  assert.throws(()=>assertVerifiedTenantDeploymentMatches({verified,agencyId:manifest.agencyId,publicOrigin:manifest.publicOrigin,runtimeId:manifest.runtimeId,deploymentGeneration:manifest.generation+1,releaseId:manifest.releaseId}),/Tenant deployment manifest is invalid/);
});

test('signed schema v2 manifests retain their original worker set while v3 adds the restore reconciler', () => {
  const v2 = makeManifest();
  v2.schemaVersion = 2;
  delete v2.workerRuntimeIds.backupRestoreSessionReconciliation;
  delete v2.workerLeasePolicies.backupRestoreSessionReconciliation;
  const pair = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(v2));
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload, signature: sign(null, payload, pair.privateKey), keyId: 'v2', trustedPublicKeys: new Map([['v2', pair.publicKey]]),
  });
  assert.equal(verified.manifest.schemaVersion, 2);
  assert.equal(verified.manifest.workerRuntimeIds.backupRestoreSessionReconciliation, undefined);
  assert.throws(() => assertVerifiedTenantWorkerMatches({
    verified, agencyId: v2.agencyId, publicOrigin: v2.publicOrigin,
    workerKind: 'backup-restore-session-reconciliation', workerRuntimeId: randomUUID(), releaseId: v2.releaseId,
  }));
});

test('signed schema v4 adds a bounded API process lease policy without changing worker lease bindings', () => {
  const v4 = makeManifest();
  v4.schemaVersion = 4;
  v4.apiRuntimeLeasePolicy = { ttlMs: 30000, heartbeatMs: 5000 };
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(v4));
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload, signature: sign(null, payload, privateKey), keyId: 'v4', trustedPublicKeys: new Map([['v4', publicKey]]),
  });
  const bound = assertVerifiedTenantDeploymentMatches({
    verified, agencyId: v4.agencyId, publicOrigin: v4.publicOrigin,
    runtimeId: v4.runtimeId, deploymentGeneration: v4.generation, releaseId: v4.releaseId,
  });
  assert.deepEqual(getTenantApiRuntimeLeasePolicy({ manifest: bound }), { ttlMs: 30000, heartbeatMs: 5000 });
  assert.throws(() => getTenantApiRuntimeLeasePolicy({ manifest: parseTenantDeploymentManifest(v4) }), /Tenant deployment manifest is invalid/);
  for (const policy of [
    { ttlMs: 299, heartbeatMs: 100 },
    { ttlMs: 30000, heartbeatMs: 10001 },
    { ttlMs: 30000, heartbeatMs: 5000, unexpected: true },
  ]) assert.throws(() => parseTenantDeploymentManifest({ ...v4, apiRuntimeLeasePolicy: policy }), /Tenant deployment manifest is invalid/);
  assert.throws(() => parseTenantDeploymentManifest({ ...v4, apiRuntimeLeasePolicy: undefined }), /Tenant deployment manifest is invalid/);
});

test('signed schema v5 binds up to two Ed25519 scanner updater pins to the active agency deployment generation', () => {
  const updaterKey = generateKeyPairSync('ed25519');
  const nextUpdaterKey = generateKeyPairSync('ed25519');
  const raw = {
    ...makeManifest(),
    schemaVersion: 5,
    apiRuntimeLeasePolicy: { ttlMs: 30000, heartbeatMs: 5000 },
    scannerSignatureProvenance: {
      publicKeys: [
        { keyId: 'clamav-updater-v1', publicKeyPem: updaterKey.publicKey.export({ type: 'spki', format: 'pem' }) },
        { keyId: 'clamav-updater-v2', publicKeyPem: nextUpdaterKey.publicKey.export({ type: 'spki', format: 'pem' }) },
      ],
    },
  };
  const { privateKey: manifestPrivateKey, publicKey: manifestPublicKey } = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(raw));
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload, signature: sign(null, payload, manifestPrivateKey), keyId: 'manifest-v5',
    trustedPublicKeys: new Map([['manifest-v5', manifestPublicKey]]),
  });
  assert.throws(() => getTenantScannerSignatureProvenance({ verified }), /Tenant deployment manifest is invalid/,
    'manifest authentication alone is insufficient until bound to the scanner worker slot');
  const bound = assertVerifiedTenantWorkerMatches({
    verified, agencyId: raw.agencyId, publicOrigin: raw.publicOrigin, workerKind: 'document-scanner',
    workerRuntimeId: raw.workerRuntimeIds.documentScanner, releaseId: raw.releaseId,
  });
  const trust = getTenantScannerSignatureProvenance({ verified: bound });
  assert.deepEqual(trust.publicKeys.map(({ keyId }) => keyId), ['clamav-updater-v1', 'clamav-updater-v2']);
  assert.equal(trust.audience, `ocs-docscan-v1:${raw.agencyId}:${raw.deploymentId}:${raw.generation}:${raw.workerRuntimeIds.documentScanner}`);
  assert.equal(trust.manifestPayloadSha256, verified.payloadSha256);
  assert.equal(Object.isFrozen(trust.publicKeys), true);
  assert.equal(Object.isFrozen(trust.publicKeys[0]), true);
  const rotatedRaw = {
    ...raw,
    generation: raw.generation + 1,
    scannerSignatureProvenance: { publicKeys: [raw.scannerSignatureProvenance.publicKeys[1]] },
  };
  const rotatedPayload = Buffer.from(JSON.stringify(rotatedRaw));
  const rotatedVerified = verifyTenantDeploymentManifestEnvelope({
    payload: rotatedPayload, signature: sign(null, rotatedPayload, manifestPrivateKey), keyId: 'manifest-v5',
    trustedPublicKeys: new Map([['manifest-v5', manifestPublicKey]]),
  });
  const rotatedWorker = assertVerifiedTenantWorkerMatches({
    verified: rotatedVerified, agencyId: rotatedRaw.agencyId, publicOrigin: rotatedRaw.publicOrigin,
    workerKind: 'document-scanner', workerRuntimeId: rotatedRaw.workerRuntimeIds.documentScanner, releaseId: rotatedRaw.releaseId,
  });
  const rotatedTrust = getTenantScannerSignatureProvenance({ verified: rotatedWorker });
  assert.deepEqual(rotatedTrust.publicKeys.map(({ keyId }) => keyId), ['clamav-updater-v2']);
  assert.notEqual(rotatedTrust.audience, trust.audience, 'deployment generation changes revoke old CLD attestations');
  assert.throws(() => getTenantScannerSignatureProvenance({ verified: assertVerifiedTenantWorkerMatches({
    verified, agencyId: raw.agencyId, publicOrigin: raw.publicOrigin, workerKind: 'policy-extraction',
    workerRuntimeId: raw.workerRuntimeIds.policyExtraction, releaseId: raw.releaseId,
  }) }), /Tenant deployment manifest is invalid/, 'another worker kind cannot consume scanner pins');

  for (const publicKeys of [
    [],
    [raw.scannerSignatureProvenance.publicKeys[0], raw.scannerSignatureProvenance.publicKeys[0]],
    [...raw.scannerSignatureProvenance.publicKeys, { keyId: 'clamav-updater-v3', publicKeyPem: updaterKey.publicKey.export({ type: 'spki', format: 'pem' }) }],
    [{ keyId: 'clamav-rsa', publicKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }) }],
    [{ keyId: 'clamav-bad', publicKeyPem: 'not a public key' }],
  ]) assert.throws(() => parseTenantDeploymentManifest({ ...raw, scannerSignatureProvenance: { publicKeys } }), /Tenant deployment manifest is invalid/);
});

test('signed schema v6 adds provider-sync lease identity without changing older manifest contracts', () => {
  const base = makeManifest();
  const updater = generateKeyPairSync('ed25519');
  const raw = {
    ...base,
    schemaVersion: 6,
    workerRuntimeIds: { ...base.workerRuntimeIds, providerSync: randomUUID() },
    workerLeasePolicies: { ...base.workerLeasePolicies, providerSync: { ttlMs: 900, heartbeatMs: 200 } },
    apiRuntimeLeasePolicy: { ttlMs: 30_000, heartbeatMs: 5_000 },
    scannerSignatureProvenance: { publicKeys: [{ keyId: 'v6-updater', publicKeyPem: updater.publicKey.export({ type: 'spki', format: 'pem' }) }] },
  };
  const pair = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(raw));
  const verified = verifyTenantDeploymentManifestEnvelope({ payload, signature: sign(null, payload, pair.privateKey), keyId: 'v6', trustedPublicKeys: new Map([['v6', pair.publicKey]]) });
  const bound = assertVerifiedTenantWorkerMatches({
    verified, agencyId: raw.agencyId, publicOrigin: raw.publicOrigin,
    workerKind: 'provider-sync', workerRuntimeId: raw.workerRuntimeIds.providerSync, releaseId: raw.releaseId,
  });
  assert.equal(bound.manifest.schemaVersion, 6);
  assert.deepEqual(getTenantWorkerLeasePolicy({ manifest: bound, workerKind: 'provider-sync' }), { ttlMs: 900, heartbeatMs: 200 });
  assert.throws(() => assertVerifiedTenantWorkerMatches({
    verified, agencyId: raw.agencyId, publicOrigin: raw.publicOrigin,
    workerKind: 'provider-sync', workerRuntimeId: raw.workerRuntimeIds.documentScanner, releaseId: raw.releaseId,
  }));
  const v5 = { ...raw, schemaVersion: 5 };
  delete v5.workerRuntimeIds.providerSync;
  delete v5.workerLeasePolicies.providerSync;
  assert.throws(() => parseTenantDeploymentManifest({ ...v5, workerRuntimeIds: { ...v5.workerRuntimeIds, providerSync: randomUUID() } }));
});

test('signed schema v7 adds a dedicated document-blob-retention identity and lease without changing schema v6', () => {
  assert.equal(TENANT_DEPLOYMENT_MANIFEST_SCHEMA_VERSION, 7);
  const base = makeManifest();
  const scannerKeys = generateKeyPairSync('ed25519');
  const raw = {
    ...base,
    schemaVersion: 7,
    workerRuntimeIds: {
      ...base.workerRuntimeIds,
      providerSync: randomUUID(),
      documentBlobRetention: randomUUID(),
    },
    workerLeasePolicies: {
      ...base.workerLeasePolicies,
      providerSync: { ttlMs: 900, heartbeatMs: 200 },
      documentBlobRetention: { ttlMs: 900, heartbeatMs: 200 },
    },
    apiRuntimeLeasePolicy: { ttlMs: 30_000, heartbeatMs: 5_000 },
    scannerSignatureProvenance: { publicKeys: [{ keyId: 'v7-scanner', publicKeyPem: scannerKeys.publicKey.export({ type: 'spki', format: 'pem' }) }] },
  };
  const pair = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(raw));
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload, signature: sign(null, payload, pair.privateKey), keyId: 'v7', trustedPublicKeys: new Map([['v7', pair.publicKey]]),
  });
  const bound = assertVerifiedTenantWorkerMatches({
    verified, agencyId: raw.agencyId, publicOrigin: raw.publicOrigin,
    workerKind: 'document-blob-retention', workerRuntimeId: raw.workerRuntimeIds.documentBlobRetention, releaseId: raw.releaseId,
  });
  assert.equal(bound.manifest.schemaVersion, 7);
  assert.deepEqual(getTenantWorkerLeasePolicy({ manifest: bound, workerKind: 'document-blob-retention' }), { ttlMs: 900, heartbeatMs: 200 });
  assert.throws(() => assertVerifiedTenantWorkerMatches({
    verified, agencyId: raw.agencyId, publicOrigin: raw.publicOrigin,
    workerKind: 'document-blob-retention', workerRuntimeId: raw.workerRuntimeIds.documentScanner, releaseId: raw.releaseId,
  }), /manifest is invalid/);

  const v6 = { ...raw, schemaVersion: 6 };
  delete v6.workerRuntimeIds.documentBlobRetention;
  delete v6.workerLeasePolicies.documentBlobRetention;
  assert.throws(() => parseTenantDeploymentManifest({
    ...v6, workerRuntimeIds: { ...v6.workerRuntimeIds, documentBlobRetention: randomUUID() },
  }), /manifest is invalid/);
});

test('schema v7 document blob retention lease policy enforces signed timing bounds without defaults', () => {
  const base = makeManifest();
  const scannerKeys = generateKeyPairSync('ed25519');
  const raw = {
    ...base,
    schemaVersion: 7,
    workerRuntimeIds: { ...base.workerRuntimeIds, providerSync: randomUUID(), documentBlobRetention: randomUUID() },
    workerLeasePolicies: {
      ...base.workerLeasePolicies,
      providerSync: { ttlMs: 900, heartbeatMs: 200 },
      documentBlobRetention: { ttlMs: 300, heartbeatMs: 100 },
    },
    apiRuntimeLeasePolicy: { ttlMs: 30_000, heartbeatMs: 5_000 },
    scannerSignatureProvenance: { publicKeys: [{ keyId: 'v7-policy-scanner', publicKeyPem: scannerKeys.publicKey.export({ type: 'spki', format: 'pem' }) }] },
  };
  assert.deepEqual(parseTenantDeploymentManifest(raw).workerLeasePolicies.documentBlobRetention,
    { ttlMs: 300, heartbeatMs: 100 }, 'minimum legal timing is accepted at the inclusive one-third boundary');
  const upperBoundary = parseTenantDeploymentManifest({
    ...raw,
    workerLeasePolicies: { ...raw.workerLeasePolicies, documentBlobRetention: { ttlMs: 300_000, heartbeatMs: 100_000 } },
  });
  assert.deepEqual(upperBoundary.workerLeasePolicies.documentBlobRetention,
    { ttlMs: 300_000, heartbeatMs: 100_000 }, 'maximum legal TTL and heartbeat are accepted');

  for (const policy of [
    undefined,
    { ttlMs: 299, heartbeatMs: 99 },
    { ttlMs: 300_001, heartbeatMs: 100 },
    { ttlMs: 900, heartbeatMs: 301 },
    { ttlMs: 900, heartbeatMs: 99 },
    { ttlMs: 900 },
    { ttlMs: 900, heartbeatMs: 200, retryMs: 50 },
  ]) {
    const workerLeasePolicies = { ...raw.workerLeasePolicies };
    if (policy === undefined) delete workerLeasePolicies.documentBlobRetention;
    else workerLeasePolicies.documentBlobRetention = policy;
    assert.throws(() => parseTenantDeploymentManifest({ ...raw, workerLeasePolicies }),
      /Tenant deployment manifest is invalid/, `schema v7 must reject retention policy ${JSON.stringify(policy)}`);
  }
});

test('tenant deployment manifest rejects malformed origins, identities, bindings, worker IDs, and extra secret fields', () => {
  const valid = makeManifest();
  const invalids = [
    { ...valid, schemaVersion: 1 },
    { ...valid, agencyId: 'not-a-uuid' },
    { ...valid, publicOrigin: 'http://a.example.invalid' },
    { ...valid, publicOrigin: 'https://a.example.invalid/path' },
    { ...valid, releaseId: ' ' },
    { ...valid, resourceBindings: { ...valid.resourceBindings, backups: valid.resourceBindings.database } },
    { ...valid, resourceBindings: { ...valid.resourceBindings, database: '../secret' } },
    { ...valid, workerRuntimeIds: { ...valid.workerRuntimeIds, backup: valid.workerRuntimeIds.documentScanner } },
    { ...valid, status: 'ready' },
    { ...valid, credentials: { token: 'must never enter a deployment manifest' } },
  ];
  for (const candidate of invalids) assert.throws(() => parseTenantDeploymentManifest(candidate), /Tenant deployment manifest is invalid/);
});

test('active runtime identity must match the manifest agency, public origin, runtime ID, and release', () => {
  const manifest = makeManifest();
  const expected = { manifest, agencyId: manifest.agencyId, publicOrigin: manifest.publicOrigin, runtimeId: manifest.runtimeId, releaseId: manifest.releaseId };
  assert.equal(assertRuntimeMatchesTenantDeployment(expected).deploymentId, manifest.deploymentId);
  for (const mismatch of [
    { ...expected, agencyId: agencyB },
    { ...expected, publicOrigin: 'https://other.example.invalid' },
    { ...expected, runtimeId: randomUUID() },
    { ...expected, releaseId: 'ocs-other' },
    { ...expected, manifest: { ...manifest, status: 'draining' } },
  ]) assert.throws(() => assertRuntimeMatchesTenantDeployment(mismatch), /Tenant deployment manifest is invalid/);
});

test('control-plane inventory detects shared resource declarations and duplicate active or public tenant routes', () => {
  const first = makeManifest();
  const second = makeManifest({ agencyId: agencyB, publicOrigin: 'https://b.example.invalid' });
  assert.deepEqual(assertTenantDeploymentInventory([first, second]), { manifestCount: 2, agencyCount: 2 });
  assert.throws(() => assertTenantDeploymentInventory([first, makeManifest({ agencyId: agencyB, publicOrigin: 'https://b.example.invalid', resourceBindings: first.resourceBindings })]));
  assert.throws(() => assertTenantDeploymentInventory([first, makeManifest({ agencyId: agencyB, publicOrigin: first.publicOrigin })]));
  assert.throws(() => assertTenantDeploymentInventory([first, makeManifest({ agencyId: agencyA, publicOrigin: 'https://a-new.example.invalid' })]));
  assert.equal(assertTenantDeploymentInventory([first, makeManifest({ agencyId: agencyA, publicOrigin: 'https://a-new.example.invalid', status: 'draft', generation: first.generation })]).manifestCount, 2);
  assert.throws(() => assertTenantDeploymentInventory([first, makeManifest({ agencyId: agencyB, publicOrigin: 'https://b.example.invalid', deploymentId: first.deploymentId, status: 'draft' })]));
  assert.throws(() => parseTenantDeploymentManifest({ ...first, workerRuntimeIds: { ...first.workerRuntimeIds, backup: first.deploymentId } }));
});

test('same-agency draining and draft generations may reuse that agency resource bindings', () => {
  const active = makeManifest();
  const draining = makeManifest({ status: 'draining', generation: 2, resourceBindings: active.resourceBindings });
  const draft = makeManifest({ status: 'draft', generation: 3, resourceBindings: active.resourceBindings });
  assert.deepEqual(assertTenantDeploymentInventory([active, draining, draft]), { manifestCount: 3, agencyCount: 1 });
});

test('dedicated manifests reserve unique runtimes for all tenant-scoped maintenance workers', () => {
  const manifest = makeManifest();
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(manifest));
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload, signature: sign(null, payload, privateKey),
    keyId: 'maintenance-test-key', trustedPublicKeys: new Map([['maintenance-test-key', publicKey]]),
  });
  for (const [workerKind, field] of [
    ['idempotency-retention', 'idempotencyRetention'], ['rate-limit-retention', 'rateLimitRetention'],
    ['policy-job-retention', 'policyJobRetention'], ['oidc-login-transaction-retention', 'oidcLoginTransactionRetention'],
    ['claim-export-retention', 'claimExportRetention'], ['contact-challenge-expiry', 'contactChallengeExpiry'],
    ['backup-restore-session-reconciliation', 'backupRestoreSessionReconciliation'],
  ]) {
    assert.equal(assertVerifiedTenantWorkerMatches({
      verified, agencyId: manifest.agencyId, publicOrigin: manifest.publicOrigin, workerKind,
      workerRuntimeId: manifest.workerRuntimeIds[field], releaseId: manifest.releaseId,
    }).manifest.deploymentId, manifest.deploymentId);
  }
  assert.throws(() => parseTenantDeploymentManifest({
    ...manifest, workerRuntimeIds: { ...manifest.workerRuntimeIds, contactChallengeExpiry: manifest.workerRuntimeIds.idempotencyRetention },
  }));
});

test('deployment lifecycle is explicit, monotonic, auditable, and protected by expected generation', () => {
  const draft = makeManifest({ status: 'draft' });
  const started = applyTenantDeploymentTransition({
    manifest: draft, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'control-plane:provisioner', occurredAt: '2026-11-04T12:00:00.000Z',
  });
  assert.equal(started.manifest.status, 'provisioning');
  assert.equal(started.manifest.generation, 2);
  assert.equal(started.event.sequence, 2);
  assert.equal(started.event.previousManifestSha256.length, 64);
  assert.equal(started.event.nextManifestSha256.length, 64);
  const active = applyTenantDeploymentTransition({
    manifest: { ...started.manifest, generation: 2 }, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'control-plane:provisioner', occurredAt: '2026-11-04T12:01:00.000Z',
  });
  assert.equal(active.manifest.status, 'provisioned');
  assert.throws(() => applyTenantDeploymentTransition({
    manifest: draft, nextStatus: 'active', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'control-plane:provisioner', occurredAt: '2026-11-04T12:00:00.000Z',
  }));
  assert.throws(() => applyTenantDeploymentTransition({
    manifest: draft, nextStatus: 'provisioning', expectedGeneration: 0,
    operationId: randomUUID(), actorId: 'control-plane:provisioner', occurredAt: '2026-11-04T12:00:00.000Z',
  }));
  assert.throws(() => applyTenantDeploymentTransition({
    manifest: { ...draft, status: 'decommissioned' }, nextStatus: 'active', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'control-plane:provisioner', occurredAt: '2026-11-04T12:00:00.000Z',
  }));
});

test('tenant deployment manifests require an exact Ed25519 signature from a separately pinned key ID', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const manifest = makeManifest();
  const payload = Buffer.from(JSON.stringify(manifest));
  const signature = sign(null, payload, privateKey);
  const trustedPublicKeys = new Map([['control-plane-v1', publicKey]]);
  const verified = verifyTenantDeploymentManifestEnvelope({ payload, signature, keyId: 'control-plane-v1', trustedPublicKeys });
  assert.equal(verified.manifest.deploymentId, manifest.deploymentId);
  assert.equal(verified.keyId, 'control-plane-v1');
  assert.match(verified.payloadSha256, /^[0-9a-f]{64}$/);
  const bound = assertVerifiedTenantDeploymentMatches({ verified, agencyId: manifest.agencyId, publicOrigin: manifest.publicOrigin, runtimeId: manifest.runtimeId, deploymentGeneration: manifest.generation, releaseId: manifest.releaseId });
  assert.equal(bound.manifest.deploymentId, manifest.deploymentId);
  assert.throws(() => assertVerifiedTenantDeploymentMatches({ verified: { ...verified }, agencyId: manifest.agencyId, publicOrigin: manifest.publicOrigin, runtimeId: manifest.runtimeId, deploymentGeneration: manifest.generation, releaseId: manifest.releaseId }));
  assert.throws(() => assertVerifiedTenantDeploymentMatches({ verified, agencyId: agencyB, publicOrigin: manifest.publicOrigin, runtimeId: manifest.runtimeId, deploymentGeneration: manifest.generation, releaseId: manifest.releaseId }));
  assert.throws(() => assertVerifiedTenantDeploymentMatches({ verified, agencyId: manifest.agencyId, publicOrigin: manifest.publicOrigin, runtimeId: manifest.runtimeId, deploymentGeneration: manifest.generation + 1, releaseId: manifest.releaseId }), /Tenant deployment manifest is invalid/);
  assert.throws(() => verifyTenantDeploymentManifestEnvelope({ payload, signature, keyId: 'untrusted-key', trustedPublicKeys }));
  assert.throws(() => verifyTenantDeploymentManifestEnvelope({ payload: Buffer.concat([payload, Buffer.from(' ')]), signature, keyId: 'control-plane-v1', trustedPublicKeys }));
  const whitespacePayload = Buffer.from(` ${payload.toString('utf8')}`);
  assert.throws(() => verifyTenantDeploymentManifestEnvelope({ payload: whitespacePayload, signature: sign(null, whitespacePayload, privateKey), keyId: 'control-plane-v1', trustedPublicKeys }));
});
