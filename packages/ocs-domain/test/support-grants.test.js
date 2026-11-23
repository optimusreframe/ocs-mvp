import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activateSupportGrant,
  createSupportGrantRequest,
  expireSupportGrant,
  reviewSupportGrantRequest,
  revokeSupportGrant,
  supportGrantAllows,
} from '../src/index.js';

const ids = Object.freeze({
  request: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  agency: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  claim: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  requester: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  admin: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  otherAdmin: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
});
const requestedAt = '2026-10-24T12:00:00.000Z';
const reviewedAt = '2026-10-24T12:05:00.000Z';
const activeAt = '2026-10-24T12:06:00.000Z';

function request(overrides = {}) {
  return createSupportGrantRequest({
    id: ids.request,
    agencyId: ids.agency,
    claimId: ids.claim,
    requesterId: ids.requester,
    requestedCapabilities: ['claim.read'],
    requestedDurationMs: 60 * 60 * 1000,
    reason: 'Investigate a claim preview failure.',
    requestedAt,
    ...overrides,
  });
}

function review(grant, overrides = {}) {
  return reviewSupportGrantRequest(grant, {
    reviewerId: ids.admin,
    reviewerAgencyId: ids.agency,
    reviewerRole: 'agency_admin',
    decision: 'approved',
    approvedCapabilities: ['claim.read'],
    policyMaximumDurationMs: 2 * 60 * 60 * 1000,
    reason: 'Approved to investigate this specific claim.',
    reviewedAt,
    ...overrides,
  });
}

const allow = (grant, overrides = {}) => supportGrantAllows(grant, {
  actorId: ids.requester,
  agencyId: ids.agency,
  claimId: ids.claim,
  capability: 'claim.read',
  now: activeAt,
  ...overrides,
});

function expectDomainError(action, code) {
  assert.throws(action, (error) => error.code === code);
}

test('support request is immutable, tenant/claim scoped, and grants nothing while pending', () => {
  const pending = request();
  assert.equal(pending.status, 'requested');
  assert.ok(Object.isFrozen(pending));
  assert.ok(Object.isFrozen(pending.requestedCapabilities));
  assert.equal(pending.approvedCapabilities, null);
  assert.equal(pending.expiresAt, null);
  assert.equal(allow(pending), false);
});

test('support request rejects invalid scope, duration, identifiers, and reasons', () => {
  expectDomainError(() => request({ requestedCapabilities: ['documents.read'] }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedCapabilities: ['claim.update'] }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedCapabilities: ['claim.activity.read'] }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedCapabilities: ['claim.documents.read'] }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedCapabilities: ['claim.read', 'claim.read'] }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedCapabilities: [] }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedDurationMs: 0 }), 'invalid_support_grant');
  expectDomainError(() => request({ requestedAt: 'tomorrow' }), 'invalid_support_grant');
  expectDomainError(() => request({ reason: 'short' }), 'invalid_support_grant');
  expectDomainError(() => request({ claimId: 'not-a-uuid' }), 'invalid_support_grant');
});

test('only a different Admin in the target agency can approve, within current policy limits', () => {
  const pending = request();
  expectDomainError(() => review(pending, { reviewerId: ids.requester }), 'support_grant_review_forbidden');
  expectDomainError(() => review(pending, { reviewerRole: 'adjuster' }), 'support_grant_review_forbidden');
  expectDomainError(() => review(pending, { reviewerAgencyId: ids.otherAdmin }), 'support_grant_review_forbidden');
  expectDomainError(() => review(pending, { policyMaximumDurationMs: 1000 }), 'support_grant_duration_exceeds_policy');
  expectDomainError(() => review(pending, { approvedCapabilities: ['claim.read', 'documents.read'] }), 'invalid_support_grant');
  expectDomainError(() => review(pending, { approvedCapabilities: ['claim.update'] }), 'invalid_support_grant');
  expectDomainError(() => review(pending, { approvedCapabilities: ['claim.activity.read'] }), 'invalid_support_grant');

  const approved = review(pending, { approvedCapabilities: ['claim.read'] });
  assert.equal(approved.status, 'approved');
  assert.deepEqual(approved.approvedCapabilities, ['claim.read']);
  assert.equal(approved.expiresAt, '2026-10-24T13:05:00.000Z');
  assert.equal(allow(approved), false);
  expectDomainError(() => review(pending, { reviewedAt: '2026-10-24T11:59:59.999Z' }), 'invalid_support_grant_review');
});

