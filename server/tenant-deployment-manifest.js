import { createHash, createPublicKey, KeyObject, verify } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { canTransitionTenantDeployment, isTenantDeploymentStatus } from '../packages/ocs-domain/src/tenant-deployment-lifecycle.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const releasePattern = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const bindingPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const provisioningEvidenceIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const provisioningProviderIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const provenanceKeyIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const legacyWorkerNames = Object.freeze([
  'documentScanner',
  'policyExtraction',
  'claimExport',
  'portalDelivery',
  'automationSchedule',
  'backup',
  'idempotencyRetention',
  'rateLimitRetention',
  'policyJobRetention',
  'oidcLoginTransactionRetention',
  'claimExportRetention',
  'contactChallengeExpiry',
]);
const workerNames = Object.freeze([
  ...legacyWorkerNames,
  'backupRestoreSessionReconciliation',
]);
const workerNamesV6 = Object.freeze([...workerNames, 'providerSync']);
const workerNamesV7 = Object.freeze([...workerNamesV6, 'documentBlobRetention']);
const workerKindToManifestField = Object.freeze({
  'document-scanner': 'documentScanner',
  'policy-extraction': 'policyExtraction',
  'claim-export': 'claimExport',
  'portal-delivery': 'portalDelivery',
  'automation-schedule': 'automationSchedule',
  backup: 'backup',
  'idempotency-retention': 'idempotencyRetention',
  'rate-limit-retention': 'rateLimitRetention',
  'policy-job-retention': 'policyJobRetention',
  'oidc-login-transaction-retention': 'oidcLoginTransactionRetention',
  'claim-export-retention': 'claimExportRetention',
  'contact-challenge-expiry': 'contactChallengeExpiry',
  'backup-restore-session-reconciliation': 'backupRestoreSessionReconciliation',
  'provider-sync': 'providerSync',
  'document-blob-retention': 'documentBlobRetention',
});
const leasePolicyFields = Object.freeze(['ttlMs', 'heartbeatMs']);
const bindingNames = Object.freeze(['database', 'objectStorage', 'encryptionKeys', 'workerQueue', 'backups']);
const verifiedManifests = new WeakSet();
const verifiedWorkerManifests = new WeakSet();
const runtimeBoundManifests = new WeakSet();
const tenantObjectStorageBindings = new WeakSet();

function invalid() {
  throw new Error('Tenant deployment manifest is invalid.');
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
}

function parseOrigin(value) {
  if (typeof value !== 'string') invalid();
  let origin;
  try { origin = new URL(value); } catch { invalid(); }
  if (origin.protocol !== 'https:' || origin.origin !== value || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash) invalid();
  return origin.origin;
}

function parseBinding(value) {
  if (typeof value !== 'string' || !bindingPattern.test(value) || value.includes('..') || value.endsWith('/')) invalid();
  return value;
}

