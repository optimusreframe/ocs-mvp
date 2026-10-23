import test from 'node:test';
import assert from 'node:assert/strict';
import { assignClaim, createClaim, DomainError, setDocumentPublication, transitionClaim } from '../src/index.js';

const ids = ['generated-1', 'generated-2', 'generated-3'];
const idFactory = () => ids.shift() ?? 'generated-extra';
const now = () => new Date('2026-10-23T12:00:00.000Z');
const agencyId = 'agency-a';
const baseContext = (permissions = ['claims.create', 'claims.assign', 'claims.transition', 'documents.publish']) => ({
  agencyId,
  actor: { id: 'user-adjuster-a', agencyId, role: 'adjuster' },
  permissions,
  clients: [{ id: 'client-a', agencyId, status: 'active' }],
  properties: [{ id: 'property-a', agencyId, clientId: 'client-a', region: 'FL', status: 'active' }],
  policies: [{ id: 'policy-a', agencyId, clientId: 'client-a', propertyId: 'property-a', status: 'active' }],
  memberships: [{ id: 'membership-b', agencyId, userId: 'user-b', role: 'adjuster', status: 'active' }],
  licenses: [{ id: 'license-b-fl', agencyId, membershipId: 'membership-b', region: 'FL', status: 'active', validFrom: '2026-01-01T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z' }],
  policyholders: [
    { id: 'client-a', agencyId, clientId: 'client-a', status: 'active' },
    { id: 'customer-a', agencyId, clientId: 'client-a', status: 'active' },
  ],
  workflow: {
    id: 'workflow-a', version: 3, status: 'published', initialStage: 'intake', stages: [{ key: 'intake' }, { key: 'review' }, { key: 'closed' }],
    transitions: [{ key: 'submit-review', from: 'intake', to: 'review', requiredDocumentTypes: ['estimate'] }, { key: 'close', from: 'review', to: 'closed' }],
  },
  documents: [],
});
const claimFixture = (overrides = {}) => ({
  id: 'claim-a', agencyId, clientId: 'client-a', propertyId: 'property-a', policyId: 'policy-a',
  lossType: 'water', lossDate: '2026-10-01', region: 'FL', stage: 'intake', status: 'open', workflowId: 'workflow-a', workflowVersion: 3,
  version: 1, policyholderIds: ['customer-a'], ...overrides,
});
const documentFixture = (overrides = {}) => ({
  id: 'document-a', agencyId, claimId: 'claim-a', classification: 'customer_shareable',
  scanStatus: 'clean', status: 'available_internal', visibility: 'internal', visibilityRevision: 1, ...overrides,
});

function assertDomainError(run, code, status) {
  assert.throws(run, (error) => error instanceof DomainError && error.code === code && error.status === status);
}

test('createClaim creates a tenant-owned claim with the published initial workflow and audit event', () => {
  const result = createClaim({ clientId: 'client-a', policyholderIds: ['customer-a'], propertyId: 'property-a', policyId: 'policy-a', lossType: 'water', lossDate: '2026-10-01' }, baseContext(), { idFactory, now });
  assert.equal(result.claim.id, 'generated-1');
  assert.equal(result.claim.agencyId, agencyId);
  assert.equal(result.claim.stage, 'intake');
  assert.equal(result.claim.workflowVersion, 3);
  assert.deepEqual(result.claim.policyholderIds, ['customer-a']);
  assert.equal(result.events[0].type, 'claim.created');
  assert.equal(result.events[0].agencyId, agencyId);
});

