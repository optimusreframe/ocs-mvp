import { fail } from './errors.js';

export const SUPPORT_GRANT_CAPABILITIES = Object.freeze(['claim.read', 'claim.activity.read', 'claim.documents.read']);

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const freeze = (grant) => Object.freeze({
  ...grant,
  requestedCapabilities: Object.freeze([...grant.requestedCapabilities]),
  approvedCapabilities: grant.approvedCapabilities ? Object.freeze([...grant.approvedCapabilities]) : null,
});

function requireUuid(value, field) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) fail('invalid_support_grant', `${field} must be a valid identifier.`);
}

function parseTime(value, field) {
  if (typeof value !== 'string' || !isoTimestampPattern.test(value) || !Number.isFinite(Date.parse(value))) {
    fail('invalid_support_grant', `${field} must be an ISO timestamp with a timezone.`);
  }
  return Date.parse(value);
}

function requireReason(value, field) {
  if (typeof value !== 'string' || value.trim().length < 10 || value.trim().length > 500) {
    fail('invalid_support_grant', `${field} must contain 10–500 characters.`);
  }
  return value.trim();
}

function requireCapabilities(capabilities, field) {
  if (!Array.isArray(capabilities) || !capabilities.length || capabilities.length > SUPPORT_GRANT_CAPABILITIES.length) {
    fail('invalid_support_grant', `${field} must contain one or more supported capabilities.`);
  }
  const unique = [...new Set(capabilities)];
  if (unique.length !== capabilities.length || unique.some((capability) => !SUPPORT_GRANT_CAPABILITIES.includes(capability))) {
    fail('invalid_support_grant', `${field} contains a duplicate or unsupported capability.`);
  }
  return unique;
}

function requireClaimReadDependency(capabilities, field) {
  if (capabilities.some((capability) => ['claim.activity.read', 'claim.documents.read'].includes(capability))
      && !capabilities.includes('claim.read')) {
    fail('invalid_support_grant', `${field} requires claim.read when requesting activity or document access.`);
  }
  return capabilities;
}

function requireGrant(grant) {
  if (!grant || typeof grant !== 'object' || Array.isArray(grant)) fail('invalid_support_grant', 'The support access request is invalid.');
  return grant;
}

/**
 * Pure support-grant state transitions. API callers must resolve every actor,
 * capability, tenant, and resource from trusted server context and persist the
 * returned transition and audit event atomically; these helpers are not auth.
 */
/** Create a claim-only request. It grants no access until an approved request is activated. */
export function createSupportGrantRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('invalid_support_grant', 'The support access request is invalid.');
  requireUuid(input.id, 'id');
  requireUuid(input.agencyId, 'agencyId');
  requireUuid(input.claimId, 'claimId');
  requireUuid(input.requesterId, 'requesterId');
  const requestedAt = parseTime(input.requestedAt, 'requestedAt');
  if (!Number.isSafeInteger(input.requestedDurationMs) || input.requestedDurationMs <= 0) {
    fail('invalid_support_grant', 'requestedDurationMs must be a positive safe integer.');
  }
  const reason = requireReason(input.reason, 'reason');
  const requestedCapabilities = requireClaimReadDependency(requireCapabilities(input.requestedCapabilities, 'requestedCapabilities'), 'requestedCapabilities');
  return freeze({
    id: input.id,
    agencyId: input.agencyId,
    claimId: input.claimId,
    requesterId: input.requesterId,
    requestedCapabilities,
    requestedDurationMs: input.requestedDurationMs,
    reason,
    status: 'requested',
    requestedAt: new Date(requestedAt).toISOString(),
    reviewedBy: null,
    reviewedAt: null,
    decisionReason: null,
    approvedCapabilities: null,
    expiresAt: null,
    activatedAt: null,
    revokedBy: null,
    revokedAt: null,
    revocationReason: null,
  });
}