/** Strict non-secret deployment declaration; it does not authenticate a control-plane issuer or prove physical isolation. */
export function parseTenantDeploymentManifest(value) {
  const hasLeasePolicy = [2, 3, 4, 5, 6, 7].includes(value?.schemaVersion);
  const hasApiRuntimeLeasePolicy = [4, 5, 6, 7].includes(value?.schemaVersion);
  const hasScannerProvenance = [5, 6, 7].includes(value?.schemaVersion);
  const manifestWorkerNames = value?.schemaVersion === 7 ? workerNamesV7
    : value?.schemaVersion === 6 ? workerNamesV6
      : value?.schemaVersion >= 3 ? workerNames : legacyWorkerNames;
  const manifestKeys = [
    'schemaVersion', 'deploymentId', 'agencyId', 'generation', 'status', 'runtimeId',
    'publicOrigin', 'releaseId', 'resourceBindings', 'workerRuntimeIds',
    ...(hasLeasePolicy ? ['workerLeasePolicies'] : []),
    ...(hasApiRuntimeLeasePolicy ? ['apiRuntimeLeasePolicy'] : []),
    ...(hasScannerProvenance ? ['scannerSignatureProvenance'] : []),
  ];
  if (!exactKeys(value, manifestKeys) || ![1, 2, 3, 4, 5, 6, 7].includes(value.schemaVersion)
    || !uuidPattern.test(value.deploymentId ?? '') || !uuidPattern.test(value.agencyId ?? '')
    || !uuidPattern.test(value.runtimeId ?? '') || value.deploymentId.toLowerCase() === value.runtimeId.toLowerCase()
    || !Number.isSafeInteger(value.generation) || value.generation < 1
    || !isTenantDeploymentStatus(value.status) || typeof value.releaseId !== 'string'
    || !releasePattern.test(value.releaseId)) invalid();

  if (!exactKeys(value.resourceBindings, bindingNames) || !exactKeys(value.workerRuntimeIds, manifestWorkerNames)
    || (hasLeasePolicy && !exactKeys(value.workerLeasePolicies, manifestWorkerNames))) invalid();

  const resourceBindings = Object.freeze(Object.fromEntries(bindingNames.map((name) => [name, parseBinding(value.resourceBindings[name])])));
  if (new Set(Object.values(resourceBindings)).size !== bindingNames.length) invalid();
  const workerRuntimeIds = Object.freeze(Object.fromEntries(manifestWorkerNames.map((name) => {
    const id = value.workerRuntimeIds[name];
    if (!uuidPattern.test(id ?? '')) invalid();
    return [name, id.toLowerCase()];
  })));
  const workerLeasePolicies = hasLeasePolicy ? Object.freeze(Object.fromEntries(manifestWorkerNames.map((name) => {
    const policy = value.workerLeasePolicies[name];
    if (!exactKeys(policy, leasePolicyFields) || !Number.isSafeInteger(policy.ttlMs)
      || policy.ttlMs < 300 || policy.ttlMs > 300_000
      || !Number.isSafeInteger(policy.heartbeatMs) || policy.heartbeatMs < 100
      || policy.heartbeatMs > Math.floor(policy.ttlMs / 3)) invalid();
    return [name, Object.freeze({ ttlMs: policy.ttlMs, heartbeatMs: policy.heartbeatMs })];
  }))) : undefined;
  const apiRuntimeLeasePolicy = hasApiRuntimeLeasePolicy ? (() => {
    const policy = value.apiRuntimeLeasePolicy;
    if (!exactKeys(policy, leasePolicyFields) || !Number.isSafeInteger(policy.ttlMs)
      || policy.ttlMs < 300 || policy.ttlMs > 300_000
      || !Number.isSafeInteger(policy.heartbeatMs) || policy.heartbeatMs < 100
      || policy.heartbeatMs > Math.floor(policy.ttlMs / 3)) invalid();
    return Object.freeze({ ttlMs: policy.ttlMs, heartbeatMs: policy.heartbeatMs });
  })() : undefined;
  const scannerSignatureProvenance = hasScannerProvenance ? (() => {
    const config = value.scannerSignatureProvenance;
    if (!exactKeys(config, ['publicKeys']) || !Array.isArray(config.publicKeys)
      || config.publicKeys.length < 1 || config.publicKeys.length > 2) invalid();
    const seenKeyIds = new Set();
    const seenKeyDigests = new Set();
    const publicKeys = config.publicKeys.map((entry) => {
      if (!exactKeys(entry, ['keyId', 'publicKeyPem']) || !provenanceKeyIdPattern.test(entry.keyId ?? '')
        || typeof entry.publicKeyPem !== 'string' || entry.publicKeyPem.length < 1 || entry.publicKeyPem.length > 4096
        || seenKeyIds.has(entry.keyId)) invalid();
      let key;
      let canonicalPem;
      let digest;
      try {
        key = createPublicKey(entry.publicKeyPem);
        if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519') invalid();
        canonicalPem = key.export({ type: 'spki', format: 'pem' });
        digest = createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
      } catch { invalid(); }
      if (canonicalPem !== entry.publicKeyPem || seenKeyDigests.has(digest)) invalid();
      seenKeyIds.add(entry.keyId);
      seenKeyDigests.add(digest);
      return Object.freeze({ keyId: entry.keyId, publicKeyPem: canonicalPem });
    });
    return Object.freeze({ publicKeys: Object.freeze(publicKeys) });
  })() : undefined;
  if (new Set([value.deploymentId.toLowerCase(), value.runtimeId.toLowerCase(), ...Object.values(workerRuntimeIds)]).size !== manifestWorkerNames.length + 2) invalid();

  return Object.freeze({
    schemaVersion: value.schemaVersion,
    deploymentId: value.deploymentId.toLowerCase(),
    agencyId: value.agencyId.toLowerCase(),
    generation: value.generation,
    status: value.status,
    runtimeId: value.runtimeId.toLowerCase(),
    publicOrigin: parseOrigin(value.publicOrigin),
    releaseId: value.releaseId,
    resourceBindings,
    workerRuntimeIds,
    ...(workerLeasePolicies ? { workerLeasePolicies } : {}),
    ...(apiRuntimeLeasePolicy ? { apiRuntimeLeasePolicy } : {}),
    ...(scannerSignatureProvenance ? { scannerSignatureProvenance } : {}),
  });
}