test('createClaim rejects a cross-tenant client without revealing it', () => {
  const context = baseContext();
  context.clients.push({ id: 'client-b', agencyId: 'agency-b', status: 'active' });
  assertDomainError(() => createClaim({ clientId: 'client-b', propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context), 'NOT_FOUND', 404);
});

test('createClaim requires unique active policyholders linked to the client', () => {
  const context = baseContext();
  context.policyholders.push({ id: 'customer-b', agencyId: 'agency-b', clientId: 'client-a', status: 'active' });
  assertDomainError(() => createClaim({ clientId: 'client-a', policyholderIds: ['customer-b'], propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context), 'NOT_FOUND', 404);
  assertDomainError(() => createClaim({ clientId: 'client-a', policyholderIds: [], propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context), 'VALIDATION_ERROR', 400);
  assertDomainError(() => createClaim({ clientId: 'client-a', policyholderIds: ['customer-a', 'customer-a'], propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context), 'VALIDATION_ERROR', 400);
  const linked = createClaim({ clientId: 'client-a', policyholderIds: ['client-a', 'customer-a'], propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context);
  assert.deepEqual(linked.claim.policyholderIds, ['client-a', 'customer-a']);
});

test('createClaim rejects mismatched property and policy relationships', () => {
  const context = baseContext();
  context.properties.push({ id: 'property-other', agencyId, clientId: 'other-client', region: 'FL', status: 'active' });
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-other', lossType: 'water', lossDate: '2026-10-01' }, context), 'RELATIONSHIP_MISMATCH', 422);
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-a', policyId: 'policy-other', lossType: 'water', lossDate: '2026-10-01' }, context), 'NOT_FOUND', 404);
});

test('createClaim validates date, loss type, and active workflow', () => {
  const context = baseContext();
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-a', lossType: 'unknown', lossDate: '2026-10-01' }, context), 'VALIDATION_ERROR', 400);
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-a', lossType: 'water', lossDate: '2026-02-30' }, context), 'VALIDATION_ERROR', 400);
  context.workflow.initialStage = 'missing';
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context), 'WORKFLOW_INVALID', 409);
});

test('createClaim denies missing capability and invalid trusted actor context', () => {
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, baseContext([])), 'FORBIDDEN', 403);
  const context = baseContext(); context.actor.agencyId = 'agency-b';
  assertDomainError(() => createClaim({ clientId: 'client-a', propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context), 'UNAUTHENTICATED', 401);
});

test('assignClaim requires current version and active assignee from the same tenant', () => {
  const context = baseContext();
  const result = assignClaim(claimFixture(), 'membership-b', 1, context, { idFactory, now });
  assert.equal(result.claim.assigneeMembershipId, 'membership-b');
  assert.equal(result.claim.version, 2);
  assert.equal(result.events[0].type, 'claim.assigned');
  assertDomainError(() => assignClaim(claimFixture(), 'membership-b', 0, context), 'VERSION_CONFLICT', 412);
  assertDomainError(() => assignClaim(claimFixture(), 'membership-cross-tenant', 1, context), 'NOT_FOUND', 404);
});

test('assignClaim requires a current license for an adjuster in the claim region', () => {
  const context = baseContext();
  context.licenses = [];
  assertDomainError(() => assignClaim(claimFixture(), 'membership-b', 1, context, { now }), 'ADJUSTER_LICENSE_REQUIRED', 422);
  context.licenses = [{ agencyId, membershipId: 'membership-b', region: 'GA', status: 'active', validFrom: '2026-01-01T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z' }];
  assertDomainError(() => assignClaim(claimFixture(), 'membership-b', 1, context, { now }), 'ADJUSTER_LICENSE_REQUIRED', 422);
});

test('transitionClaim requires matching workflow, transition, version, and clean required documents', () => {
  const context = baseContext();
  assertDomainError(() => transitionClaim(claimFixture(), 'submit-review', 1, context), 'PRECONDITION_FAILED', 422);
  context.documents.push({ id: 'doc-1', agencyId, claimId: 'claim-a', type: 'estimate', scanStatus: 'clean', status: 'available_internal' });
  const result = transitionClaim(claimFixture(), 'submit-review', 1, context, { idFactory, now });
  assert.equal(result.claim.stage, 'review');
  assert.equal(result.claim.status, 'open');
  assert.equal(result.claim.version, 2);
  assert.deepEqual(result.events[0].changes, { from: 'intake', to: 'review' });
});

test('transitionClaim denies stale, foreign workflow, unknown transition, and unauthorized commands', () => {
  const context = baseContext();
  context.documents.push({ id: 'doc-1', agencyId, claimId: 'claim-a', type: 'estimate', scanStatus: 'clean', status: 'available_internal' });
  assertDomainError(() => transitionClaim(claimFixture(), 'submit-review', 2, context), 'VERSION_CONFLICT', 412);
  const mismatch = baseContext(); mismatch.workflow.version = 4;
  assertDomainError(() => transitionClaim(claimFixture(), 'submit-review', 1, mismatch), 'WORKFLOW_VERSION_MISMATCH', 409);
  assertDomainError(() => transitionClaim(claimFixture(), 'skip-ahead', 1, context), 'TRANSITION_NOT_ALLOWED', 409);
  assertDomainError(() => transitionClaim(claimFixture(), 'submit-review', 1, baseContext([])), 'FORBIDDEN', 403);
});

test('transitionClaim closes only through configured workflow transition', () => {
  const claim = claimFixture({ stage: 'review', version: 2 });
  const result = transitionClaim(claim, 'close', 2, baseContext(), { idFactory, now });
  assert.equal(result.claim.stage, 'closed');
  assert.equal(result.claim.status, 'closed');
});

test('transitionClaim requires elevated permission and a reason to reopen a closed claim', () => {
  const context = baseContext();
  context.workflow.transitions.push({ key: 'reopen', from: 'closed', to: 'intake' });
  const closed = claimFixture({ stage: 'closed', status: 'closed', version: 4 });
  assertDomainError(() => transitionClaim(closed, { transitionKey: 'reopen', reason: 'Correction' }, 4, context), 'FORBIDDEN', 403);
  context.permissions.push('claims.reopen');
  assertDomainError(() => transitionClaim(closed, { transitionKey: 'reopen' }, 4, context), 'REASON_REQUIRED', 422);
  const reopened = transitionClaim(closed, { transitionKey: 'reopen', reason: 'Carrier reopened review' }, 4, context, { idFactory, now });
  assert.equal(reopened.claim.status, 'open');
  assert.equal(reopened.events[0].changes.reason, 'Carrier reopened review');
});

test('setDocumentPublication requires linked customer, clean shareable document, confirmation, and current revision', () => {
  const claim = claimFixture();
  const doc = documentFixture();
  const result = setDocumentPublication(doc, claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext(), { idFactory, now });
  assert.equal(result.document.visibility, 'customer');
  assert.equal(result.document.policyholderId, 'customer-a');
  assert.equal(result.document.visibilityRevision, 2);
  assert.equal(result.events[0].type, 'document.published');
});

test('setDocumentPublication fails closed for unlinked, restricted, unscanned, or unconfirmed document', () => {
  const claim = claimFixture();
  assertDomainError(() => setDocumentPublication(documentFixture(), claim, { visibility: 'customer', policyholderId: 'customer-b', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture({ classification: 'restricted' }), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture({ scanStatus: 'pending' }), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture(), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: false }, 1, baseContext()), 'CONFIRMATION_REQUIRED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture(), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 0, baseContext()), 'VERSION_CONFLICT', 412);
  const wrongClientContext = baseContext();
  wrongClientContext.policyholders.push({ id: 'customer-other', agencyId, clientId: 'other-client', status: 'active' });
  assertDomainError(() => setDocumentPublication(documentFixture(), claimFixture({ policyholderIds: ['customer-other'] }), { visibility: 'customer', policyholderId: 'customer-other', confirmed: true }, 1, wrongClientContext), 'PUBLICATION_NOT_ALLOWED', 422);
});

test('setDocumentPublication denies cross-tenant data and missing capability', () => {
  assertDomainError(() => setDocumentPublication(documentFixture({ agencyId: 'agency-b' }), claimFixture(), { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'NOT_FOUND', 404);
  assertDomainError(() => setDocumentPublication(documentFixture(), claimFixture(), { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext(['claims.create'])), 'FORBIDDEN', 403);
});
