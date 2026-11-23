import { createHash, randomUUID, timingSafeEqual, verify as verifySignature } from 'node:crypto';
import { withPooledTransaction } from '../db/pooled-transaction.js';
import { assertBackupRestoreTargetLeaseAttestation } from '../db/backup-restore-target-attestation.js';
import { evaluateBackupRestoreTargetProviderCoverage } from '../db/backup-restore-target-provider-registry.js';
import {
  applyTenantDeploymentTransition,
  assertRuntimeMatchesTenantDeployment,
  assertTenantDeploymentInventory,
  assertVerifiedTenantDeploymentMatches,
  assertVerifiedTenantWorkerMatches,
  getTenantApiRuntimeLeasePolicy,
  createTenantResourceReadinessChallenge,
  getTenantWorkerLeasePolicy,
  parseTenantDeploymentManifest,
  verifyTenantDeploymentManifestEnvelope,
} from '../tenant-deployment-manifest.js';
import { canTransitionTenantDeployment } from '../../packages/ocs-domain/src/tenant-deployment-lifecycle.js';

const resourceKinds = Object.freeze(['database', 'objectStorage', 'encryptionKeys', 'workerQueue', 'backups']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const workerManifestFields = Object.freeze({
  'document-scanner':'documentScanner', 'policy-extraction':'policyExtraction', 'claim-export':'claimExport',
  'portal-delivery':'portalDelivery', 'automation-schedule':'automationSchedule', backup:'backup',
  'idempotency-retention':'idempotencyRetention', 'rate-limit-retention':'rateLimitRetention',
  'policy-job-retention':'policyJobRetention', 'oidc-login-transaction-retention':'oidcLoginTransactionRetention',
  'claim-export-retention':'claimExportRetention', 'contact-challenge-expiry':'contactChallengeExpiry',
  'backup-restore-session-reconciliation':'backupRestoreSessionReconciliation',
  'provider-sync':'providerSync',
  'document-blob-retention':'documentBlobRetention',
});
const actorIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$/;
const inventoryLockKey = 'ocs-control-plane:tenant-deployment-inventory:v1';
const signingKeyUsageSql = `
  WITH key_usage AS (
    SELECT manifest_key_id AS key_id, count(*)::int AS manifests, 0::int AS operations,
           0::int AS lifecycle_events
    FROM ocs_control.tenant_deployments GROUP BY manifest_key_id
    UNION ALL
    SELECT result_key_id, 0, count(*)::int, 0
    FROM ocs_control.tenant_deployment_operations GROUP BY result_key_id
    UNION ALL
    SELECT key_id, 0, 0, count(*)::int FROM (
      SELECT prior_key_id AS key_id FROM ocs_control.signing_key_events WHERE prior_key_id IS NOT NULL
      UNION ALL SELECT next_key_id AS key_id FROM ocs_control.signing_key_events
    ) lifecycle GROUP BY key_id
  )
  SELECT key_id, sum(manifests)::int AS manifests, sum(operations)::int AS operations,
         sum(lifecycle_events)::int AS lifecycle_events
  FROM key_usage GROUP BY key_id ORDER BY key_id
`;
const resourceAttestationKeyUsageSql = `
  WITH key_references AS (
    SELECT agency_id,next_key_id AS key_id,count(*)::int AS lifecycle_events,0::int AS readiness_events
    FROM ocs_control.resource_attestation_key_events GROUP BY agency_id,next_key_id
    UNION ALL
    SELECT agency_id,prior_key_id, count(*)::int,0
    FROM ocs_control.resource_attestation_key_events WHERE prior_key_id IS NOT NULL GROUP BY agency_id,prior_key_id
    UNION ALL
    SELECT agency_id,event_payload->'resourceAttestation'->>'keyId',0,count(*)::int
    FROM ocs_control.tenant_deployment_events WHERE event_payload ? 'resourceAttestation'
    GROUP BY agency_id,event_payload->'resourceAttestation'->>'keyId'
  )
  SELECT agency_id,key_id,sum(lifecycle_events)::int AS lifecycle_events,
         sum(readiness_events)::int AS readiness_events
  FROM key_references GROUP BY agency_id,key_id ORDER BY agency_id,key_id
`;
const resourceAttestationKeyIncidentsSql = `
  SELECT agency_id,key_id,effective_at,recovery_key_id,actor_id,occurred_at
  FROM ocs_control.resource_attestation_key_incidents ORDER BY agency_id,key_id
`;
const runtimeWorkerKinds = new Set([
  'agency-api',
  'document-scanner', 'policy-extraction', 'claim-export', 'portal-delivery', 'automation-schedule',
  'backup', 'idempotency-retention', 'rate-limit-retention', 'policy-job-retention',
  'oidc-login-transaction-retention', 'claim-export-retention', 'contact-challenge-expiry',
  'backup-restore-session-reconciliation',
  'provider-sync',
  'document-blob-retention',
]);
const controlPlaneRepositories = new WeakSet();

function invalid() {
  throw new Error('Tenant deployment control-plane operation is invalid or unavailable.');
}

function conflict(code = 'CONTROL_PLANE_CONFLICT') {
  const error = new Error('Tenant deployment control-plane operation is invalid or unavailable.');
  error.code = code;
  throw error;
}

export function assertTenantDeploymentControlPlaneRepository(value) {
  if (!controlPlaneRepositories.has(value)) invalid();
  return value;
}

function sha256(value) {
  return createHash('sha256').update(value).digest();
}

function bytes(value) {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

function validateCommand({ operationId, actorId, occurredAt } = {}) {
  if (!uuid.test(operationId ?? '') || !actorIdPattern.test(actorId ?? '')
    || typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))
    || new Date(occurredAt).toISOString() !== occurredAt) invalid();
}

function equalDigest(left, right) {
  return Buffer.isBuffer(left) && Buffer.isBuffer(right) && left.length === right.length && timingSafeEqual(left, right);
}

function signingKeyChallenge(value) {
  return bytes({ protocol: 'ocs-control-plane-signing-key-v1', ...value });
}

function resourceAttestationKeyChallenge(value) {
  return bytes({ protocol: 'ocs-agency-resource-attestation-key-v1', ...value });
}

export function createTenantSigningKeyRotationChallenge({ priorKeyId, nextKeyId, expectedGeneration, operationId, actorId, occurredAt } = {}) {
  validateCommand({ operationId, actorId, occurredAt });
  if (typeof priorKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(priorKeyId)
    || typeof nextKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(nextKeyId)
    || priorKeyId === nextKeyId || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1) invalid();
  return signingKeyChallenge({
    command: 'rotate', priorKeyId, nextKeyId, expectedGeneration, nextGeneration: expectedGeneration + 1,
    operationId: operationId.toLowerCase(), actorId, occurredAt,
  });
}

export function createTenantResourceAttestationKeyRotationChallenge({ agencyId, priorKeyId, nextKeyId, expectedGeneration, operationId, actorId, occurredAt } = {}) {
  validateCommand({ operationId, actorId, occurredAt });
  if (!uuid.test(agencyId ?? '')
    || typeof priorKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(priorKeyId)
    || typeof nextKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(nextKeyId)
    || priorKeyId === nextKeyId || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1) invalid();
  return resourceAttestationKeyChallenge({
    command: 'rotate', agencyId: agencyId.toLowerCase(), priorKeyId, nextKeyId,
    expectedGeneration, nextGeneration: expectedGeneration + 1,
    operationId: operationId.toLowerCase(), actorId, occurredAt,
  });
}

export function createTenantResourceAttestationKeyRecoveryChallenge({ agencyId, compromisedKeyId, nextKeyId, recoveryKeyId, expectedGeneration, operationId, actorId, occurredAt } = {}) {
  validateCommand({ operationId, actorId, occurredAt });
  if (!uuid.test(agencyId ?? '')
    || typeof compromisedKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(compromisedKeyId)
    || typeof nextKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(nextKeyId)
    || typeof recoveryKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(recoveryKeyId)
    || compromisedKeyId === nextKeyId || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1) invalid();
  return resourceAttestationKeyChallenge({
    command: 'recover-compromised-key', agencyId: agencyId.toLowerCase(),
    compromisedKeyId, nextKeyId, recoveryKeyId, expectedGeneration,
    nextGeneration: expectedGeneration + 1, operationId: operationId.toLowerCase(), actorId, occurredAt,
  });
}

export function createTenantResourceAttestationKeyIncidentChallenge({ agencyId, keyId, effectiveAt, recoveryKeyId, operationId, actorId, occurredAt } = {}) {
  validateCommand({ operationId, actorId, occurredAt });
  if (!uuid.test(agencyId ?? '') || typeof keyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(keyId)
    || typeof recoveryKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(recoveryKeyId)
    || typeof effectiveAt !== 'string' || !Number.isFinite(Date.parse(effectiveAt))
    || new Date(effectiveAt).toISOString() !== effectiveAt || Date.parse(effectiveAt) > Date.parse(occurredAt)) invalid();
  return resourceAttestationKeyChallenge({
    command: 'revoke-compromised-key', agencyId: agencyId.toLowerCase(), keyId,
    effectiveAt, recoveryKeyId, operationId: operationId.toLowerCase(), actorId, occurredAt,
  });
}

function agencyAttestationKeyring(trustedResourceAttestationKeys, agencyId) {
  const keyring = trustedResourceAttestationKeys.get(agencyId.toLowerCase());
  return keyring instanceof Map ? keyring : null;
}

/** Explicit one-time bootstrap for one agency's independent resource-attestation authority. */
export async function initializeTenantResourceAttestationKeyState({
  pool, agencyId, activeKeyId, signAttestationBytes, trustedResourceAttestationKeys,
  operationId, actorId, occurredAt,
} = {}) {
  validateCommand({ operationId, actorId, occurredAt });
  operationId = operationId.toLowerCase();
  const keyring = agencyAttestationKeyring(trustedResourceAttestationKeys instanceof Map ? trustedResourceAttestationKeys : new Map(), agencyId ?? '');
  if (!pool || typeof pool.connect !== 'function' || !uuid.test(agencyId ?? '')
    || typeof activeKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(activeKeyId)
    || typeof signAttestationBytes !== 'function' || !keyring?.has(activeKeyId)) invalid();
  const normalizedAgencyId = agencyId.toLowerCase();
  const challenge = resourceAttestationKeyChallenge({
    command: 'bootstrap', agencyId: normalizedAgencyId, keyId: activeKeyId, generation: 1,
    operationId, actorId, occurredAt,
  });
  const commandSha256 = sha256(challenge);
  return withPooledTransaction(pool, async (client) => {
    await acquireInventoryLock(client);
    const prior = await client.query(`
      SELECT operation_id,agency_id,generation,prior_key_id,next_key_id,actor_id,occurred_at,
             command_sha256,next_key_proof_signature
      FROM ocs_control.resource_attestation_key_events WHERE operation_id=$1 FOR UPDATE
    `, [operationId]);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (!equalDigest(row.command_sha256, commandSha256) || row.agency_id !== normalizedAgencyId
        || row.next_key_id !== activeKeyId || Number(row.generation) !== 1 || row.prior_key_id
        || !signatureIsValid(activeKeyId, challenge, row.next_key_proof_signature, keyring)) invalid();
      return Object.freeze({ agencyId: normalizedAgencyId, activeKeyId, generation: 1, replayed: true });
    }
    const state = await client.query('SELECT active_key_id,generation FROM ocs_control.resource_attestation_key_state WHERE agency_id=$1 FOR UPDATE', [normalizedAgencyId]);
    if (state.rows.length) invalid();
    const proof = await signAttestationBytes(Buffer.from(challenge));
    if (!proof || proof.keyId !== activeKeyId || !signatureIsValid(activeKeyId, challenge, proof.signature, keyring)) invalid();
    const inserted = await client.query(`
      INSERT INTO ocs_control.resource_attestation_key_state(agency_id,active_key_id,generation)
      VALUES($1,$2,1) RETURNING active_key_id,generation
    `, [normalizedAgencyId, activeKeyId]);
    if (inserted.rowCount !== 1 || inserted.rows[0]?.active_key_id !== activeKeyId) invalid();
    await client.query(`
      INSERT INTO ocs_control.resource_attestation_key_events(event_id,operation_id,agency_id,generation,prior_key_id,next_key_id,actor_id,occurred_at,command_sha256,authorization_signature,next_key_proof_signature)
      VALUES($1,$2,$3,1,NULL,$4,$5,$6,$7,NULL,$8)
    `, [randomUUID(), operationId, normalizedAgencyId, activeKeyId, actorId, occurredAt, commandSha256, proof.signature]);
    return Object.freeze({ agencyId: normalizedAgencyId, activeKeyId, generation: 1, replayed: false });
  });
}