export function getTenantWorkerLeasePolicy({ manifest, workerKind } = {}) {
  const field = workerKindToManifestField[workerKind];
  if (!field || !manifest || !verifiedManifests.has(manifest) || !manifest.manifest.workerLeasePolicies?.[field]) invalid();
  return manifest.manifest.workerLeasePolicies[field];
}

/** Return the signed heartbeat policy for the agency API process. */
export function getTenantApiRuntimeLeasePolicy({ manifest } = {}) {
  if (!manifest || !verifiedManifests.has(manifest) || !manifest.manifest.apiRuntimeLeasePolicy) invalid();
  return manifest.manifest.apiRuntimeLeasePolicy;
}

/** Check declared routing and deployment identity before a tenant runtime is prepared. */
export function assertRuntimeMatchesTenantDeployment({ manifest: input, agencyId, publicOrigin, runtimeId, releaseId } = {}) {
  const manifest = parseTenantDeploymentManifest(input);
  if (manifest.status !== 'active'
    || typeof agencyId !== 'string' || manifest.agencyId !== agencyId.toLowerCase()
    || typeof runtimeId !== 'string' || manifest.runtimeId !== runtimeId.toLowerCase()
    || typeof releaseId !== 'string' || manifest.releaseId !== releaseId
    || parseOrigin(publicOrigin) !== manifest.publicOrigin) invalid();
  return manifest;
}

/** Validate declarations across the control-plane inventory; repeated resource handles across agencies fail closed. */
export function assertTenantDeploymentInventory(inputs = []) {
  if (!Array.isArray(inputs)) invalid();
  const manifests = inputs.map(parseTenantDeploymentManifest);
  const deploymentIds = new Set();
  const origins = new Map();
  const activeByAgency = new Set();
  const allRuntimeIds = new Set();
  const resources = new Map();
  for (const manifest of manifests) {
    if (deploymentIds.has(manifest.deploymentId) || allRuntimeIds.has(manifest.deploymentId)
      || allRuntimeIds.has(manifest.runtimeId)) invalid();
    deploymentIds.add(manifest.deploymentId);
    allRuntimeIds.add(manifest.deploymentId);
    allRuntimeIds.add(manifest.runtimeId);
    for (const workerRuntimeId of Object.values(manifest.workerRuntimeIds)) {
      if (allRuntimeIds.has(workerRuntimeId)) invalid();
      allRuntimeIds.add(workerRuntimeId);
    }
    const originOwner = origins.get(manifest.publicOrigin);
    if (originOwner && originOwner !== manifest.agencyId) invalid();
    origins.set(manifest.publicOrigin, manifest.agencyId);
    if (manifest.status === 'active') {
      if (activeByAgency.has(manifest.agencyId)) invalid();
      activeByAgency.add(manifest.agencyId);
    }
    for (const [kind, bindingId] of Object.entries(manifest.resourceBindings)) {
      const owner = resources.get(bindingId);
      if (owner && (owner.agencyId !== manifest.agencyId || owner.kind !== kind)) invalid();
      resources.set(bindingId, { agencyId: manifest.agencyId, kind });
    }
  }
  return Object.freeze({ manifestCount: manifests.length, agencyCount: new Set(manifests.map(({ agencyId }) => agencyId)).size });
}