/** Only a different, authorized agency admin can approve; the caller supplies current policy limits. */
export function reviewSupportGrantRequest(grantInput, input) {
  const grant = requireGrant(grantInput);
  if (grant.status !== 'requested') fail('invalid_support_grant_state', 'Only a pending support request can be reviewed.', 409);
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('invalid_support_grant_review', 'The review is invalid.');
  requireUuid(input.reviewerId, 'reviewerId');
  requireUuid(input.reviewerAgencyId, 'reviewerAgencyId');
  const reviewedAtMs = parseTime(input.reviewedAt, 'reviewedAt');
  if (reviewedAtMs < Date.parse(grant.requestedAt)) fail('invalid_support_grant_review', 'A request cannot be reviewed before it was created.');
  const decisionReason = requireReason(input.reason, 'reason');
  if (input.reviewerRole !== 'agency_admin' || input.reviewerAgencyId !== grant.agencyId || input.reviewerId === grant.requesterId) {
    fail('support_grant_review_forbidden', 'A different Admin from the requested agency must review this request.', 403);
  }
  if (input.decision === 'denied') {
    return freeze({ ...grant, status: 'denied', reviewedBy: input.reviewerId, reviewedAt: new Date(reviewedAtMs).toISOString(), decisionReason });
  }
  if (input.decision !== 'approved') fail('invalid_support_grant_review', 'The decision must be approved or denied.');
  if (!Number.isSafeInteger(input.policyMaximumDurationMs) || input.policyMaximumDurationMs <= 0
      || grant.requestedDurationMs > input.policyMaximumDurationMs) {
    fail('support_grant_duration_exceeds_policy', 'The requested duration exceeds the current support-access policy.', 422);
  }
  const approvedCapabilities = requireClaimReadDependency(requireCapabilities(input.approvedCapabilities, 'approvedCapabilities'), 'approvedCapabilities');
  if (approvedCapabilities.some((capability) => !grant.requestedCapabilities.includes(capability))) {
    fail('support_grant_scope_exceeds_request', 'An approval cannot add capabilities that were not requested.', 422);
  }
  const expiresAtMs = reviewedAtMs + grant.requestedDurationMs;
  if (!Number.isSafeInteger(expiresAtMs)) fail('invalid_support_grant_review', 'The approved expiry is invalid.');
  return freeze({
    ...grant,
    status: 'approved',
    reviewedBy: input.reviewerId,
    reviewedAt: new Date(reviewedAtMs).toISOString(),
    decisionReason,
    approvedCapabilities,
    expiresAt: new Date(expiresAtMs).toISOString(),
  });
}

/** Approval alone is not an entitlement; an explicit activation starts its bounded lifetime. */
export function activateSupportGrant(grantInput, input) {
  const grant = requireGrant(grantInput);
  if (grant.status !== 'approved') fail('invalid_support_grant_state', 'Only an approved support request can be activated.', 409);
  const activatedAtMs = parseTime(input?.activatedAt, 'activatedAt');
  if (activatedAtMs < Date.parse(grant.reviewedAt)) fail('invalid_support_grant_activation', 'A support request cannot be activated before approval.');
  if (activatedAtMs >= Date.parse(grant.expiresAt)) fail('support_grant_expired', 'The approved support request has expired.', 409);
  return freeze({ ...grant, status: 'active', activatedAt: new Date(activatedAtMs).toISOString() });
}

export function expireSupportGrant(grantInput, input) {
  const grant = requireGrant(grantInput);
  if (grant.status !== 'active') fail('invalid_support_grant_state', 'Only an active support grant can expire.', 409);
  const expiredAtMs = parseTime(input?.expiredAt, 'expiredAt');
  if (expiredAtMs < Math.max(Date.parse(grant.expiresAt), Date.parse(grant.activatedAt))) fail('support_grant_not_expired', 'The support grant has not reached its expiry time.', 409);
  return freeze({ ...grant, status: 'expired', expiredAt: new Date(expiredAtMs).toISOString() });
}

export function revokeSupportGrant(grantInput, input) {
  const grant = requireGrant(grantInput);
  if (!['approved', 'active'].includes(grant.status)) fail('invalid_support_grant_state', 'Only an approved or active support grant can be revoked.', 409);
  requireUuid(input?.revokedBy, 'revokedBy');
  const revokedAtMs = parseTime(input?.revokedAt, 'revokedAt');
  if (revokedAtMs < Date.parse(grant.activatedAt || grant.reviewedAt)) fail('invalid_support_grant_revocation', 'A support grant cannot be revoked before approval or activation.');
  const revocationReason = requireReason(input?.reason, 'reason');
  return freeze({ ...grant, status: 'revoked', revokedBy: input.revokedBy, revokedAt: new Date(revokedAtMs).toISOString(), revocationReason });
}

export function supportGrantAllows(grant, context = {}) {
  const { actorId, agencyId, claimId, capability, now } = context ?? {};
  if (!grant || grant.status !== 'active' || !SUPPORT_GRANT_CAPABILITIES.includes(capability)) return false;
  if (!grant.requesterId || actorId !== grant.requesterId) return false;
  if (!Array.isArray(grant.approvedCapabilities)
      || grant.approvedCapabilities.some((item) => !SUPPORT_GRANT_CAPABILITIES.includes(item))
      || !grant.approvedCapabilities.includes(capability)) return false;
  if (agencyId !== grant.agencyId || claimId !== grant.claimId) return false;
  const nowMs = Date.parse(now);
  const activatedAtMs = Date.parse(grant.activatedAt);
  const expiresAtMs = Date.parse(grant.expiresAt);
  return Number.isFinite(nowMs) && Number.isFinite(activatedAtMs) && Number.isFinite(expiresAtMs)
    && activatedAtMs <= nowMs && nowMs < expiresAtMs;
}