function signatureIsValid(keyId, payload, signature, trustedPublicKeys) {
  if (typeof keyId !== 'string' || !trustedPublicKeys.has(keyId)
    || !Buffer.isBuffer(signature) || signature.length !== 64) return false;
  try { return verifySignature(null, payload, trustedPublicKeys.get(keyId), signature); }
  catch { return false; }
}

function serializeResourceReadinessAttestation(attestation) {
  if (!attestation || typeof attestation !== 'object'
    || !Buffer.isBuffer(attestation.payload) || attestation.payload.length < 2 || attestation.payload.length > 16_384
    || !Buffer.isBuffer(attestation.signature) || attestation.signature.length !== 64
    || typeof attestation.keyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(attestation.keyId)) invalid();
  return Object.freeze({
    payload: attestation.payload.toString('base64'),
    signature: attestation.signature.toString('base64'),
    keyId: attestation.keyId,
  });
}

function parseResourceAttestationPolicy(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)
    || !Number.isSafeInteger(policy.maxAgeMs) || policy.maxAgeMs < 1
    || (policy.now !== undefined && typeof policy.now !== 'function')) invalid();
  return Object.freeze({ maxAgeMs: policy.maxAgeMs, now: policy.now ?? Date.now });
}

function parseRuntimeLeasePolicy(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)
    || !Number.isSafeInteger(policy.maxLeaseDurationMs) || policy.maxLeaseDurationMs < 300
    || (policy.now !== undefined && typeof policy.now !== 'function')) invalid();
  return Object.freeze({ maxLeaseDurationMs: policy.maxLeaseDurationMs, now: policy.now ?? Date.now });
}

function validateLeaseIdentity({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId } = {}) {
  if (!uuid.test(agencyId ?? '') || !uuid.test(deploymentId ?? '') || !uuid.test(workerRuntimeId ?? '')
    || !uuid.test(leaseId ?? '') || !runtimeWorkerKinds.has(workerKind)
    || !Number.isSafeInteger(deploymentGeneration) || deploymentGeneration < 1) invalid();
}

async function verifyLeaseDeployment(client, { agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseDurationMs }, trustedKeys, trustedAttestationKeys, attestationPolicy, lockMode = 'UPDATE') {
  if (!['UPDATE', 'SHARE'].includes(lockMode)) invalid();
  const result = await client.query(`
    SELECT manifest_payload,manifest_signature,manifest_key_id,manifest_sha256
    FROM ocs_control.tenant_deployments WHERE agency_id=$1 AND deployment_id=$2 AND status='active' FOR ${lockMode}
  `, [agencyId, deploymentId]);
  if (result.rows.length !== 1) invalid();
  const verified = verifyStoredEnvelope(result.rows[0], trustedKeys);
  let bound;
  let signedPolicy;
  try {
    if (workerKind === 'agency-api') {
      bound = assertVerifiedTenantDeploymentMatches({
        verified, agencyId, publicOrigin: verified.manifest.publicOrigin,
        runtimeId: workerRuntimeId, deploymentGeneration, releaseId: verified.manifest.releaseId,
      });
      signedPolicy = getTenantApiRuntimeLeasePolicy({ manifest: bound });
    } else {
      bound = assertVerifiedTenantWorkerMatches({
        verified, agencyId, publicOrigin: verified.manifest.publicOrigin,
        workerKind, workerRuntimeId, releaseId: verified.manifest.releaseId,
      });
      if (!Number.isSafeInteger(deploymentGeneration) || bound.manifest.generation !== deploymentGeneration) invalid();
      signedPolicy = getTenantWorkerLeasePolicy({ manifest: bound, workerKind });
    }
  } catch { invalid(); }
  if ((lockMode === 'UPDATE' && signedPolicy.ttlMs !== leaseDurationMs)
    || (lockMode === 'SHARE' && leaseDurationMs > signedPolicy.ttlMs)) invalid();
  if (lockMode === 'UPDATE') await assertDeploymentRecoveryReadiness(client, bound.manifest, trustedAttestationKeys, attestationPolicy);
  return bound.manifest;
}

async function revokeAgencyRuntimeLeases(client, agencyId, incidentCommandSha256) {
  const active = await client.query(`
    SELECT lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation
    FROM (
      SELECT DISTINCT ON (agency_id,worker_kind,worker_runtime_id)
        lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,expires_at
      FROM ocs_control.tenant_runtime_lease_events
      WHERE agency_id=$1 ORDER BY agency_id,worker_kind,worker_runtime_id,created_at DESC,event_id DESC
    ) latest
    WHERE event_type IN ('acquired','renewed') AND expires_at > clock_timestamp()
  `, [agencyId]);
  for (const lease of active.rows) {
    const generation = Number(lease.generation) + 1;
    const commandSha256 = sha256(bytes({
      command: 'revoke-runtime-lease', incidentCommandSha256: incidentCommandSha256.toString('hex'),
      leaseId: lease.lease_id, generation, agencyId, reason: 'agency_key_compromised',
    }));
    await client.query(`
      INSERT INTO ocs_control.tenant_runtime_lease_events(
        event_id,lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,
        occurred_at,expires_at,reason_code,command_sha256
      ) VALUES($1,$2,$3,$4,$5,$6,$7,'revoked',clock_timestamp(),NULL,'agency_key_compromised',$8)
    `, [randomUUID(), lease.lease_id, agencyId, lease.deployment_id, lease.worker_kind,
      lease.worker_runtime_id, generation, commandSha256]);
  }
  return active.rows.length;
}

async function revokeDeploymentRuntimeLeases(client, agencyId, deploymentId, promotionCommandSha256, reasonCode = 'deployment_replaced') {
  const active = await client.query(`
    SELECT lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation
    FROM (
      SELECT DISTINCT ON (agency_id,worker_kind,worker_runtime_id)
        lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,expires_at
      FROM ocs_control.tenant_runtime_lease_events
      WHERE agency_id=$1 AND deployment_id=$2
      ORDER BY agency_id,worker_kind,worker_runtime_id,created_at DESC,event_id DESC
    ) latest
    WHERE event_type IN ('acquired','renewed') AND expires_at > clock_timestamp()
  `, [agencyId, deploymentId]);
  for (const lease of active.rows) {
    const generation = Number(lease.generation) + 1;
    const commandSha256 = sha256(bytes({
      command: 'revoke-deployment-runtime-lease', promotionCommandSha256: promotionCommandSha256.toString('hex'),
      leaseId: lease.lease_id, generation, agencyId, deploymentId, reason: reasonCode,
    }));
    await client.query(`
      INSERT INTO ocs_control.tenant_runtime_lease_events(
        event_id,lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,
        occurred_at,expires_at,reason_code,command_sha256
      ) VALUES($1,$2,$3,$4,$5,$6,$7,'revoked',clock_timestamp(),NULL,$8,$9)
    `, [randomUUID(), lease.lease_id, agencyId, deploymentId, lease.worker_kind,
      lease.worker_runtime_id, generation, reasonCode, commandSha256]);
  }
  return active.rows.length;
}

async function verifyResourceReadinessAttestation(client, attestation, manifest, trustedProvisionerPublicKeys, policy) {
  const serialized = serializeResourceReadinessAttestation(attestation);
  if (!policy) invalid();
  const agencyTrustKeys = trustedProvisionerPublicKeys.get(manifest.agencyId);
  if (!(agencyTrustKeys instanceof Map) || !agencyTrustKeys.has(attestation.keyId)) invalid();
  let decoded;
  try {
    const text = attestation.payload.toString('utf8');
    decoded = JSON.parse(text);
    if (JSON.stringify(decoded) !== text) invalid();
  } catch { invalid(); }
  const checkedAtMs = Date.parse(decoded.checkedAt);
  const nowMs = policy.now();
  const evidenceAgeMs = nowMs - checkedAtMs;
  if (!Number.isFinite(nowMs) || !Number.isFinite(checkedAtMs)
    || evidenceAgeMs < 0 || evidenceAgeMs > policy.maxAgeMs) invalid();
  const expected = createTenantResourceReadinessChallenge({
    manifest, evidenceId: decoded.evidenceId, providerId: decoded.providerId, checkedAt: decoded.checkedAt,
  });
  if (!attestation.payload.equals(expected)
    || !signatureIsValid(attestation.keyId, expected, attestation.signature, agencyTrustKeys)) invalid();
  const active = await client.query(`
    SELECT active_key_id,generation FROM ocs_control.resource_attestation_key_state
    WHERE agency_id=$1 FOR UPDATE
  `, [manifest.agencyId]);
  if (active.rows.length !== 1 || active.rows[0].active_key_id !== attestation.keyId) invalid();
  const incident = await client.query(`
    SELECT effective_at FROM ocs_control.resource_attestation_key_incidents
    WHERE agency_id=$1 AND key_id=$2
  `, [manifest.agencyId, attestation.keyId]);
  if (incident.rows.length && checkedAtMs >= Date.parse(incident.rows[0].effective_at)) invalid();
  return serialized;
}

async function assertDeploymentRecoveryReadiness(client, manifest, trustedAttestationKeys, policy) {
  const cutoff = await client.query(`
    SELECT max(effective_at) AS effective_at FROM ocs_control.resource_attestation_key_incidents WHERE agency_id=$1
  `, [manifest.agencyId]);
  if (cutoff.rows[0]?.effective_at == null) return;
  const activeEvent = await client.query(`
    SELECT event_payload FROM ocs_control.tenant_deployment_events
    WHERE deployment_id=$1 AND to_status='active' ORDER BY sequence DESC LIMIT 1
  `, [manifest.deploymentId]);
  let activeEventPayload = activeEvent.rows[0]?.event_payload;
  if (typeof activeEventPayload === 'string') {
    try { activeEventPayload = JSON.parse(activeEventPayload); } catch { invalid(); }
  }
  const serialized = activeEventPayload?.resourceAttestation;
  if (!serialized || typeof serialized.payload !== 'string' || typeof serialized.signature !== 'string') invalid();
  const payload = Buffer.from(serialized.payload, 'base64');
  const signature = Buffer.from(serialized.signature, 'base64');
  if (payload.toString('base64') !== serialized.payload || signature.toString('base64') !== serialized.signature) invalid();
  await verifyResourceReadinessAttestation(client, { payload, signature, keyId: serialized.keyId }, manifest, trustedAttestationKeys, policy);
  let evidence;
  try { evidence = JSON.parse(payload.toString('utf8')); } catch { invalid(); }
  if (JSON.stringify(evidence) !== payload.toString('utf8')
    || Date.parse(evidence.checkedAt) < Date.parse(cutoff.rows[0].effective_at)) invalid();
}

async function assertActiveSigningKey(client, activeSigningKeyId) {
  const selected = await client.query('SELECT active_key_id,generation FROM ocs_control.signing_key_state WHERE singleton=true FOR UPDATE');
  if (selected.rows.length !== 1 || selected.rows[0].active_key_id !== activeSigningKeyId) invalid();
  return { activeKeyId: selected.rows[0].active_key_id, generation: Number(selected.rows[0].generation) };
}