test('activation is explicit and authorization is limited to approved claim capability before expiry', () => {
  const approved = review(request());
  const active = activateSupportGrant(approved, { activatedAt: activeAt });
  assert.equal(active.status, 'active');
  assert.equal(allow(active), true);
  assert.equal(supportGrantAllows(active), false, 'missing authorization context fails closed');
  assert.equal(allow(active, { actorId: ids.admin }), false, 'a different actor cannot use the request');
  assert.equal(allow(active, { actorId: undefined }), false, 'an absent actor fails closed');
  assert.equal(allow(active, { agencyId: ids.otherAdmin }), false);
  assert.equal(allow(active, { claimId: ids.otherAdmin }), false);
  assert.equal(allow(active, { capability: 'claim.update' }), false);
  assert.equal(allow(active, { now: '2026-10-24T13:05:00.000Z' }), false);
  assert.equal(allow({ ...active, approvedCapabilities: ['platform.admin'] }, { capability: 'platform.admin' }), false);
  assert.equal(allow(active, { now: '2026-10-24T12:05:59.999Z' }), false);
  expectDomainError(() => activateSupportGrant(approved, { activatedAt: '2026-10-24T12:04:59.999Z' }), 'invalid_support_grant_activation');
  expectDomainError(() => activateSupportGrant(approved, { activatedAt: '2026-10-24T13:05:00.000Z' }), 'support_grant_expired');
});

test('claim activity is an explicit optional support capability', () => {
  const activityRequest = request({ requestedCapabilities: ['claim.read', 'claim.activity.read'] });
  const readOnly = activateSupportGrant(review(activityRequest, { approvedCapabilities: ['claim.read'] }), { activatedAt: activeAt });
  const activityGrant = activateSupportGrant(review(activityRequest, { approvedCapabilities: ['claim.read', 'claim.activity.read'] }), { activatedAt: activeAt });
  assert.equal(allow(readOnly, { capability: 'claim.activity.read' }), false);
  assert.equal(allow(activityGrant, { capability: 'claim.activity.read' }), true);
});

test('claim document reads are a separate optional support capability', () => {
  const documentsRequest = request({ requestedCapabilities: ['claim.read', 'claim.documents.read'] });
  const readOnly = activateSupportGrant(review(documentsRequest, { approvedCapabilities: ['claim.read'] }), { activatedAt: activeAt });
  const documentsGrant = activateSupportGrant(review(documentsRequest, { approvedCapabilities: ['claim.read', 'claim.documents.read'] }), { activatedAt: activeAt });
  assert.equal(supportGrantAllows(readOnly, { actorId: ids.requester, agencyId: ids.agency, claimId: ids.claim, capability: 'claim.documents.read', now: activeAt }), false);
  assert.equal(supportGrantAllows(documentsGrant, { actorId: ids.requester, agencyId: ids.agency, claimId: ids.claim, capability: 'claim.documents.read', now: activeAt }), true);
});

test('denial, expiry, and revocation are terminal and remove the entitlement', () => {
  const denied = review(request(), { decision: 'denied' });
  assert.equal(denied.status, 'denied');
  expectDomainError(() => activateSupportGrant(denied, { activatedAt: activeAt }), 'invalid_support_grant_state');

  const active = activateSupportGrant(review(request()), { activatedAt: activeAt });
  const revoked = revokeSupportGrant(active, { revokedBy: ids.admin, revokedAt: '2026-10-24T12:07:00.000Z', reason: 'The investigation has finished.' });
  assert.equal(revoked.status, 'revoked');
  assert.equal(allow(revoked, { now: '2026-10-24T12:08:00.000Z' }), false);
  expectDomainError(() => expireSupportGrant(active, { expiredAt: '2026-10-24T13:04:59.999Z' }), 'support_grant_not_expired');
  const expired = expireSupportGrant(active, { expiredAt: '2026-10-24T13:05:00.000Z' });
  assert.equal(expired.status, 'expired');
  assert.equal(allow(expired, { now: '2026-10-24T13:05:00.000Z' }), false);
  expectDomainError(() => revokeSupportGrant(revoked, { revokedBy: ids.admin, revokedAt: '2026-10-24T12:09:00.000Z', reason: 'Second revocation attempt.' }), 'invalid_support_grant_state');
});