/** Canonical provider-neutral challenge for offline verification of a dedicated resource readiness receipt. */
export function createTenantResourceReadinessChallenge({ manifest: input, evidenceId, providerId, checkedAt } = {}) {
  const manifest = parseTenantDeploymentManifest(input);
  if (!['provisioned', 'active'].includes(manifest.status)
    || typeof evidenceId !== 'string' || !provisioningEvidenceIdPattern.test(evidenceId)
    || typeof providerId !== 'string' || !provisioningProviderIdPattern.test(providerId)
    || typeof checkedAt !== 'string' || !Number.isFinite(Date.parse(checkedAt))
    || new Date(checkedAt).toISOString() !== checkedAt) invalid();
  return Buffer.from(JSON.stringify({
    protocol: 'ocs-dedicated-resource-readiness-v1',
    evidenceId,
    providerId,
    checkedAt,
    deploymentId: manifest.deploymentId,
    agencyId: manifest.agencyId,
    generation: manifest.generation,
    status: manifest.status,
    resourceBindings: manifest.resourceBindings,
    workerRuntimeIds: manifest.workerRuntimeIds,
    ...(manifest.workerLeasePolicies ? { workerLeasePolicies: manifest.workerLeasePolicies } : {}),
    ...(manifest.apiRuntimeLeasePolicy ? { apiRuntimeLeasePolicy: manifest.apiRuntimeLeasePolicy } : {}),
  }), 'utf8');
}

/** Produce an immutable, optimistic-concurrency-checked lifecycle transition for persistence by a control plane. */
export function applyTenantDeploymentTransition({ manifest: input, nextStatus, expectedGeneration, operationId, actorId, occurredAt } = {}) {
  const manifest = parseTenantDeploymentManifest(input);
  if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration !== manifest.generation
    || !uuidPattern.test(operationId ?? '')
    || typeof actorId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$/.test(actorId)
    || typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))
    || new Date(occurredAt).toISOString() !== occurredAt
    || !canTransitionTenantDeployment(manifest.status, nextStatus)
    || manifest.generation >= Number.MAX_SAFE_INTEGER) invalid();

  const nextManifest = parseTenantDeploymentManifest({ ...manifest, generation: manifest.generation + 1, status: nextStatus });
  const command = Object.freeze({ operationId: operationId.toLowerCase(), actorId, occurredAt, deploymentId: manifest.deploymentId, fromStatus: manifest.status, toStatus: nextStatus, expectedGeneration });
  const previousManifestSha256 = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
  const nextManifestSha256 = createHash('sha256').update(JSON.stringify(nextManifest)).digest('hex');
  const event = Object.freeze({
    ...command,
    sequence: nextManifest.generation,
    agencyId: manifest.agencyId,
    previousManifestSha256,
    nextManifestSha256,
  });
  return Object.freeze({ manifest: nextManifest, event });
}

/** Verify an exact compact JSON payload with a separately pinned Ed25519 trust set. */
export function verifyTenantDeploymentManifestEnvelope({ payload, signature, keyId, trustedPublicKeys } = {}) {
  if (!Buffer.isBuffer(payload) || payload.length < 2 || payload.length > 16_384
    || !Buffer.isBuffer(signature) || signature.length !== 64
    || typeof keyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(keyId)
    || !(trustedPublicKeys instanceof Map) || !trustedPublicKeys.has(keyId)) invalid();
  let publicKey;
  try {
    const trustedKey = trustedPublicKeys.get(keyId);
    publicKey = trustedKey instanceof KeyObject ? trustedKey : createPublicKey(trustedKey);
  } catch { invalid(); }
  if (publicKey.type !== 'public') invalid();
  let authenticated = false;
  try { authenticated = publicKey.asymmetricKeyType === 'ed25519' && verify(null, payload, publicKey, signature); } catch { invalid(); }
  if (!authenticated) invalid();
  let text;
  let raw;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(payload);
    raw = JSON.parse(text);
  } catch { invalid(); }
  // Require one canonical compact serialization so alternate encodings and
  // duplicate JSON keys cannot produce different signed interpretations.
  if (JSON.stringify(raw) !== text) invalid();
  const manifest = parseTenantDeploymentManifest(raw);
  const verified = Object.freeze({
    manifest,
    keyId,
    payloadSha256: createHash('sha256').update(payload).digest('hex'),
  });
  verifiedManifests.add(verified);
  return verified;
}

/** Require an envelope verified in this process and bind it to this exact production runtime. */
export function assertVerifiedTenantDeploymentMatches({ verified, agencyId, publicOrigin, runtimeId, deploymentGeneration, releaseId } = {}) {
  if (!verifiedManifests.has(verified)) invalid();
  const manifest = assertRuntimeMatchesTenantDeployment({ manifest: verified.manifest, agencyId, publicOrigin, runtimeId, releaseId });
  if (!Number.isSafeInteger(deploymentGeneration) || deploymentGeneration !== manifest.generation) invalid();
  const bound = Object.freeze({ ...verified, manifest });
  verifiedManifests.add(bound);
  runtimeBoundManifests.add(bound);
  return bound;
}