async function assertDurableSigningKeyTrustCoverage(client, trustedPublicKeys, trustedAttestationKeys, trustedRecoveryKeys) {
  const selected = await client.query(signingKeyUsageSql);
  if (!Array.isArray(selected.rows) || selected.rows.some(({ key_id }) => !trustedPublicKeys.has(key_id))) invalid();
  const attestations = await client.query(resourceAttestationKeyUsageSql);
  if (!Array.isArray(attestations.rows)
    || attestations.rows.some(({ agency_id, key_id }) => typeof key_id !== 'string'
      || !trustedAttestationKeys.get(agency_id.toLowerCase())?.has(key_id))) invalid();
  const incidents = await client.query(resourceAttestationKeyIncidentsSql);
  if (!Array.isArray(incidents.rows) || incidents.rows.some(({ agency_id, recovery_key_id }) =>
    typeof recovery_key_id !== 'string' || !trustedRecoveryKeys.get(agency_id.toLowerCase())?.has(recovery_key_id))) invalid();
}

async function readSigningKeyRotation(client, operationId, commandSha256, trustedPublicKeys) {
  const selected = await client.query(`
    SELECT operation_id,generation,prior_key_id,next_key_id,actor_id,occurred_at,command_sha256,
           authorization_signature,next_key_proof_signature
    FROM ocs_control.signing_key_events WHERE operation_id=$1 FOR UPDATE
  `, [operationId]);
  const row = selected.rows[0];
  if (!row) return null;
  if (!equalDigest(row.command_sha256, commandSha256)) {
    const error = new Error('Control-plane operation ID was reused for a different command.');
    error.code = 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT';
    throw error;
  }
  if (Number(row.generation) <= 1 || !row.prior_key_id || !row.next_key_id || !row.authorization_signature || !row.next_key_proof_signature) invalid();
  const challenge = signingKeyChallenge({
    command: 'rotate', priorKeyId: row.prior_key_id, nextKeyId: row.next_key_id,
    expectedGeneration: Number(row.generation) - 1, nextGeneration: Number(row.generation),
    operationId: row.operation_id, actorId: row.actor_id, occurredAt: new Date(row.occurred_at).toISOString(),
  });
  if (!signatureIsValid(row.prior_key_id, challenge, row.authorization_signature, trustedPublicKeys)
    || !signatureIsValid(row.next_key_id, challenge, row.next_key_proof_signature, trustedPublicKeys)) invalid();
  return Object.freeze({ activeSigningKeyId: row.next_key_id, generation: Number(row.generation), replayed: true });
}

/** Explicit one-time bootstrap; repository writes fail closed until this signed event is recorded. */
export async function initializeTenantControlPlaneSigningKeyState({ pool, activeSigningKeyId, signManifestBytes, trustedPublicKeys, operationId, actorId, occurredAt } = {}) {
  validateCommand({ operationId, actorId, occurredAt });
  operationId = operationId.toLowerCase();
  if (!pool || typeof pool.connect !== 'function'
    || typeof activeSigningKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(activeSigningKeyId)
    || typeof signManifestBytes !== 'function' || !(trustedPublicKeys instanceof Map) || !trustedPublicKeys.has(activeSigningKeyId)) invalid();
  const challenge = signingKeyChallenge({ command: 'bootstrap', keyId: activeSigningKeyId, generation: 1, operationId, actorId, occurredAt });
  const commandSha256 = sha256(challenge);
  return withPooledTransaction(pool, async (client) => {
    await acquireInventoryLock(client);
    const prior = await client.query(`
      SELECT operation_id,generation,next_key_id,command_sha256,next_key_proof_signature
      FROM ocs_control.signing_key_events WHERE operation_id=$1 FOR UPDATE
    `, [operationId]);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (!equalDigest(row.command_sha256, commandSha256) || row.next_key_id !== activeSigningKeyId
        || Number(row.generation) !== 1 || !signatureIsValid(activeSigningKeyId, challenge, row.next_key_proof_signature, trustedPublicKeys)) {
        const error = new Error('Control-plane operation ID was reused for a different command.');
        error.code = 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT';
        throw error;
      }
      return Object.freeze({ activeSigningKeyId, generation: 1, replayed: true });
    }

    const state = await client.query('SELECT active_key_id,generation FROM ocs_control.signing_key_state WHERE singleton=true FOR UPDATE');
    if (state.rows.length) invalid();
    const proof = await signManifestBytes(Buffer.from(challenge));
    if (!proof || proof.keyId !== activeSigningKeyId || !signatureIsValid(activeSigningKeyId, challenge, proof.signature, trustedPublicKeys)) invalid();
    const inserted = await client.query(`
      INSERT INTO ocs_control.signing_key_state(singleton,active_key_id,generation)
      VALUES(true,$1,1) RETURNING active_key_id,generation
    `, [activeSigningKeyId]);
    if (inserted.rowCount !== 1 || inserted.rows[0]?.active_key_id !== activeSigningKeyId) invalid();
    await client.query(`
      INSERT INTO ocs_control.signing_key_events(event_id,operation_id,generation,prior_key_id,next_key_id,actor_id,occurred_at,command_sha256,authorization_signature,next_key_proof_signature)
      VALUES($1,$2,1,NULL,$3,$4,$5,$6,NULL,$7)
    `, [randomUUID(), operationId, activeSigningKeyId, actorId, occurredAt, commandSha256, proof.signature]);
    return Object.freeze({ activeSigningKeyId, generation: 1, replayed: false });
  });
}

function verifyStoredEnvelope(row, trustedPublicKeys) {
  if (!row || !Buffer.isBuffer(row.manifest_payload) || !Buffer.isBuffer(row.manifest_signature)
    || typeof row.manifest_key_id !== 'string') invalid();
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload: row.manifest_payload, signature: row.manifest_signature,
    keyId: row.manifest_key_id, trustedPublicKeys,
  });
  if (row.manifest_sha256 && !equalDigest(row.manifest_sha256, Buffer.from(verified.payloadSha256, 'hex'))) invalid();
  return verified;
}

async function signManifest(manifest, { signManifestBytes, trustedPublicKeys, activeSigningKeyId }) {
  const parsed = parseTenantDeploymentManifest(manifest);
  const payload = bytes(parsed);
  const signed = await signManifestBytes(Buffer.from(payload));
  if (!signed || !Buffer.isBuffer(signed.signature) || signed.keyId !== activeSigningKeyId) invalid();
  const verified = verifyTenantDeploymentManifestEnvelope({ payload, signature: signed.signature, keyId: signed.keyId, trustedPublicKeys });
  if (JSON.stringify(verified.manifest) !== JSON.stringify(parsed)) invalid();
  return Object.freeze({
    manifest: parsed, payload, signature: Buffer.from(signed.signature), keyId: signed.keyId,
    payloadSha256: Buffer.from(verified.payloadSha256, 'hex'),
  });
}

async function acquireInventoryLock(client) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [inventoryLockKey]);
}

async function acquireAgencyRuntimeLeaseSharedLock(client, agencyId) {
  await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('ocs-runtime-lease:' || $1, 0))", [agencyId]);
}

async function acquireAgencyRuntimeLeaseExclusiveLock(client, agencyId) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('ocs-runtime-lease:' || $1, 0))", [agencyId]);
}

async function readInventory(client, trustedPublicKeys, { lock = true } = {}) {
  const result = await client.query(`
    SELECT manifest_payload, manifest_signature, manifest_key_id, manifest_sha256
    FROM ocs_control.tenant_deployments ORDER BY agency_id, generation${lock ? ' FOR UPDATE' : ''}
  `);
  const manifests = result.rows.map((row) => verifyStoredEnvelope(row, trustedPublicKeys).manifest);
  if (manifests.length === 0) return manifests;

  const deploymentIds = manifests.map(({ deploymentId }) => deploymentId);
  const persistedResources = await client.query(`
    SELECT deployment_id,agency_id,resource_kind,resource_id
    FROM ocs_control.tenant_deployment_resources
    WHERE deployment_id=ANY($1::uuid[]) ORDER BY deployment_id,resource_kind
  `, [deploymentIds]);
  const persistedWorkers = await client.query(`
    SELECT deployment_id,worker_kind,runtime_id
    FROM ocs_control.tenant_deployment_workers
    WHERE deployment_id=ANY($1::uuid[]) ORDER BY deployment_id,worker_kind
  `, [deploymentIds]);

  const expectedResources = new Map();
  const expectedWorkers = new Map();
  for (const manifest of manifests) {
    for (const [kind, resourceId] of Object.entries(manifest.resourceBindings)) {
      expectedResources.set(`${manifest.deploymentId}:${kind}`, {
        deployment_id: manifest.deploymentId, agency_id: manifest.agencyId, resource_kind: kind, resource_id: resourceId,
      });
    }
    for (const [kind, runtimeId] of Object.entries(manifest.workerRuntimeIds)) {
      expectedWorkers.set(`${manifest.deploymentId}:${kind}`, {
        deployment_id: manifest.deploymentId, worker_kind: kind, runtime_id: runtimeId,
      });
    }
  }
  if (persistedResources.rows.length !== expectedResources.size || persistedWorkers.rows.length !== expectedWorkers.size) invalid();
  for (const row of persistedResources.rows) {
    const expected = expectedResources.get(`${row.deployment_id}:${row.resource_kind}`);
    if (!expected || expected.agency_id !== row.agency_id.toLowerCase() || expected.resource_id !== row.resource_id) invalid();
  }
  for (const row of persistedWorkers.rows) {
    const expected = expectedWorkers.get(`${row.deployment_id}:${row.worker_kind}`);
    if (!expected || expected.runtime_id !== row.runtime_id.toLowerCase()) invalid();
  }
  return manifests;
}

async function readPriorOperation(client, operationId, commandSha256, trustedPublicKeys) {
  const result = await client.query(`
    SELECT operation_id, command_sha256, event_id, result_payload, result_signature,
           result_key_id, result_sha256, resulting_generation, resulting_status
    FROM ocs_control.tenant_deployment_operations WHERE operation_id = $1 FOR UPDATE
  `, [operationId]);
  const row = result.rows[0];
  if (!row) return null;
  if (!equalDigest(row.command_sha256, commandSha256)) {
    const error = new Error('Control-plane operation ID was reused for a different command.');
    error.code = 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT';
    throw error;
  }
  const verified = verifyTenantDeploymentManifestEnvelope({
    payload: row.result_payload, signature: row.result_signature,
    keyId: row.result_key_id, trustedPublicKeys,
  });
  if (!equalDigest(row.result_sha256, Buffer.from(verified.payloadSha256, 'hex'))
    || verified.manifest.generation !== Number(row.resulting_generation)
    || verified.manifest.status !== row.resulting_status) invalid();
  return Object.freeze({
    manifest: verified.manifest,
    envelope: Object.freeze({ payload: Buffer.from(row.result_payload), signature: Buffer.from(row.result_signature), keyId: row.result_key_id }),
    eventId: row.event_id,
    replayed: true,
  });
}

async function assertImmediateRollbackPredecessor(client, { active, draining, agencyId }) {
  const result = await client.query(`
    SELECT operation_id,event_payload,sequence
    FROM ocs_control.tenant_deployment_events
    WHERE deployment_id=$1 AND agency_id=$2 AND to_status='active'
    ORDER BY sequence DESC,event_id DESC LIMIT 1
  `, [active.deploymentId, agencyId]);
  const row = result.rows[0];
  if (!row) conflict();
  let payload = row.event_payload;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { conflict(); }
  }
  const operationId = String(row.operation_id ?? '').toLowerCase();
  const promoted = payload?.promoted;
  const drainedEvent = payload?.drained;
  if (!['atomic-dedicated-runtime-promotion', 'atomic-dedicated-runtime-rollback'].includes(payload?.type)
    || typeof payload.operationId !== 'string' || payload.operationId.toLowerCase() !== operationId
    || !promoted || promoted.operationId !== operationId || promoted.deploymentId !== active.deploymentId
    || promoted.agencyId !== agencyId || promoted.toStatus !== 'active'
    || Number(promoted.sequence) !== Number(row.sequence) || Number(row.sequence) !== active.generation
    || !drainedEvent || drainedEvent.operationId !== operationId || drainedEvent.deploymentId !== draining.deploymentId
    || drainedEvent.agencyId !== agencyId || drainedEvent.fromStatus !== 'active' || drainedEvent.toStatus !== 'draining'
    || Number(drainedEvent.sequence) !== draining.generation) conflict();
}

