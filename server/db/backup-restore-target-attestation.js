import { verify as verifySignature } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MIN_LEASE_DURATION_MS = 1_000;
const MAX_LEASE_DURATION_MS = 300_000;

function invalid() {
  throw new Error('Backup restore target attestation is invalid or unavailable.');
}

function validScope(scope) {
  return scope && typeof scope === 'object' && !Array.isArray(scope)
    && Object.keys(scope).sort().join(',') === 'agencyId,databaseResourceId,deploymentId'
    && UUID.test(scope.agencyId ?? '') && UUID.test(scope.deploymentId ?? '')
    && RESOURCE_ID.test(scope.databaseResourceId ?? '');
}

function validLease({ leaseId, generation, leaseDurationMs, issuedAt } = {}) {
  return UUID.test(leaseId ?? '') && Number.isSafeInteger(generation) && generation > 0
    && Number.isSafeInteger(leaseDurationMs)
    && leaseDurationMs >= MIN_LEASE_DURATION_MS && leaseDurationMs <= MAX_LEASE_DURATION_MS
    && typeof issuedAt === 'string' && Number.isFinite(Date.parse(issuedAt))
    && new Date(issuedAt).toISOString() === issuedAt;
}

/** Canonical signed evidence that an agency's dedicated restore target lease was opened or renewed. */
export function createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt } = {}) {
  if (!validScope(scope) || !validLease({ leaseId, generation, leaseDurationMs, issuedAt })) invalid();
  return Buffer.from(JSON.stringify({
    protocol: 'ocs-backup-restore-target-lease-v1',
    agencyId: scope.agencyId.toLowerCase(), deploymentId: scope.deploymentId.toLowerCase(),
    databaseResourceId: scope.databaseResourceId, leaseId, generation, leaseDurationMs, issuedAt,
  }), 'utf8');
}

/** Checks canonical signed lease evidence against an agency-scoped trusted provider keyring and freshness policy. */
export function assertBackupRestoreTargetLeaseAttestation({
  attestation, scope, leaseId, generation, leaseDurationMs, trustedProviderKeys,
  now = Date.now, maxAgeMs,
} = {}) {
  if (!validScope(scope) || !validLease({ leaseId, generation, leaseDurationMs, issuedAt: '2000-01-01T00:00:00.000Z' })
    || typeof now !== 'function' || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1 || maxAgeMs > MAX_LEASE_DURATION_MS
    || !attestation || typeof attestation !== 'object' || Array.isArray(attestation)
    || Object.keys(attestation).sort().join(',') !== 'keyId,payload,signature'
    || !KEY_ID.test(attestation.keyId ?? '') || !Buffer.isBuffer(attestation.payload)
    || attestation.payload.length < 2 || attestation.payload.length > 16_384
    || !Buffer.isBuffer(attestation.signature) || attestation.signature.length !== 64
    || !(trustedProviderKeys instanceof Map)) invalid();
  const agencyKeys = trustedProviderKeys.get(scope.agencyId.toLowerCase());
  if (!(agencyKeys instanceof Map) || !agencyKeys.has(attestation.keyId)) invalid();
  let decoded;
  try {
    const text = attestation.payload.toString('utf8');
    decoded = JSON.parse(text);
    if (JSON.stringify(decoded) !== text) invalid();
  } catch { invalid(); }
  if (!validLease({ leaseId: decoded.leaseId, generation: decoded.generation,
    leaseDurationMs: decoded.leaseDurationMs, issuedAt: decoded.issuedAt })) invalid();
  const issuedAtMs = Date.parse(decoded.issuedAt);
  let nowMs;
  try { nowMs = now(); } catch { invalid(); }
  const ageMs = nowMs - issuedAtMs;
  if (!Number.isFinite(nowMs) || ageMs < 0 || ageMs > maxAgeMs) invalid();
  const expected = createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt: decoded.issuedAt });
  if (!attestation.payload.equals(expected)) invalid();
  try {
    if (!verifySignature(null, expected, agencyKeys.get(attestation.keyId), attestation.signature)) invalid();
  } catch { invalid(); }
  return Object.freeze({ leaseId, generation, leaseDurationMs, issuedAt: decoded.issuedAt, providerKeyId: attestation.keyId });
}