/** Bind a signed provisioning manifest before runtime activation; callers must still pin its DB resource separately. */
export function assertVerifiedTenantDeploymentProvisioning({ verified, agencyId, publicOrigin, runtimeId, releaseId } = {}) {
  if (!verifiedManifests.has(verified)) invalid();
  const manifest = parseTenantDeploymentManifest(verified.manifest);
  if (manifest.status !== 'provisioning'
    || typeof agencyId !== 'string' || manifest.agencyId !== agencyId.toLowerCase()
    || typeof runtimeId !== 'string' || manifest.runtimeId !== runtimeId.toLowerCase()
    || typeof releaseId !== 'string' || manifest.releaseId !== releaseId
    || parseOrigin(publicOrigin) !== manifest.publicOrigin) invalid();
  const bound = Object.freeze({ ...verified, manifest });
  verifiedManifests.add(bound);
  return bound;
}

/** Bind a worker startup to its agency manifest and the worker-specific runtime slot. */
export function assertVerifiedTenantWorkerMatches({ verified, agencyId, publicOrigin, workerKind, workerRuntimeId, releaseId } = {}) {
  if (!verifiedManifests.has(verified) || !Object.hasOwn(workerKindToManifestField, workerKind)) invalid();
  const manifest = parseTenantDeploymentManifest(verified.manifest);
  if (manifest.status !== 'active' || typeof agencyId !== 'string' || manifest.agencyId !== agencyId.toLowerCase()
    || parseOrigin(publicOrigin) !== manifest.publicOrigin || typeof releaseId !== 'string' || manifest.releaseId !== releaseId
    || typeof workerRuntimeId !== 'string' || manifest.workerRuntimeIds[workerKindToManifestField[workerKind]] !== workerRuntimeId.toLowerCase()) invalid();
  const bound = Object.freeze({ ...verified, manifest, workerKind, workerRuntimeId: workerRuntimeId.toLowerCase() });
  verifiedManifests.add(bound);
  runtimeBoundManifests.add(bound);
  verifiedWorkerManifests.add(bound);
  return bound;
}

/** Derive an opaque object-storage binding only from a runtime-bound active signed tenant manifest. */
export function deriveTenantObjectStorageBinding({ verified, agencyId } = {}) {
  if (!verifiedManifests.has(verified) || !runtimeBoundManifests.has(verified)) invalid();
  const manifest = parseTenantDeploymentManifest(verified.manifest);
  if (manifest.status !== 'active' || typeof agencyId !== 'string' || manifest.agencyId !== agencyId.toLowerCase()) invalid();
  const binding = Object.freeze({
    agencyId: manifest.agencyId,
    deploymentId: manifest.deploymentId,
    generation: manifest.generation,
    resourceId: manifest.resourceBindings.objectStorage,
  });
  tenantObjectStorageBindings.add(binding);
  return binding;
}

/** Accept only the in-process token derived from the authenticated active manifest. */
export function assertTenantObjectStorageBinding(binding, { agencyId } = {}) {
  if (!tenantObjectStorageBindings.has(binding) || typeof agencyId !== 'string'
    || binding.agencyId !== agencyId.toLowerCase()) invalid();
  return binding;
}

/** Derive scanner provenance pins only from the exact verified worker manifest and active generation. */
export function getTenantScannerSignatureProvenance({ verified } = {}) {
  if (!verifiedWorkerManifests.has(verified) || verified.workerKind !== 'document-scanner') invalid();
  const manifest = parseTenantDeploymentManifest(verified.manifest);
  if (manifest.status !== 'active'
    || manifest.workerRuntimeIds.documentScanner !== verified.workerRuntimeId) invalid();
  const audience = `ocs-docscan-v1:${manifest.agencyId}:${manifest.deploymentId}:${manifest.generation}:${verified.workerRuntimeId}`;
  return Object.freeze({
    agencyId: manifest.agencyId,
    deploymentId: manifest.deploymentId,
    deploymentGeneration: manifest.generation,
    workerRuntimeId: verified.workerRuntimeId,
    manifestPayloadSha256: verified.payloadSha256,
    audience,
    publicKeys: manifest.scannerSignatureProvenance?.publicKeys ?? Object.freeze([]),
  });
}

export const TENANT_DEPLOYMENT_MANIFEST_SCHEMA_VERSION = 7;