async function addResourceBindings(client, manifest) {
  for (const kind of resourceKinds) {
    const resourceId = manifest.resourceBindings[kind];
    await client.query(`
      INSERT INTO ocs_control.resource_owners (resource_id, agency_id, resource_kind)
      VALUES ($1,$2,$3) ON CONFLICT (resource_id) DO NOTHING
    `, [resourceId, manifest.agencyId, kind]);
    const owner = await client.query('SELECT agency_id, resource_kind FROM ocs_control.resource_owners WHERE resource_id=$1 FOR UPDATE', [resourceId]);
    if (owner.rows[0]?.agency_id?.toLowerCase() !== manifest.agencyId || owner.rows[0]?.resource_kind !== kind) invalid();
    await client.query(`
      INSERT INTO ocs_control.tenant_deployment_resources (deployment_id, agency_id, resource_kind, resource_id)
      VALUES ($1,$2,$3,$4)
    `, [manifest.deploymentId, manifest.agencyId, kind, resourceId]);
  }
  for (const [workerKind, runtimeId] of Object.entries(manifest.workerRuntimeIds)) {
    await client.query('INSERT INTO ocs_control.tenant_deployment_workers (deployment_id, worker_kind, runtime_id) VALUES ($1,$2,$3)', [manifest.deploymentId, workerKind, runtimeId]);
  }
}

async function addEvent(client, { eventId, event, commandSha256, eventPayload }) {
  await client.query(`
    INSERT INTO ocs_control.tenant_deployment_events (
      event_id, operation_id, deployment_id, agency_id, sequence, from_status, to_status,
      actor_id, occurred_at, previous_manifest_sha256, next_manifest_sha256, command_sha256, event_payload
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
  `, [eventId, event.operationId, event.deploymentId, event.agencyId, event.sequence,
    event.fromStatus, event.toStatus, event.actorId, event.occurredAt,
    Buffer.from(event.previousManifestSha256, 'hex'), Buffer.from(event.nextManifestSha256, 'hex'),
    commandSha256, JSON.stringify(eventPayload)]);
}

async function addOperation(client, { operationId, manifest, commandSha256, eventId, signed }) {
  await client.query(`
    INSERT INTO ocs_control.tenant_deployment_operations (
      operation_id, deployment_id, agency_id, command_sha256, event_id, result_payload,
      result_signature, result_key_id, result_sha256, resulting_generation, resulting_status
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  `, [operationId, manifest.deploymentId, manifest.agencyId, commandSha256, eventId,
    signed.payload, signed.signature, signed.keyId, signed.payloadSha256, manifest.generation, manifest.status]);
}

/** Durable registry for a physically separate control-plane database. */
export function createTenantDeploymentControlPlaneRepository({ pool, signManifestBytes, trustedPublicKeys, trustedResourceAttestationKeys = new Map(), trustedResourceAttestationRecoveryKeys = new Map(), resourceAttestationPolicy, runtimeLeasePolicy, activeSigningKeyId } = {}) {
  if (!pool || typeof pool.connect !== 'function' || typeof pool.query !== 'function'
    || typeof signManifestBytes !== 'function' || !(trustedPublicKeys instanceof Map) || trustedPublicKeys.size === 0
    || !(trustedResourceAttestationKeys instanceof Map) || !(trustedResourceAttestationRecoveryKeys instanceof Map)
    || typeof activeSigningKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(activeSigningKeyId)
    || !trustedPublicKeys.has(activeSigningKeyId)) invalid();
  const trustedKeys = new Map(trustedPublicKeys);
  if ([...trustedResourceAttestationKeys].some(([agencyId, keys]) => !uuid.test(agencyId)
    || !(keys instanceof Map) || keys.size === 0)) invalid();
  const trustedAttestationKeys = new Map([...trustedResourceAttestationKeys]
    .map(([agencyId, keys]) => [agencyId.toLowerCase(), new Map(keys)]));
  if ([...trustedResourceAttestationRecoveryKeys].some(([agencyId, keys]) => !uuid.test(agencyId)
    || !(keys instanceof Map) || keys.size === 0)) invalid();
  const trustedRecoveryKeys = new Map([...trustedResourceAttestationRecoveryKeys]
    .map(([agencyId, keys]) => [agencyId.toLowerCase(), new Map(keys)]));
  const attestationPolicy = resourceAttestationPolicy ? parseResourceAttestationPolicy(resourceAttestationPolicy) : null;
  const leasePolicy = runtimeLeasePolicy ? parseRuntimeLeasePolicy(runtimeLeasePolicy) : null;
  const signingKeyId = activeSigningKeyId;

  const api = {
    /** Check a process lease against the active signed deployment and latest durable event. */
    async assertRuntimeLeaseCurrent(lease = {}) {
      validateLeaseIdentity(lease);
      if (!leasePolicy || !Number.isSafeInteger(lease.generation) || lease.generation < 1
        || !Number.isSafeInteger(lease.leaseDurationMs) || lease.leaseDurationMs < 300
        || lease.leaseDurationMs > leasePolicy.maxLeaseDurationMs) return false;
      const agencyId = lease.agencyId.toLowerCase();
      const deploymentId = lease.deploymentId.toLowerCase();
      const workerRuntimeId = lease.workerRuntimeId.toLowerCase();
      const leaseId = lease.leaseId.toLowerCase();
      try {
        return await withPooledTransaction(pool, async (client) => {
          await acquireAgencyRuntimeLeaseSharedLock(client, agencyId);
          await verifyLeaseDeployment(client, {
            agencyId, deploymentId, workerKind: lease.workerKind, workerRuntimeId,
            deploymentGeneration: lease.deploymentGeneration, leaseDurationMs: lease.leaseDurationMs,
          }, trustedKeys, trustedAttestationKeys, attestationPolicy, 'SHARE');
          const latest = await client.query(`
            SELECT lease_id,deployment_id,worker_runtime_id,generation,event_type,expires_at
            FROM ocs_control.tenant_runtime_lease_events
            WHERE agency_id=$1 AND worker_kind=$2 AND worker_runtime_id=$3
            ORDER BY created_at DESC,event_id DESC LIMIT 1
          `, [agencyId, lease.workerKind, workerRuntimeId]);
          const current = latest.rows[0];
          return Boolean(current && current.lease_id === leaseId && Number(current.generation) === lease.generation
            && current.deployment_id === deploymentId
            && current.worker_runtime_id === workerRuntimeId
            && ['acquired', 'renewed'].includes(current.event_type)
            && new Date(current.expires_at).getTime() > leasePolicy.now());
        });
      } catch { return false; }
    },

    async acquireRuntimeLease({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId, leaseDurationMs } = {}) {
      validateLeaseIdentity({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId });
      if (!leasePolicy || !Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 300
        || leaseDurationMs > leasePolicy.maxLeaseDurationMs) invalid();
      agencyId = agencyId.toLowerCase();
      deploymentId = deploymentId.toLowerCase();
      workerRuntimeId = workerRuntimeId.toLowerCase();
      leaseId = leaseId.toLowerCase();
      const commandSha256 = sha256(bytes({ command: 'acquire-runtime-lease', agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId, leaseDurationMs }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await acquireAgencyRuntimeLeaseExclusiveLock(client, agencyId);
        await assertActiveSigningKey(client, signingKeyId);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        await verifyLeaseDeployment(client, { agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseDurationMs }, trustedKeys, trustedAttestationKeys, attestationPolicy);
        const latest = await client.query(`
          SELECT lease_id,generation,event_type,expires_at,
                 GREATEST(0,floor(extract(epoch FROM (expires_at-clock_timestamp()))*1000))::int AS remaining_ms
          FROM ocs_control.tenant_runtime_lease_events
          WHERE agency_id=$1 AND worker_kind=$2 AND worker_runtime_id=$3
          ORDER BY created_at DESC,event_id DESC LIMIT 1 FOR UPDATE
        `, [agencyId, workerKind, workerRuntimeId]);
        if (latest.rows.length) {
          const prior = latest.rows[0];
          const active = ['acquired', 'renewed'].includes(prior.event_type) && Number(prior.remaining_ms) > 0;
          if (active) {
            if (prior.lease_id !== leaseId) invalid();
            return Object.freeze({
              leaseId, agencyId, deploymentId, workerKind, workerRuntimeId,
              deploymentGeneration, generation: Number(prior.generation), leaseDurationMs: Math.min(leaseDurationMs, Number(prior.remaining_ms)),
            });
          }
        }
        const generationResult = await client.query(`
          SELECT COALESCE(max(generation),0)::bigint AS generation
          FROM ocs_control.tenant_runtime_lease_events WHERE lease_id=$1
        `, [leaseId]);
        const generation = Number(generationResult.rows[0]?.generation ?? 0) + 1;
        if (generation !== 1) invalid();
        await client.query(`
          INSERT INTO ocs_control.tenant_runtime_lease_events(
            event_id,lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,
            occurred_at,expires_at,reason_code,command_sha256
          ) VALUES($1,$2,$3,$4,$5,$6,$7,'acquired',clock_timestamp(),clock_timestamp()+($8*interval '1 millisecond'),NULL,$9)
        `, [randomUUID(), leaseId, agencyId, deploymentId, workerKind, workerRuntimeId, generation, leaseDurationMs, commandSha256]);
        return Object.freeze({ leaseId, agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, generation, leaseDurationMs });
      });
    },

    async renewRuntimeLease({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId, generation, leaseDurationMs } = {}) {
      validateLeaseIdentity({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId });
      if (!leasePolicy || !Number.isSafeInteger(generation) || generation < 1
        || !Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 300
        || leaseDurationMs > leasePolicy.maxLeaseDurationMs) invalid();
      agencyId = agencyId.toLowerCase();
      deploymentId = deploymentId.toLowerCase();
      workerRuntimeId = workerRuntimeId.toLowerCase();
      leaseId = leaseId.toLowerCase();
      const commandSha256 = sha256(bytes({ command: 'renew-runtime-lease', agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId, generation, leaseDurationMs }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await acquireAgencyRuntimeLeaseExclusiveLock(client, agencyId);
        await assertActiveSigningKey(client, signingKeyId);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        await verifyLeaseDeployment(client, { agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseDurationMs }, trustedKeys, trustedAttestationKeys, attestationPolicy);
        const latest = await client.query(`
          SELECT lease_id,generation,event_type,expires_at
          FROM ocs_control.tenant_runtime_lease_events
          WHERE agency_id=$1 AND worker_kind=$2 AND worker_runtime_id=$3
          ORDER BY created_at DESC,event_id DESC LIMIT 1 FOR UPDATE
        `, [agencyId, workerKind, workerRuntimeId]);
        const prior = latest.rows[0];
        if (!prior || prior.lease_id !== leaseId || Number(prior.generation) !== generation
          || !['acquired', 'renewed'].includes(prior.event_type) || !(new Date(prior.expires_at).getTime() > leasePolicy.now())) invalid();
        const nextGeneration = generation + 1;
        await client.query(`
          INSERT INTO ocs_control.tenant_runtime_lease_events(
            event_id,lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,
            occurred_at,expires_at,reason_code,command_sha256
          ) VALUES($1,$2,$3,$4,$5,$6,$7,'renewed',clock_timestamp(),clock_timestamp()+($8*interval '1 millisecond'),NULL,$9)
        `, [randomUUID(), leaseId, agencyId, deploymentId, workerKind, workerRuntimeId, nextGeneration, leaseDurationMs, commandSha256]);
        return Object.freeze({ leaseId, agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, generation: nextGeneration, leaseDurationMs });
      });
    },

    async releaseRuntimeLease({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId, generation } = {}) {
      validateLeaseIdentity({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId });
      if (!Number.isSafeInteger(generation) || generation < 1) invalid();
      agencyId = agencyId.toLowerCase();
      deploymentId = deploymentId.toLowerCase();
      workerRuntimeId = workerRuntimeId.toLowerCase();
      leaseId = leaseId.toLowerCase();
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        if (leasePolicy) await acquireAgencyRuntimeLeaseExclusiveLock(client, agencyId);
        const latest = await client.query(`
          SELECT lease_id,deployment_id,generation,event_type FROM ocs_control.tenant_runtime_lease_events
          WHERE agency_id=$1 AND worker_kind=$2 AND worker_runtime_id=$3
          ORDER BY created_at DESC,event_id DESC LIMIT 1 FOR UPDATE
        `, [agencyId, workerKind, workerRuntimeId]);
        const prior = latest.rows[0];
        if (!prior || prior.lease_id !== leaseId || prior.deployment_id !== deploymentId || Number(prior.generation) !== generation
          || !['acquired', 'renewed'].includes(prior.event_type)) return Object.freeze({ released: false });
        const commandSha256 = sha256(bytes({ command: 'release-runtime-lease', agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId, generation }));
        await client.query(`
          INSERT INTO ocs_control.tenant_runtime_lease_events(
            event_id,lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation,event_type,
            occurred_at,expires_at,reason_code,command_sha256
          ) VALUES($1,$2,$3,$4,$5,$6,$7,'released',clock_timestamp(),NULL,'runtime_shutdown',$8)
        `, [randomUUID(), leaseId, agencyId, deploymentId, workerKind, workerRuntimeId, generation + 1, commandSha256]);
        return Object.freeze({ released: true });
      });
    },

    async recordResourceAttestationKeyCompromise({ agencyId, keyId, effectiveAt, recoveryKeyId, operationId, actorId, occurredAt, recoverySignature } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      const normalizedAgencyId = agencyId?.toLowerCase();
      const keyring = trustedRecoveryKeys.get(normalizedAgencyId ?? '');
      const attestationKeys = agencyAttestationKeyring(trustedAttestationKeys, normalizedAgencyId ?? '');
      if (!uuid.test(normalizedAgencyId ?? '') || !attestationKeys?.has(keyId)
        || !(keyring instanceof Map) || !keyring.has(recoveryKeyId)
        || !Buffer.isBuffer(recoverySignature) || recoverySignature.length !== 64) invalid();
      const nowMs = attestationPolicy?.now();
      if (!Number.isFinite(nowMs) || !Number.isFinite(Date.parse(effectiveAt)) || !Number.isFinite(Date.parse(occurredAt))
        || Date.parse(effectiveAt) > nowMs || Date.parse(occurredAt) > nowMs) invalid();
      const challenge = createTenantResourceAttestationKeyIncidentChallenge({
        agencyId: normalizedAgencyId, keyId, effectiveAt, recoveryKeyId, operationId, actorId, occurredAt,
      });
      if (!signatureIsValid(recoveryKeyId, challenge, recoverySignature, keyring)) invalid();
      const commandSha256 = sha256(bytes({ challenge, recoverySignature: recoverySignature.toString('base64') }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await client.query(`
          SELECT operation_id,agency_id,key_id,effective_at,recovery_key_id,actor_id,occurred_at,command_sha256,recovery_signature
          FROM ocs_control.resource_attestation_key_incidents WHERE operation_id=$1 FOR UPDATE
        `, [operationId]);
        if (replay.rows.length) {
          const row = replay.rows[0];
          if (!equalDigest(row.command_sha256, commandSha256)) {
            const error = new Error('Control-plane operation ID was reused for a different command.');
            error.code = 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT';
            throw error;
          }
          if (row.agency_id !== normalizedAgencyId || row.key_id !== keyId || row.recovery_key_id !== recoveryKeyId
            || new Date(row.effective_at).toISOString() !== effectiveAt
            || !signatureIsValid(recoveryKeyId, challenge, row.recovery_signature, keyring)) invalid();
          return Object.freeze({ agencyId: normalizedAgencyId, keyId, effectiveAt, recoveryKeyId, replayed: true });
        }
        if (leasePolicy) await acquireAgencyRuntimeLeaseExclusiveLock(client, normalizedAgencyId);
        const known = await client.query(`
          SELECT EXISTS (
            SELECT 1 FROM ocs_control.resource_attestation_key_events
            WHERE agency_id=$1 AND (next_key_id=$2 OR prior_key_id=$2)
          ) AS known
        `, [normalizedAgencyId, keyId]);
        if (known.rows[0]?.known !== true) invalid();
        const duplicate = await client.query(`
          SELECT operation_id FROM ocs_control.resource_attestation_key_incidents
          WHERE agency_id=$1 AND key_id=$2 FOR UPDATE
        `, [normalizedAgencyId, keyId]);
        if (duplicate.rows.length) invalid();
        await client.query(`
          INSERT INTO ocs_control.resource_attestation_key_incidents(
            event_id,operation_id,agency_id,key_id,effective_at,recovery_key_id,actor_id,occurred_at,
            command_sha256,recovery_signature
          ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        `, [randomUUID(), operationId, normalizedAgencyId, keyId, effectiveAt, recoveryKeyId, actorId,
          occurredAt, commandSha256, recoverySignature]);
        if (leasePolicy) await revokeAgencyRuntimeLeases(client, normalizedAgencyId, commandSha256);
        return Object.freeze({ agencyId: normalizedAgencyId, keyId, effectiveAt, recoveryKeyId, replayed: false });
      });
    },

    async recoverResourceAttestationKey({ agencyId, compromisedKeyId, nextKeyId, recoveryKeyId, expectedGeneration, operationId, actorId, occurredAt, recoverySignature, nextKeyProofSignature } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      const normalizedAgencyId = agencyId?.toLowerCase();
      const recoveryKeyring = trustedRecoveryKeys.get(normalizedAgencyId ?? '');
      const attestationKeyring = agencyAttestationKeyring(trustedAttestationKeys, normalizedAgencyId ?? '');
      if (!uuid.test(normalizedAgencyId ?? '') || !(recoveryKeyring instanceof Map)
        || !recoveryKeyring.has(recoveryKeyId) || !(attestationKeyring instanceof Map)
        || !attestationKeyring.has(compromisedKeyId) || !attestationKeyring.has(nextKeyId)
        || compromisedKeyId === nextKeyId || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1
        || !Buffer.isBuffer(recoverySignature) || recoverySignature.length !== 64
        || !Buffer.isBuffer(nextKeyProofSignature) || nextKeyProofSignature.length !== 64) invalid();
      const challenge = createTenantResourceAttestationKeyRecoveryChallenge({
        agencyId: normalizedAgencyId, compromisedKeyId, nextKeyId, recoveryKeyId,
        expectedGeneration, operationId, actorId, occurredAt,
      });
      if (!signatureIsValid(recoveryKeyId, challenge, recoverySignature, recoveryKeyring)
        || !signatureIsValid(nextKeyId, challenge, nextKeyProofSignature, attestationKeyring)) invalid();
      const commandSha256 = sha256(bytes({
        challenge, recoverySignature: recoverySignature.toString('base64'),
        nextKeyProofSignature: nextKeyProofSignature.toString('base64'),
      }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await client.query(`
          SELECT operation_id,agency_id,generation,prior_key_id,next_key_id,authorization_key_id,actor_id,occurred_at,
                 command_sha256,authorization_signature,next_key_proof_signature
          FROM ocs_control.resource_attestation_key_events WHERE operation_id=$1 FOR UPDATE
        `, [operationId]);
        if (replay.rows.length) {
          const row = replay.rows[0];
          if (!equalDigest(row.command_sha256, commandSha256)) {
            const error = new Error('Control-plane operation ID was reused for a different command.');
            error.code = 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT';
            throw error;
          }
          if (row.agency_id !== normalizedAgencyId || row.prior_key_id !== compromisedKeyId
            || row.next_key_id !== nextKeyId || row.authorization_key_id !== recoveryKeyId
            || Number(row.generation) !== expectedGeneration + 1
            || !signatureIsValid(recoveryKeyId, challenge, row.authorization_signature, recoveryKeyring)
            || !signatureIsValid(nextKeyId, challenge, row.next_key_proof_signature, attestationKeyring)) invalid();
          return Object.freeze({ agencyId: normalizedAgencyId, activeKeyId: nextKeyId, generation: Number(row.generation), replayed: true });
        }
        const incident = await client.query(`
          SELECT effective_at,recovery_key_id FROM ocs_control.resource_attestation_key_incidents
          WHERE agency_id=$1 AND key_id=$2 FOR UPDATE
        `, [normalizedAgencyId, compromisedKeyId]);
        if (incident.rows.length !== 1 || incident.rows[0].recovery_key_id !== recoveryKeyId) invalid();
        const state = await client.query(`
          SELECT active_key_id,generation FROM ocs_control.resource_attestation_key_state
          WHERE agency_id=$1 FOR UPDATE
        `, [normalizedAgencyId]);
        if (state.rows.length !== 1 || state.rows[0].active_key_id !== compromisedKeyId
          || Number(state.rows[0].generation) !== expectedGeneration) invalid();
        const previouslyUsed = await client.query(`
          SELECT EXISTS (
            SELECT 1 FROM ocs_control.resource_attestation_key_events
            WHERE agency_id=$1 AND (next_key_id=$2 OR prior_key_id=$2)
          ) OR EXISTS (
            SELECT 1 FROM ocs_control.resource_attestation_key_incidents WHERE agency_id=$1 AND key_id=$2
          ) AS used
        `, [normalizedAgencyId, nextKeyId]);
        if (previouslyUsed.rows[0]?.used !== false) invalid();
        const generation = expectedGeneration + 1;
        const updated = await client.query(`
          UPDATE ocs_control.resource_attestation_key_state SET active_key_id=$1,generation=$2,updated_at=now()
          WHERE agency_id=$3 AND active_key_id=$4 AND generation=$5 RETURNING active_key_id,generation
        `, [nextKeyId, generation, normalizedAgencyId, compromisedKeyId, expectedGeneration]);
        if (updated.rowCount !== 1 || updated.rows[0]?.active_key_id !== nextKeyId
          || Number(updated.rows[0]?.generation) !== generation) invalid();
        await client.query(`
          INSERT INTO ocs_control.resource_attestation_key_events(
            event_id,operation_id,agency_id,generation,prior_key_id,next_key_id,authorization_key_id,
            actor_id,occurred_at,command_sha256,authorization_signature,next_key_proof_signature
          ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [randomUUID(), operationId, normalizedAgencyId, generation, compromisedKeyId, nextKeyId, recoveryKeyId,
          actorId, occurredAt, commandSha256, recoverySignature, nextKeyProofSignature]);
        return Object.freeze({ agencyId: normalizedAgencyId, activeKeyId: nextKeyId, generation, replayed: false });
      });
    },

    async rotateResourceAttestationKey({ agencyId, priorKeyId, nextKeyId, expectedGeneration, operationId, actorId, occurredAt, authorizationSignature, nextKeyProofSignature } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      const normalizedAgencyId = agencyId?.toLowerCase();
      const keyring = agencyAttestationKeyring(trustedAttestationKeys, normalizedAgencyId ?? '');
      if (!uuid.test(normalizedAgencyId ?? '') || typeof priorKeyId !== 'string'
        || typeof nextKeyId !== 'string' || priorKeyId === nextKeyId || !keyring?.has(priorKeyId) || !keyring.has(nextKeyId)
        || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1
        || !Buffer.isBuffer(authorizationSignature) || authorizationSignature.length !== 64
        || !Buffer.isBuffer(nextKeyProofSignature) || nextKeyProofSignature.length !== 64) invalid();
      const challenge = createTenantResourceAttestationKeyRotationChallenge({
        agencyId: normalizedAgencyId, priorKeyId, nextKeyId, expectedGeneration, operationId, actorId, occurredAt,
      });
      if (!signatureIsValid(priorKeyId, challenge, authorizationSignature, keyring)
        || !signatureIsValid(nextKeyId, challenge, nextKeyProofSignature, keyring)) invalid();
      const commandSha256 = sha256(bytes({
        challenge, authorizationSignature: authorizationSignature.toString('base64'),
        nextKeyProofSignature: nextKeyProofSignature.toString('base64'),
      }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await client.query(`
          SELECT operation_id,agency_id,generation,prior_key_id,next_key_id,authorization_key_id,actor_id,occurred_at,
                 command_sha256,authorization_signature,next_key_proof_signature
          FROM ocs_control.resource_attestation_key_events WHERE operation_id=$1 FOR UPDATE
        `, [operationId]);
        if (replay.rows.length) {
          const row = replay.rows[0];
          if (!equalDigest(row.command_sha256, commandSha256)) {
            const error = new Error('Control-plane operation ID was reused for a different command.');
            error.code = 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT';
            throw error;
          }
          const replayChallenge = resourceAttestationKeyChallenge({
            command: 'rotate', agencyId: row.agency_id, priorKeyId: row.prior_key_id, nextKeyId: row.next_key_id,
            expectedGeneration: Number(row.generation) - 1, nextGeneration: Number(row.generation),
            operationId: row.operation_id, actorId: row.actor_id, occurredAt: new Date(row.occurred_at).toISOString(),
          });
          if (row.agency_id !== normalizedAgencyId || row.prior_key_id !== priorKeyId || row.next_key_id !== nextKeyId
            || Number(row.generation) !== expectedGeneration + 1
            || row.authorization_key_id !== priorKeyId
            || !signatureIsValid(priorKeyId, replayChallenge, row.authorization_signature, keyring)
            || !signatureIsValid(nextKeyId, replayChallenge, row.next_key_proof_signature, keyring)) invalid();
          return Object.freeze({ agencyId: normalizedAgencyId, activeKeyId: nextKeyId, generation: Number(row.generation), replayed: true });
        }
        const state = await client.query(`
          SELECT active_key_id,generation FROM ocs_control.resource_attestation_key_state
          WHERE agency_id=$1 FOR UPDATE
        `, [normalizedAgencyId]);
        if (state.rows.length !== 1 || state.rows[0].active_key_id !== priorKeyId
          || Number(state.rows[0].generation) !== expectedGeneration) invalid();
        const generation = expectedGeneration + 1;
        const updated = await client.query(`
          UPDATE ocs_control.resource_attestation_key_state SET active_key_id=$1,generation=$2,updated_at=now()
          WHERE agency_id=$3 AND active_key_id=$4 AND generation=$5 RETURNING active_key_id,generation
        `, [nextKeyId, generation, normalizedAgencyId, priorKeyId, expectedGeneration]);
        if (updated.rowCount !== 1 || updated.rows[0]?.active_key_id !== nextKeyId
          || Number(updated.rows[0]?.generation) !== generation) invalid();
        await client.query(`
          INSERT INTO ocs_control.resource_attestation_key_events(event_id,operation_id,agency_id,generation,prior_key_id,next_key_id,authorization_key_id,actor_id,occurred_at,command_sha256,authorization_signature,next_key_proof_signature)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [randomUUID(), operationId, normalizedAgencyId, generation, priorKeyId, nextKeyId, priorKeyId,
          actorId, occurredAt, commandSha256, authorizationSignature, nextKeyProofSignature]);
        return Object.freeze({ agencyId: normalizedAgencyId, activeKeyId: nextKeyId, generation, replayed: false });
      });
    },

    async rotateSigningKey({ nextSigningKeyId, expectedGeneration, operationId, actorId, occurredAt, authorizationSignature, nextKeyProofSignature } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      if (typeof nextSigningKeyId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(nextSigningKeyId)
        || nextSigningKeyId === signingKeyId || !trustedKeys.has(nextSigningKeyId)
        || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1
        || !Buffer.isBuffer(authorizationSignature) || authorizationSignature.length !== 64
        || !Buffer.isBuffer(nextKeyProofSignature) || nextKeyProofSignature.length !== 64) invalid();
      const challenge = createTenantSigningKeyRotationChallenge({
        priorKeyId: signingKeyId, nextKeyId: nextSigningKeyId, expectedGeneration, operationId, actorId, occurredAt,
      });
      if (!signatureIsValid(signingKeyId, challenge, authorizationSignature, trustedKeys)
        || !signatureIsValid(nextSigningKeyId, challenge, nextKeyProofSignature, trustedKeys)) invalid();
      const commandSha256 = sha256(bytes({ challenge, authorizationSignature: authorizationSignature.toString('base64'), nextKeyProofSignature: nextKeyProofSignature.toString('base64') }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await readSigningKeyRotation(client, operationId, commandSha256, trustedKeys);
        if (replay) return replay;
        const state = await client.query('SELECT active_key_id,generation FROM ocs_control.signing_key_state WHERE singleton=true FOR UPDATE');
        if (state.rows.length !== 1 || state.rows[0].active_key_id !== signingKeyId
          || Number(state.rows[0].generation) !== expectedGeneration) invalid();
        const generation = expectedGeneration + 1;
        const updated = await client.query(`
          UPDATE ocs_control.signing_key_state SET active_key_id=$1,generation=$2,updated_at=now()
          WHERE singleton=true AND active_key_id=$3 AND generation=$4 RETURNING active_key_id,generation
        `, [nextSigningKeyId, generation, signingKeyId, expectedGeneration]);
        if (updated.rowCount !== 1 || updated.rows[0]?.active_key_id !== nextSigningKeyId
          || Number(updated.rows[0]?.generation) !== generation) invalid();
        await client.query(`
          INSERT INTO ocs_control.signing_key_events(event_id,operation_id,generation,prior_key_id,next_key_id,actor_id,occurred_at,command_sha256,authorization_signature,next_key_proof_signature)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        `, [randomUUID(), operationId, generation, signingKeyId, nextSigningKeyId, actorId, occurredAt,
          commandSha256, authorizationSignature, nextKeyProofSignature]);
        return Object.freeze({ activeSigningKeyId: nextSigningKeyId, generation, replayed: false });
      });
    },

    async createDraft({ manifest: input, operationId, actorId, occurredAt } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      const manifest = parseTenantDeploymentManifest(input);
      if (manifest.status !== 'draft' || manifest.generation !== 1) invalid();
      const commandSha256 = sha256(bytes({ command: 'create-draft', manifest, operationId, actorId, occurredAt }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertActiveSigningKey(client, signingKeyId);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await readPriorOperation(client, operationId, commandSha256, trustedKeys);
        if (replay) return replay;
        const inventory = await readInventory(client, trustedKeys);
        assertTenantDeploymentInventory([...inventory, manifest]);
        const signed = await signManifest(manifest, { signManifestBytes, trustedPublicKeys: trustedKeys, activeSigningKeyId: signingKeyId });
        const eventId = randomUUID();
        const event = Object.freeze({
          operationId: operationId.toLowerCase(), deploymentId: manifest.deploymentId, agencyId: manifest.agencyId,
          sequence: 1, fromStatus: 'unregistered', toStatus: 'draft', actorId, occurredAt,
          previousManifestSha256: sha256(Buffer.alloc(0)).toString('hex'),
          nextManifestSha256: signed.payloadSha256.toString('hex'),
        });
        await client.query(`
          INSERT INTO ocs_control.tenant_deployments (
            deployment_id, agency_id, generation, status, runtime_id, public_origin, release_id,
            manifest_payload, manifest_signature, manifest_key_id, manifest_sha256
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        `, [manifest.deploymentId, manifest.agencyId, manifest.generation, manifest.status,
          manifest.runtimeId, manifest.publicOrigin, manifest.releaseId,
          signed.payload, signed.signature, signed.keyId, signed.payloadSha256]);
        await addResourceBindings(client, manifest);
        await addEvent(client, { eventId, event, commandSha256, eventPayload: event });
        await addOperation(client, { operationId, manifest, commandSha256, eventId, signed });
        return Object.freeze({ manifest, envelope: Object.freeze({ payload: signed.payload, signature: signed.signature, keyId: signed.keyId }), eventId, replayed: false });
      });
    },

    async transition({ deploymentId, nextStatus, expectedGeneration, operationId, actorId, occurredAt, resourceAttestation } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      if (!uuid.test(deploymentId ?? '') || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1
        || typeof nextStatus !== 'string') invalid();
      if ((nextStatus === 'provisioned' && !resourceAttestation)
        || (nextStatus !== 'provisioned' && nextStatus !== 'active' && resourceAttestation)) invalid();
      const serializedAttestation = resourceAttestation ? serializeResourceReadinessAttestation(resourceAttestation) : null;
      const commandSha256 = sha256(bytes({ command: 'transition', deploymentId: deploymentId.toLowerCase(), nextStatus, expectedGeneration, operationId, actorId, occurredAt, resourceAttestation: serializedAttestation }));
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertActiveSigningKey(client, signingKeyId);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await readPriorOperation(client, operationId, commandSha256, trustedKeys);
        if (replay) return replay;
        const agency = await client.query(`
          SELECT agency_id FROM ocs_control.tenant_deployments WHERE deployment_id=$1
        `, [deploymentId]);
        if (!agency.rows[0]) invalid();
        if (leasePolicy) await acquireAgencyRuntimeLeaseExclusiveLock(client, agency.rows[0].agency_id);
        const selected = await client.query(`
          SELECT deployment_id, agency_id, generation, status, runtime_id, public_origin, release_id,
                 manifest_payload, manifest_signature, manifest_key_id, manifest_sha256
          FROM ocs_control.tenant_deployments WHERE deployment_id=$1 FOR UPDATE
        `, [deploymentId]);
        const row = selected.rows[0];
        if (!row) invalid();
        const current = verifyStoredEnvelope(row, trustedKeys).manifest;
        if (current.deploymentId !== deploymentId.toLowerCase() || current.agencyId !== row.agency_id.toLowerCase()
          || current.generation !== Number(row.generation) || current.status !== row.status
          || current.runtimeId !== row.runtime_id.toLowerCase() || current.publicOrigin !== row.public_origin
          || current.releaseId !== row.release_id) invalid();
        if (current.generation !== expectedGeneration) conflict('CONTROL_PLANE_STALE_GENERATION');
        if (!canTransitionTenantDeployment(current.status, nextStatus)) conflict();
        const compromiseCutoff = await client.query(`
          SELECT max(effective_at) AS effective_at FROM ocs_control.resource_attestation_key_incidents WHERE agency_id=$1
        `, [current.agencyId]);
        const recoveryReactivation = nextStatus === 'active' && compromiseCutoff.rows[0]?.effective_at != null;
        if (nextStatus === 'active' && recoveryReactivation !== Boolean(resourceAttestation)) invalid();
        const transition = applyTenantDeploymentTransition({ manifest: current, nextStatus, expectedGeneration, operationId, actorId, occurredAt });
        const verifiedAttestation = nextStatus === 'provisioned' || recoveryReactivation
          ? await verifyResourceReadinessAttestation(client, resourceAttestation, transition.manifest, trustedAttestationKeys, attestationPolicy)
          : null;
        if (verifiedAttestation && recoveryReactivation) {
          const decoded = JSON.parse(Buffer.from(verifiedAttestation.payload, 'base64').toString('utf8'));
          if (Date.parse(decoded.checkedAt) < Date.parse(compromiseCutoff.rows[0].effective_at)) invalid();
        }
        const inventory = await readInventory(client, trustedKeys);
        assertTenantDeploymentInventory([...inventory.filter((item) => item.deploymentId !== current.deploymentId), transition.manifest]);
        const signed = await signManifest(transition.manifest, { signManifestBytes, trustedPublicKeys: trustedKeys, activeSigningKeyId: signingKeyId });
        const updated = await client.query(`
          UPDATE ocs_control.tenant_deployments
          SET generation=$2,status=$3,runtime_id=$4,public_origin=$5,release_id=$6,
              manifest_payload=$7,manifest_signature=$8,manifest_key_id=$9,manifest_sha256=$10,updated_at=now()
          WHERE deployment_id=$1 AND generation=$11 AND status=$12 RETURNING deployment_id
        `, [current.deploymentId, transition.manifest.generation, transition.manifest.status,
          transition.manifest.runtimeId, transition.manifest.publicOrigin, transition.manifest.releaseId,
          signed.payload, signed.signature, signed.keyId, signed.payloadSha256, expectedGeneration, current.status]);
        if (updated.rowCount !== 1) conflict('CONTROL_PLANE_STALE_GENERATION');
        if (leasePolicy && current.status === 'active' && transition.manifest.status !== 'active') {
          await revokeDeploymentRuntimeLeases(client, current.agencyId, current.deploymentId, commandSha256, 'deployment_inactive');
        }
        const eventId = randomUUID();
        await addEvent(client, {
          eventId, event: transition.event, commandSha256,
          eventPayload: verifiedAttestation ? { ...transition.event, resourceAttestation: verifiedAttestation } : transition.event,
        });
        await addOperation(client, { operationId, manifest: transition.manifest, commandSha256, eventId, signed });
        return Object.freeze({
          manifest: transition.manifest,
          envelope: Object.freeze({ payload: signed.payload, signature: signed.signature, keyId: signed.keyId }),
          eventId, replayed: false,
        });
      });
    },

    /** Atomically activates one provisioned dedicated runtime and drains the agency's prior active runtime. */
    async promote({ agencyId, deploymentId, expectedGeneration, priorDeploymentId, priorExpectedGeneration, nextDeploymentStatus = 'provisioned', operationId, actorId, occurredAt, resourceAttestation } = {}) {
      validateCommand({ operationId, actorId, occurredAt });
      operationId = operationId.toLowerCase();
      if (!uuid.test(agencyId ?? '') || !uuid.test(deploymentId ?? '') || !uuid.test(priorDeploymentId ?? '')
        || deploymentId.toLowerCase() === priorDeploymentId.toLowerCase()
        || !Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1
        || !Number.isSafeInteger(priorExpectedGeneration) || priorExpectedGeneration < 1) invalid();
      const commandSha256 = sha256(bytes({
        command: nextDeploymentStatus === 'draining' ? 'rollback-promotion' : 'promote',
        agencyId: agencyId.toLowerCase(), deploymentId: deploymentId.toLowerCase(),
        expectedGeneration, nextDeploymentStatus, priorDeploymentId: priorDeploymentId.toLowerCase(), priorExpectedGeneration,
        operationId, actorId, occurredAt,
        resourceAttestation: resourceAttestation ? serializeResourceReadinessAttestation(resourceAttestation) : null,
      }));
      if (!resourceAttestation) invalid();
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        await assertActiveSigningKey(client, signingKeyId);
        await assertDurableSigningKeyTrustCoverage(client, trustedKeys, trustedAttestationKeys, trustedRecoveryKeys);
        const replay = await readPriorOperation(client, operationId, commandSha256, trustedKeys);
        if (replay) return replay;
        if (leasePolicy) await acquireAgencyRuntimeLeaseExclusiveLock(client, agencyId.toLowerCase());
        const selected = await client.query(`
          SELECT deployment_id, agency_id, generation, status, runtime_id, public_origin, release_id,
                 manifest_payload, manifest_signature, manifest_key_id, manifest_sha256
          FROM ocs_control.tenant_deployments
          WHERE deployment_id = ANY($1::uuid[]) ORDER BY deployment_id FOR UPDATE
        `, [[deploymentId.toLowerCase(), priorDeploymentId.toLowerCase()]]);
        if (selected.rows.length !== 2) invalid();
        const rows = new Map(selected.rows.map((row) => [row.deployment_id, row]));
        const candidateRow = rows.get(deploymentId.toLowerCase());
        const priorRow = rows.get(priorDeploymentId.toLowerCase());
        const candidate = verifyStoredEnvelope(candidateRow, trustedKeys).manifest;
        const prior = verifyStoredEnvelope(priorRow, trustedKeys).manifest;
        for (const [manifest, row] of [[candidate, candidateRow], [prior, priorRow]]) {
          if (manifest.deploymentId !== row.deployment_id || manifest.agencyId !== row.agency_id.toLowerCase()
            || manifest.generation !== Number(row.generation) || manifest.status !== row.status
            || manifest.runtimeId !== row.runtime_id.toLowerCase() || manifest.publicOrigin !== row.public_origin
            || manifest.releaseId !== row.release_id) invalid();
        }
        if (candidate.generation !== expectedGeneration || prior.generation !== priorExpectedGeneration) {
          conflict('CONTROL_PLANE_STALE_GENERATION');
        }
        if (candidate.agencyId !== agencyId.toLowerCase() || prior.agencyId !== candidate.agencyId) invalid();
        if (!['provisioned', 'draining'].includes(candidate.status) || candidate.status !== nextDeploymentStatus
          || prior.status !== 'active' || !canTransitionTenantDeployment(candidate.status, 'active')
          || !canTransitionTenantDeployment(prior.status, 'draining')) conflict();
        if (nextDeploymentStatus === 'draining') {
          await assertImmediateRollbackPredecessor(client, { active: prior, draining: candidate, agencyId: candidate.agencyId });
        }
        const promoted = applyTenantDeploymentTransition({
          manifest: candidate, nextStatus: 'active', expectedGeneration, operationId, actorId, occurredAt,
        });
        const verifiedAttestation = await verifyResourceReadinessAttestation(client, resourceAttestation, promoted.manifest, trustedAttestationKeys, attestationPolicy);
        const drained = applyTenantDeploymentTransition({
          manifest: prior, nextStatus: 'draining', expectedGeneration: priorExpectedGeneration, operationId, actorId, occurredAt,
        });
        const inventory = await readInventory(client, trustedKeys);
        assertTenantDeploymentInventory([
          ...inventory.filter((item) => item.deploymentId !== candidate.deploymentId && item.deploymentId !== prior.deploymentId),
          promoted.manifest, drained.manifest,
        ]);
        const [promotedSigned, drainedSigned] = await Promise.all([
          signManifest(promoted.manifest, { signManifestBytes, trustedPublicKeys: trustedKeys, activeSigningKeyId: signingKeyId }),
          signManifest(drained.manifest, { signManifestBytes, trustedPublicKeys: trustedKeys, activeSigningKeyId: signingKeyId }),
        ]);
        const update = async (current, next, signed, expected) => {
          const result = await client.query(`
            UPDATE ocs_control.tenant_deployments
            SET generation=$2,status=$3,runtime_id=$4,public_origin=$5,release_id=$6,
                manifest_payload=$7,manifest_signature=$8,manifest_key_id=$9,manifest_sha256=$10,updated_at=now()
            WHERE deployment_id=$1 AND generation=$11 AND status=$12 RETURNING deployment_id
          `, [current.deploymentId, next.generation, next.status, next.runtimeId, next.publicOrigin,
            next.releaseId, signed.payload, signed.signature, signed.keyId, signed.payloadSha256,
            expected, current.status]);
          if (result.rowCount !== 1) invalid();
        };
        await update(prior, drained.manifest, drainedSigned, priorExpectedGeneration);
        await update(candidate, promoted.manifest, promotedSigned, expectedGeneration);
        await revokeDeploymentRuntimeLeases(client, prior.agencyId, prior.deploymentId, commandSha256);
        const promotedEventId = randomUUID();
        const drainedEventId = randomUUID();
        const eventPayload = Object.freeze({
          type: nextDeploymentStatus === 'draining' ? 'atomic-dedicated-runtime-rollback' : 'atomic-dedicated-runtime-promotion',
          operationId, promoted: promoted.event, drained: drained.event, resourceAttestation: verifiedAttestation,
        });
        await addEvent(client, { eventId: promotedEventId, event: promoted.event, commandSha256, eventPayload });
        await addEvent(client, { eventId: drainedEventId, event: drained.event, commandSha256, eventPayload });
        await addOperation(client, { operationId, manifest: promoted.manifest, commandSha256, eventId: promotedEventId, signed: promotedSigned });
        return Object.freeze({
          manifest: promoted.manifest, priorManifest: drained.manifest,
          envelope: Object.freeze({ payload: promotedSigned.payload, signature: promotedSigned.signature, keyId: promotedSigned.keyId }),
          eventId: promotedEventId, priorEventId: drainedEventId, replayed: false,
        });
      });
    },

    /** Restore the previous draining deployment while draining the currently active runtime atomically. */
    async rollbackPromotion(input = {}) {
      return api.promote({ ...input, nextDeploymentStatus: 'draining' });
    },

    /** Read-only inventory of signed records that still reference each key ID. */
    async readSigningKeyUsage() {
      const [state, usage] = await Promise.all([
        pool.query('SELECT active_key_id,generation FROM ocs_control.signing_key_state WHERE singleton=true'),
        pool.query(signingKeyUsageSql),
      ]);
      if (state.rows.length !== 1 || !Array.isArray(usage.rows)) invalid();
      const keys = usage.rows.map((row) => Object.freeze({
        keyId: row.key_id,
        active: row.key_id === state.rows[0].active_key_id,
        manifests: Number(row.manifests),
        operations: Number(row.operations),
        lifecycleEvents: Number(row.lifecycle_events),
      }));
      return Object.freeze({
        activeKeyId: state.rows[0].active_key_id,
        generation: Number(state.rows[0].generation),
        keys: Object.freeze(keys),
      });
    },

    async readResourceAttestationKeyUsage() {
      const [states, references, incidents] = await Promise.all([
        pool.query('SELECT agency_id,active_key_id,generation FROM ocs_control.resource_attestation_key_state ORDER BY agency_id'),
        pool.query(resourceAttestationKeyUsageSql),
        pool.query(resourceAttestationKeyIncidentsSql),
      ]);
      if (!Array.isArray(states.rows) || !Array.isArray(references.rows) || !Array.isArray(incidents.rows)) invalid();
      const agencies = new Map();
      const getAgency = (agencyId) => {
        const normalizedAgencyId = agencyId.toLowerCase();
        const item = agencies.get(normalizedAgencyId) ?? { agencyId: normalizedAgencyId, activeKeyId: null, generation: null, keyCounts: new Map(), incidents: [] };
        agencies.set(normalizedAgencyId, item);
        return item;
      };
      for (const row of states.rows) {
        const item = getAgency(row.agency_id);
        item.activeKeyId = row.active_key_id;
        item.generation = Number(row.generation);
        item.keyCounts.set(row.active_key_id, { lifecycleEvents: 0, readinessEvents: 0 });
      }
      for (const row of references.rows) {
        const item = getAgency(row.agency_id);
        const counts = item.keyCounts.get(row.key_id) ?? { lifecycleEvents: 0, readinessEvents: 0 };
        counts.lifecycleEvents += Number(row.lifecycle_events);
        counts.readinessEvents += Number(row.readiness_events);
        item.keyCounts.set(row.key_id, counts);
      }
      for (const row of incidents.rows) {
        getAgency(row.agency_id).incidents.push(Object.freeze({
          keyId: row.key_id, effectiveAt: new Date(row.effective_at).toISOString(),
          recoveryKeyId: row.recovery_key_id, actorId: row.actor_id,
          occurredAt: new Date(row.occurred_at).toISOString(),
        }));
      }
      const result = [...agencies.values()].sort((a, b) => a.agencyId.localeCompare(b.agencyId)).map((item) => Object.freeze({
        agencyId: item.agencyId,
        activeKeyId: item.activeKeyId,
        generation: item.generation,
        keys: Object.freeze([...item.keyCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([keyId, counts]) => Object.freeze({
          keyId, active: keyId === item.activeKeyId, ...counts,
        }))),
        incidents: Object.freeze(item.incidents.sort((a, b) => a.keyId.localeCompare(b.keyId))),
      }));
      return Object.freeze({ agencies: Object.freeze(result) });
    },

    /** Verifies a restore-target lease against the agency's active deployment and lifecycle-managed key. */
    async verifyBackupRestoreTargetLeaseAttestation({ attestation, scope, leaseId, generation, leaseDurationMs } = {}) {
      if (!scope || typeof scope !== 'object' || Array.isArray(scope)
        || Object.keys(scope).sort().join(',') !== 'agencyId,databaseResourceId,deploymentId'
        || !uuid.test(scope.agencyId ?? '') || !uuid.test(scope.deploymentId ?? '')
        || typeof scope.databaseResourceId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(scope.databaseResourceId)) invalid();
      const normalizedScope = Object.freeze({ ...scope, agencyId: scope.agencyId.toLowerCase(), deploymentId: scope.deploymentId.toLowerCase() });
      const keyring = agencyAttestationKeyring(trustedAttestationKeys, normalizedScope.agencyId);
      if (!attestationPolicy || !(keyring instanceof Map)) invalid();
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        const rows = await client.query(`
          SELECT manifest_payload,manifest_signature,manifest_key_id,manifest_sha256
          FROM ocs_control.tenant_deployments
          WHERE agency_id=$1 AND deployment_id=$2 AND status='active' FOR UPDATE
        `, [normalizedScope.agencyId, normalizedScope.deploymentId]);
        if (rows.rows.length !== 1) invalid();
        const verified = verifyStoredEnvelope(rows.rows[0], trustedKeys);
        if (verified.manifest.agencyId !== normalizedScope.agencyId
          || verified.manifest.deploymentId !== normalizedScope.deploymentId
          || verified.manifest.resourceBindings.database !== normalizedScope.databaseResourceId) invalid();
        const result = assertBackupRestoreTargetLeaseAttestation({
          attestation, scope: normalizedScope, leaseId, generation, leaseDurationMs,
          trustedProviderKeys: new Map([[normalizedScope.agencyId, keyring]]),
          now: attestationPolicy.now, maxAgeMs: Math.min(attestationPolicy.maxAgeMs, leaseDurationMs),
        });
        const active = await client.query(`
          SELECT active_key_id FROM ocs_control.resource_attestation_key_state WHERE agency_id=$1 FOR UPDATE
        `, [normalizedScope.agencyId]);
        if (active.rows.length !== 1 || active.rows[0].active_key_id !== result.providerKeyId) invalid();
        const incident = await client.query(`
          SELECT effective_at FROM ocs_control.resource_attestation_key_incidents WHERE agency_id=$1 AND key_id=$2
        `, [normalizedScope.agencyId, result.providerKeyId]);
        if (incident.rows.length && Date.parse(result.issuedAt) >= Date.parse(incident.rows[0].effective_at)) invalid();
        await assertDeploymentRecoveryReadiness(client, verified.manifest, trustedAttestationKeys, attestationPolicy);
        return result;
      });
    },

    /** Adapter consumed by API/worker startup; returns only active authenticated manifests. */
    async readDeployment({ agencyId, runtimeId, workerKind, workerRuntimeId } = {}) {
      if (!uuid.test(agencyId ?? '')) invalid();
      return withPooledTransaction(pool, async (client) => {
        await acquireInventoryLock(client);
        const result = await client.query(`
          SELECT manifest_payload, manifest_signature, manifest_key_id, manifest_sha256
          FROM ocs_control.tenant_deployments WHERE agency_id=$1 AND status='active'
        `, [agencyId.toLowerCase()]);
        if (result.rows.length !== 1) invalid();
        const row = result.rows[0];
        const verified = verifyStoredEnvelope(row, trustedKeys);
        if (runtimeId) assertRuntimeMatchesTenantDeployment({
          manifest: verified.manifest, agencyId, publicOrigin: verified.manifest.publicOrigin,
          runtimeId, releaseId: verified.manifest.releaseId,
        });
        else assertVerifiedTenantWorkerMatches({
          verified, agencyId, publicOrigin: verified.manifest.publicOrigin,
          workerKind, workerRuntimeId, releaseId: verified.manifest.releaseId,
        });
        await assertDeploymentRecoveryReadiness(client, verified.manifest, trustedAttestationKeys, attestationPolicy);
        return Object.freeze({ payload: Buffer.from(row.manifest_payload), signature: Buffer.from(row.manifest_signature), keyId: row.manifest_key_id });
      });
    },

    /** Read every authenticated lifecycle record for the dedicated platform administration surface. */
    async readTenantDeploymentInventory() {
      return withPooledTransaction(pool, async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const manifests = await readInventory(client, trustedKeys, { lock: false });
        assertTenantDeploymentInventory(manifests);
        return Object.freeze({ deployments: Object.freeze(manifests) });
      });
    },

    /** Read and authenticate a stable active-deployment inventory without locking or mutating control-plane rows. */
    async readActiveDeploymentInventory({ backupRestoreTargetProviderRegistry, runtimeBinding, includeWorkerLeaseCoverage = false } = {}) {
      return withPooledTransaction(pool, async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const manifests = await readInventory(client, trustedKeys, { lock: false });
        const inventory = assertTenantDeploymentInventory(manifests);
        const activeManifests = manifests.filter(({ status }) => status === 'active');
        const activeAgencyIds = [...new Set(activeManifests.map(({ agencyId }) => agencyId))];
        const backupRestoreTargetProviderCoverage = backupRestoreTargetProviderRegistry
          ? evaluateBackupRestoreTargetProviderCoverage({ activeAgencyIds, registry: backupRestoreTargetProviderRegistry })
          : undefined;
        let runtimeBindingStatus;
        if (runtimeBinding !== undefined) {
          const expectedKeys = 'agencyId,apiRuntimeLeasePolicy,deploymentGeneration,publicOrigin,releaseId,runtimeId';
          if (!runtimeBinding || typeof runtimeBinding !== 'object' || Array.isArray(runtimeBinding)
            || Object.keys(runtimeBinding).sort().join(',') !== expectedKeys
            || !uuid.test(runtimeBinding.agencyId ?? '') || !uuid.test(runtimeBinding.runtimeId ?? '')
            || !Number.isSafeInteger(runtimeBinding.deploymentGeneration) || runtimeBinding.deploymentGeneration < 1
            || typeof runtimeBinding.publicOrigin !== 'string' || typeof runtimeBinding.releaseId !== 'string'
            || !runtimeBinding.apiRuntimeLeasePolicy || typeof runtimeBinding.apiRuntimeLeasePolicy !== 'object'
            || !Number.isSafeInteger(runtimeBinding.apiRuntimeLeasePolicy.ttlMs)
            || !Number.isSafeInteger(runtimeBinding.apiRuntimeLeasePolicy.heartbeatMs)) invalid();
          const candidate = activeManifests.find(({ agencyId }) => agencyId === runtimeBinding.agencyId.toLowerCase());
          runtimeBindingStatus = 'not_found';
          if (candidate) {
            try {
              assertRuntimeMatchesTenantDeployment({
                manifest: candidate, agencyId: runtimeBinding.agencyId, publicOrigin: runtimeBinding.publicOrigin,
                runtimeId: runtimeBinding.runtimeId, releaseId: runtimeBinding.releaseId,
              });
              const leasePolicy = candidate.apiRuntimeLeasePolicy;
              runtimeBindingStatus = (candidate.schemaVersion >= 4 && candidate.schemaVersion <= 7)
                && candidate.generation === runtimeBinding.deploymentGeneration
                && leasePolicy?.ttlMs === runtimeBinding.apiRuntimeLeasePolicy.ttlMs
                && leasePolicy?.heartbeatMs === runtimeBinding.apiRuntimeLeasePolicy.heartbeatMs
                ? 'verified' : 'mismatch';
            } catch {
              runtimeBindingStatus = 'mismatch';
            }
          }
        }
        let workerLeaseCoverage;
        if (includeWorkerLeaseCoverage === true) {
          const expected = new Map();
          for (const manifest of activeManifests) for (const [field, workerRuntimeId] of Object.entries(manifest.workerRuntimeIds)) {
            const workerKind = Object.entries(workerManifestFields).find(([, value]) => value === field)?.[0];
            const policy = manifest.workerLeasePolicies?.[field];
            if (!workerKind || !policy) invalid();
            expected.set(`${manifest.agencyId}:${workerKind}:${workerRuntimeId}`, {
              deploymentId: manifest.deploymentId, ttlMs: policy.ttlMs,
            });
          }
          let latestLeases = [];
          if (activeAgencyIds.length > 0) {
            const result = await client.query(`
              SELECT DISTINCT ON (agency_id,worker_kind,worker_runtime_id)
                agency_id,deployment_id,worker_kind,worker_runtime_id,event_type,
                COALESCE(expires_at > clock_timestamp(), false) AS unexpired,
                round(extract(epoch FROM (expires_at - occurred_at)) * 1000)::bigint AS lease_duration_ms
              FROM ocs_control.tenant_runtime_lease_events
              WHERE agency_id=ANY($1::uuid[])
              ORDER BY agency_id,worker_kind,worker_runtime_id,created_at DESC,event_id DESC
            `, [activeAgencyIds]);
            if (!Array.isArray(result?.rows)) invalid();
            latestLeases = result.rows;
          }
          const latestByIdentity = new Map();
          for (const lease of latestLeases) {
            if (!uuid.test(lease.agency_id ?? '') || !uuid.test(lease.deployment_id ?? '')
              || !uuid.test(lease.worker_runtime_id ?? '') || typeof lease.worker_kind !== 'string'
              || !['acquired', 'renewed', 'released', 'revoked'].includes(lease.event_type)
              || typeof lease.unexpired !== 'boolean' || !Number.isSafeInteger(Number(lease.lease_duration_ms))) invalid();
            latestByIdentity.set(`${lease.agency_id}:${lease.worker_kind}:${lease.worker_runtime_id}`, lease);
          }
          let matchedWorkerCount = 0;
          let missingWorkerCount = 0;
          let inactiveLeaseCount = 0;
          let expiredLeaseCount = 0;
          let deploymentMismatchCount = 0;
          let leaseDurationMismatchCount = 0;
          for (const [identity, binding] of expected) {
            const lease = latestByIdentity.get(identity);
            if (!lease) { missingWorkerCount += 1; continue; }
            if (!['acquired', 'renewed'].includes(lease.event_type)) { inactiveLeaseCount += 1; continue; }
            if (!lease.unexpired) { expiredLeaseCount += 1; continue; }
            if (lease.deployment_id !== binding.deploymentId) { deploymentMismatchCount += 1; continue; }
            if (Number(lease.lease_duration_ms) !== binding.ttlMs) { leaseDurationMismatchCount += 1; continue; }
            matchedWorkerCount += 1;
          }
          const mismatchedWorkerCount=inactiveLeaseCount+expiredLeaseCount+deploymentMismatchCount+leaseDurationMismatchCount;
          let unexpectedActiveLeaseCount = 0;
          for (const [identity, lease] of latestByIdentity) {
            if (['acquired', 'renewed'].includes(lease.event_type) && lease.unexpired) {
              const binding = expected.get(identity);
              if (!binding || lease.deployment_id !== binding.deploymentId || Number(lease.lease_duration_ms) !== binding.ttlMs) unexpectedActiveLeaseCount += 1;
            }
          }
          const expectedWorkerCount = expected.size;
          const passed = expectedWorkerCount > 0 && matchedWorkerCount === expectedWorkerCount
            && missingWorkerCount === 0 && mismatchedWorkerCount === 0 && unexpectedActiveLeaseCount === 0;
          workerLeaseCoverage = Object.freeze({
            status: passed ? 'passed' : 'blocked',
            code: passed ? 'all_expected_workers_have_current_leases' : 'worker_lease_inventory_incomplete_or_divergent',
            expectedWorkerCount, matchedWorkerCount, missingWorkerCount, mismatchedWorkerCount,
            inactiveLeaseCount, expiredLeaseCount, deploymentMismatchCount, leaseDurationMismatchCount,
            unexpectedActiveLeaseCount,
          });
        }
        return Object.freeze({
          activeAgencyCount: new Set(activeManifests.map(({ agencyId }) => agencyId)).size,
          activeDeploymentCount: activeManifests.length,
          manifestCount: inventory.manifestCount,
          ...(runtimeBindingStatus ? { runtimeBindingStatus } : {}),
          ...(workerLeaseCoverage ? { workerLeaseCoverage } : {}),
          ...(backupRestoreTargetProviderCoverage ? { backupRestoreTargetProviderCoverage } : {}),
        });
      });
    },
  };
  const repository = Object.freeze(api);
  controlPlaneRepositories.add(repository);
  return repository;
}
