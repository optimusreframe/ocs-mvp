import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPolicyExtractionDraft, assignClaim, createClaim, createPolicyExtractionDraft, DOCUMENT_TEMPLATE_PREVIEW_CONTEXT, DomainError, listPortalClaims, renderDocumentTemplatePdf, reviewPolicyExtractionDraft, setDocumentPublication, submitPolicyExtractionDraft, transitionClaim, validateClaimDocumentCandidates, validateDocumentTemplate, validatePolicyExtractionCandidates } from '../src/index.js';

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
  claimNumber: 'OCS-CLAIM-A',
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

test('synthetic document PDF keeps template instructions inert and paginates bounded content', () => {
  const maliciousText = 'customer text ) Tj /OpenAction /JavaScript (alert(1)) endstream';
  const artifact = renderDocumentTemplatePdf(
    { name: 'Demo letter', documentType: 'letter', content: '{{client.name}}\n' + maliciousText },
    { ...DOCUMENT_TEMPLATE_PREVIEW_CONTEXT, client: { name: maliciousText } },
  );
  const pdf = Buffer.from(artifact.bytes).toString('latin1');
  assert.match(pdf, /^%PDF-1\.4\n%OCS-DEMO/);
  assert.ok(!pdf.includes(maliciousText), 'user supplied text is encoded as PDF hex text, never PDF syntax');
  assert.ok(pdf.includes('OCS-DEMO'));
  assert.equal(artifact.pages, 1);
  assert.deepEqual(artifact.missingValues, []);

  const long = renderDocumentTemplatePdf(
    { name: 'Long demo', documentType: 'letter', content: 'A'.repeat(20000) },
    DOCUMENT_TEMPLATE_PREVIEW_CONTEXT,
  );
  assert.ok(long.pages > 1 && long.pages <= 6, 'the 20,000 character template limit produces a bounded multipage document');
  assert.match(Buffer.from(long.bytes).toString('latin1'), new RegExp(`/Count ${long.pages}\\b`));
  assert.throws(() => validateDocumentTemplate({ name: 'Too large', documentType: 'letter', content: 'A'.repeat(20001) }), /1–20,000 characters/);
});

test('createClaim creates a tenant-owned claim with the published initial workflow and audit event', () => {
  const result = createClaim({ clientId: 'client-a', policyholderIds: ['customer-a'], propertyId: 'property-a', policyId: 'policy-a', lossType: 'water', lossDate: '2026-10-01' }, baseContext(), { idFactory, now });
  assert.equal(result.claim.id, 'generated-1');
  assert.equal(result.claim.agencyId, agencyId);
  assert.equal(result.claim.stage, 'intake');
  assert.equal(result.claim.workflowVersion, 3);
  assert.deepEqual(result.claim.policyholderIds, ['customer-a']);
  assert.equal(result.events[0].type, 'claim.created');
  assert.equal(result.events[0].agencyId, agencyId);
  assert.deepEqual(result.events[0].changes, { stage: 'intake', workflowVersion: 3 });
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

test('assignClaim treats ISO date-only license boundaries as inclusive calendar days', () => {
  const context = baseContext();
  context.licenses = [{ agencyId, membershipId: 'membership-b', region: 'FL', status: 'active', validFrom: '2026-10-23', expiresAt: '2026-10-23' }];
  const result = assignClaim(claimFixture(), 'membership-b', 1, context, { now });
  assert.equal(result.claim.assigneeMembershipId, 'membership-b');
  assert.equal(result.claim.version, 2);
});

test('transitionClaim requires matching workflow, transition, version, and clean required documents', () => {
  const context = baseContext();
  assertDomainError(() => transitionClaim(claimFixture(), 'submit-review', 1, context), 'PRECONDITION_FAILED', 422);
  context.documents.push({ id: 'doc-1', agencyId, claimId: 'claim-a', type: 'estimate', scanStatus: 'clean', status: 'available_internal' });
  const result = transitionClaim(claimFixture(), 'submit-review', 1, context, { idFactory, now });
  assert.equal(result.claim.stage, 'review');
  assert.equal(result.claim.status, 'open');
  assert.equal(result.claim.version, 2);
  assert.deepEqual(result.events[0].changes, { from: 'intake', key: 'submit-review', to: 'review' });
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
  assert.deepEqual(reopened.events[0].changes, { from: 'closed', key: 'reopen', to: 'intake', reasonPresent: true });
});

test('transitionClaim rejects a non-string reason as a domain validation error', () => {
  const context = baseContext();
  for (const reason of [17, {}, false, '', 'x'.repeat(501)]) {
    assertDomainError(
      () => transitionClaim(claimFixture(), { transitionKey: 'submit-review', reason }, 1, context),
      'VALIDATION_ERROR',
      400,
    );
  }
  context.documents.push({ id: 'doc-1', agencyId, claimId: 'claim-a', type: 'estimate', scanStatus: 'clean', status: 'available_internal' });
  assert.equal(transitionClaim(claimFixture(), { transitionKey: 'submit-review', reason: null }, 1, context).claim.stage, 'review');
});

test('setDocumentPublication requires linked customer, clean shareable document, confirmation, and current revision', () => {
  const claim = claimFixture();
  const doc = documentFixture();
  const result = setDocumentPublication(doc, claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext(), { idFactory, now });
  assert.equal(result.document.visibility, 'customer');
  assert.equal(result.document.policyholderId, 'customer-a');
  assert.equal(result.document.visibilityRevision, 2);
  assert.equal(result.events[0].type, 'document.published');
  assert.deepEqual(result.events[0].changes, { visibility: 'customer', policyholderId: 'customer-a', visibilityRevision: 2 });
  const repeated=setDocumentPublication(result.document,claim,{visibility:'customer',policyholderId:'customer-a',confirmed:true},2,baseContext(),{idFactory,now});
  assert.deepEqual(repeated,{document:result.document,events:[]});
});

test('setDocumentPublication fails closed for unlinked, restricted, unscanned, or unconfirmed document', () => {
  const claim = claimFixture();
  assertDomainError(() => setDocumentPublication(documentFixture(), claim, { visibility: 'customer', policyholderId: 'customer-b', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture({ classification: 'restricted' }), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture({ documentType: 'policy_source' }), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture({ scanStatus: 'pending' }), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
  assertDomainError(() => setDocumentPublication(documentFixture({ status: 'metadata_only', scanStatus: 'not_uploaded' }), claim, { visibility: 'customer', policyholderId: 'customer-a', confirmed: true }, 1, baseContext()), 'PUBLICATION_NOT_ALLOWED', 422);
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

const portalContext = (overrides = {}) => ({
  agencyId,
  actor: { id: 'portal-identity-a', agencyId, kind: 'portal' },
  portalMembership: { agencyId, policyholderId: 'customer-a', status: 'active' },
  policyholders: [{ id: 'customer-a', agencyId, clientId: 'client-a', status: 'active' }],
  claims: [claimFixture(), claimFixture({ id: 'claim-older', claimNumber: 'OCS-CLAIM-OLD', lossDate: '2025-10-01', policyholderIds: ['customer-a', 'customer-other'], internalNotes: 'private' }), claimFixture({ id: 'claim-unlinked', policyholderIds: ['customer-other'] }), claimFixture({ id: 'claim-foreign-client', clientId: 'client-b' }), claimFixture({ id: 'claim-foreign', agencyId: 'agency-b' }), claimFixture({ id: 'claim-deleted', status: 'deleted' })],
  documents: [
    { id: 'doc-shared', agencyId, claimId: 'claim-a', fileName: 'Estimate.pdf', version: 2, classification: 'customer_shareable', scanStatus: 'clean', status: 'available_internal', visibility: 'customer', policyholderId: 'customer-a' },
    { id: 'doc-other-party', agencyId, claimId: 'claim-a', fileName: 'Other.pdf', version: 1, classification: 'customer_shareable', scanStatus: 'clean', status: 'available_internal', visibility: 'customer', policyholderId: 'customer-other' },
    { id: 'doc-internal', agencyId, claimId: 'claim-a', fileName: 'Internal.pdf', version: 1, classification: 'internal', scanStatus: 'clean', status: 'available_internal', visibility: 'internal', policyholderId: null },
    { id: 'doc-pending', agencyId, claimId: 'claim-a', fileName: 'Pending.pdf', version: 1, classification: 'customer_shareable', scanStatus: 'pending', status: 'quarantined', visibility: 'customer', policyholderId: 'customer-a' },
    { id: 'doc-metadata-only', agencyId, claimId: 'claim-a', fileName: 'Synthetic intake metadata only.pdf', version: 1, classification: 'internal', scanStatus: 'not_uploaded', status: 'metadata_only', visibility: 'internal', policyholderId: null },
    { id: 'doc-foreign', agencyId: 'agency-b', claimId: 'claim-a', fileName: 'Foreign.pdf', version: 1, classification: 'customer_shareable', scanStatus: 'clean', status: 'available_internal', visibility: 'customer', policyholderId: 'customer-a' },
  ],
  ...overrides,
});

test('listPortalClaims returns only explicitly linked claims and customer-visible documents in an allowlisted shape', () => {
  const result = listPortalClaims(portalContext());
  assert.deepEqual(result, { items: [
    { id: 'claim-a', claimNumber: 'OCS-CLAIM-A', lossType: 'water', lossDate: '2026-10-01', status: 'in_progress', documents: [{ id: 'doc-shared', fileName: 'Estimate.pdf', version: 2 }] },
    { id: 'claim-older', claimNumber: 'OCS-CLAIM-OLD', lossType: 'water', lossDate: '2025-10-01', status: 'in_progress', documents: [] },
  ] });
  assert.equal(JSON.stringify(result).includes('internalNotes'), false);
  assert.equal(JSON.stringify(result).includes('customer-other'), false);
  assert.equal(JSON.stringify(result).includes('intake'), false, 'configurable internal workflow stage names are not exposed');
});

test('metadata-only claim document records never enter the customer portal projection',()=>{
  const result=listPortalClaims(portalContext({documents:[documentFixture({id:'doc-metadata-only',fileName:'Synthetic intake metadata only.pdf',status:'metadata_only',scanStatus:'not_uploaded',visibility:'internal',policyholderId:null})]}));
  assert.deepEqual(result.items[0].documents,[]);
  assert.equal(JSON.stringify(result).includes('Synthetic intake metadata only.pdf'),false);
});

test('listPortalClaims maps closed claims to a customer-safe lifecycle status and never returns agency stages', () => {
  const result = listPortalClaims(portalContext({claims:[claimFixture({stage:'Sensitive internal review',status:'closed'})]}));
  assert.deepEqual(result.items.map(({status,...claim})=>({status,...claim})),[
    {status:'completed',id:'claim-a',claimNumber:'OCS-CLAIM-A',lossType:'water',lossDate:'2026-10-01',documents:[{id:'doc-shared',fileName:'Estimate.pdf',version:2}]},
  ]);
  assert.equal(JSON.stringify(result).includes('Sensitive internal review'),false);
});

test('listPortalClaims fails closed when a linked policyholder belongs to another client', () => {
  const result = listPortalClaims(portalContext({ claims: [claimFixture({ id: 'claim-cross-client', clientId: 'client-b' })] }));
  assert.deepEqual(result, { items: [] });
});

test('listPortalClaims requires a trusted active portal membership resolved server-side', () => {
  assertDomainError(() => listPortalClaims({ ...portalContext(), actor: { id: 'admin', agencyId, kind: 'agency' } }), 'UNAUTHENTICATED', 401);
  assertDomainError(() => listPortalClaims(portalContext({ portalMembership: { agencyId, policyholderId: 'customer-a', status: 'revoked' } })), 'FORBIDDEN', 403);
  assertDomainError(() => listPortalClaims(portalContext({ portalMembership: { agencyId: 'agency-b', policyholderId: 'customer-a', status: 'active' } })), 'FORBIDDEN', 403);
  assertDomainError(() => listPortalClaims(portalContext({ policyholders: [] })), 'UNAUTHENTICATED', 401);
});

const extractionCandidates={
  client:{displayName:{value:'Synthetic Policyholder',confidence:0.98,sourcePage:1},email:{value:'demo@example.invalid',confidence:0.72,sourcePage:1}},
  property:{addressLine1:{value:'100 Demo Way',confidence:0.94,sourcePage:2},city:{value:'Orlando',confidence:0.9,sourcePage:2},region:{value:'FL',confidence:0.99,sourcePage:2},postalCode:{value:'32801',confidence:0.89,sourcePage:2}},
  policy:{carrierName:{value:'Synthetic Carrier',confidence:0.91,sourcePage:1},policyNumber:{value:'SYN-POLICY-001',confidence:0.93,sourcePage:1},effectiveDate:{value:'2026-01-01',confidence:0.95,sourcePage:1},expirationDate:{value:'2027-01-01',confidence:0.95,sourcePage:1}},
  mortgage:{lenderName:{value:'Synthetic Servicer',confidence:0.81,sourcePage:3},loanStatus:{value:'active',confidence:0.7,sourcePage:3},escrowStatus:{value:'escrowed',confidence:0.7,sourcePage:3}},
  claim:{lossType:{value:'wind',confidence:0.83,sourcePage:4},lossDate:{value:'2026-10-01',confidence:0.76,sourcePage:4}},
};
const extractionContext=(actorId='user-adjuster-a',permissions=['documents.extract','documents.review_extraction'])=>({...baseContext(permissions),actor:{id:actorId,agencyId,role:'adjuster'}});
const cleanPolicyDocument=(overrides={})=>({id:'policy-document-a',agencyId,clientId:'client-a',documentType:'policy_source',classification:'internal',visibility:'internal',status:'available_internal',scanStatus:'clean',contentSha256:'a'.repeat(64),...overrides});

test('policy extraction candidates allow only typed business fields with confidence and source page',()=>{
  const normalized=validatePolicyExtractionCandidates(extractionCandidates);
  assert.equal(normalized.mortgage.escrowStatus.value,'escrowed');
  assert.equal(normalized.policy.effectiveDate.sourcePage,1);
  assert.equal(normalized.policy.policyNumber.value,'SYN-POLICY-001');
  assert.throws(()=>validatePolicyExtractionCandidates({...extractionCandidates,client:{...extractionCandidates.client,bankAccount:{value:'123',confidence:1,sourcePage:1}}}),error=>error instanceof DomainError&&error.code==='VALIDATION_ERROR');
  assert.throws(()=>validatePolicyExtractionCandidates({...extractionCandidates,client:{...extractionCandidates.client,displayName:{value:'Name',confidence:1,sourcePage:1,quote:'sensitive source text'}}}),error=>error instanceof DomainError&&error.code==='VALIDATION_ERROR');
  assert.throws(()=>validatePolicyExtractionCandidates({...extractionCandidates,policy:{...extractionCandidates.policy,expirationDate:{value:'2025-01-01',confidence:1,sourcePage:1}}}),error=>error instanceof DomainError&&error.code==='VALIDATION_ERROR');
  assert.throws(()=>validatePolicyExtractionCandidates({...extractionCandidates,property:{...extractionCandidates.property,region:{value:'Florida',confidence:1,sourcePage:1}}}),error=>error instanceof DomainError&&error.code==='VALIDATION_ERROR');
});

test('extraction validation errors never reflect caller-controlled field names',()=>{
  const canary='SYNTHETIC-PRIVATE-CANARY';
  for (const validate of [
    () => validatePolicyExtractionCandidates({client:{[canary]:{value:'value',confidence:1,sourcePage:1}}}),
    () => validateClaimDocumentCandidates('policy_declaration',{policy:{[canary]:{value:'value',confidence:1,sourcePage:1}}}),
  ]) {
    assert.throws(validate,error=>error instanceof DomainError&&error.code==='VALIDATION_ERROR'&&!error.message.includes(canary));
  }
});

test('policy extraction draft requires a clean internal source and emits minimized audit events',()=>{
  let sequence=0;const deps={idFactory:()=>`generated-extraction-${++sequence}`,now};
  const created=createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates},extractionContext(),deps);
  assert.equal(created.draft.status,'draft');
  assert.equal(created.draft.sourceMethod,'manual_entry');
  assert.equal(created.draft.sourceContentSha256,'a'.repeat(64));
  assert.ok(created.draft.candidates.mortgage);
  assert.equal(created.draft.candidates.policy.policyNumber.value,'SYN-POLICY-001');
  assert.deepEqual(created.events[0].changes.candidateFields.includes('mortgage.lenderName'),true);
  assert.equal(JSON.stringify(created.events).includes('Synthetic Servicer'),false);
  const automated=createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,sourceMethod:'automated',engine:{provider:'openai',model:'demo-model',version:'demo-v1'}},extractionContext(),deps);
  assert.equal(automated.draft.sourceMethod,'automated');
  assert.deepEqual(automated.draft.engine,{provider:'openai',model:'demo-model',version:'demo-v1'});
  assert.equal(automated.events[0].changes.sourceMethod,'automated');
  assert.deepEqual(automated.events[0].changes.engine,{provider:'openai',model:'demo-model',version:'demo-v1'});
  const simulated=createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,sourceMethod:'demo_simulation'}, {...extractionContext(),runtime:'local-development'},deps);
  assert.equal(simulated.draft.sourceMethod,'demo_simulation');
  assert.equal(simulated.draft.engine,null);
  assert.equal(simulated.events[0].changes.sourceMethod,'demo_simulation');
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,sourceMethod:'demo_simulation'}, {...extractionContext(),runtime:'production'},deps),'FORBIDDEN',403);
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,sourceMethod:'demo_simulation',engine:{provider:'openai',model:'forged',version:'fake'}}, {...extractionContext(),runtime:'local-development'},deps),'VALIDATION_ERROR',400);
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,sourceMethod:'automated'},extractionContext(),deps),'VALIDATION_ERROR',400);
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,sourceMethod:'browser_input'},extractionContext(),deps),'VALIDATION_ERROR',400);
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates,engine:{provider:'openai',model:'forged',version:'manual'}},extractionContext(),deps),'VALIDATION_ERROR',400);
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument({...cleanPolicyDocument(),status:'quarantined'}),candidates:extractionCandidates},extractionContext(),deps),'PRECONDITION_FAILED',422);
  assertDomainError(()=>createPolicyExtractionDraft({clientId:'client-a',document:{...cleanPolicyDocument(),scanStatus:'pending'},candidates:extractionCandidates},extractionContext(),deps),'PRECONDITION_FAILED',422);
});

test('policy extraction review is versioned, separated from author, and never auto-applies candidates',()=>{
  let sequence=0;const deps={idFactory:()=>`review-event-${++sequence}`,now};
  const created=createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates},extractionContext(),{...deps,idFactory:()=>`draft-${++sequence}`}).draft;
  const submitted=submitPolicyExtractionDraft(created,1,extractionContext(),deps).draft;
  assert.equal(submitted.status,'pending_review');
  assertDomainError(()=>reviewPolicyExtractionDraft(submitted,{decision:'approve',acceptedFields:['client.displayName']},2,extractionContext(),deps),'SEPARATION_OF_DUTIES_REQUIRED',409);
  assertDomainError(()=>reviewPolicyExtractionDraft(submitted,{decision:'approve',acceptedFields:['client.bankAccount']},2,extractionContext('admin-a'),deps),'VALIDATION_ERROR',400);
  const reviewed=reviewPolicyExtractionDraft(submitted,{decision:'approve',acceptedFields:['client.displayName','property.region','mortgage.escrowStatus']},2,extractionContext('admin-a'),deps);
  assert.equal(reviewed.draft.status,'approved');
  assert.deepEqual(reviewed.draft.acceptedFields,['client.displayName','property.region','mortgage.escrowStatus']);
  assert.equal(reviewed.draft.clientId,'client-a');
  assert.equal(Object.hasOwn(reviewed.draft,'clientPatch'),false,'review records a decision but does not mutate client/property/policy/mortgage data');
  assert.deepEqual(reviewed.events[0].changes,{status:'approved',acceptedFields:reviewed.draft.acceptedFields,reviewNotePresent:false,version:3});
  assertDomainError(()=>reviewPolicyExtractionDraft(submitted,{decision:'reject',acceptedFields:[]},1,extractionContext('admin-a'),deps),'VERSION_CONFLICT',412);
  const rejected=reviewPolicyExtractionDraft(submitted,{decision:'reject',acceptedFields:[]},2,extractionContext('admin-a'),deps).draft;
  assert.equal(rejected.status,'rejected');
  assertDomainError(()=>submitPolicyExtractionDraft(rejected,3,extractionContext(),deps),'PRECONDITION_FAILED',422);
  assertDomainError(()=>reviewPolicyExtractionDraft(rejected,{decision:'reject',acceptedFields:[]},3,extractionContext('admin-a'),deps),'PRECONDITION_FAILED',422);
});

test('approved policy extraction applies only reviewer-selected fields through a separate versioned action',()=>{
  let sequence=0;const deps={idFactory:()=>`apply-event-${++sequence}`,now};
  const created=createPolicyExtractionDraft({clientId:'client-a',document:cleanPolicyDocument(),candidates:extractionCandidates},extractionContext(),{...deps,idFactory:()=>`apply-draft-${++sequence}`}).draft;
  const submitted=submitPolicyExtractionDraft(created,1,extractionContext(),deps).draft;
  const reviewed=reviewPolicyExtractionDraft(submitted,{decision:'approve',acceptedFields:['client.displayName','property.region','mortgage.escrowStatus']},2,extractionContext('admin-a'),deps).draft;
  const applied=applyPolicyExtractionDraft(reviewed,3,extractionContext('admin-b',['documents.review_extraction']),deps);
  assert.equal(applied.draft.status,'applied');assert.equal(applied.draft.version,4);assert.equal(applied.draft.appliedBy,'admin-b');
  assert.deepEqual(applied.updates,{client:{displayName:'Synthetic Policyholder'},property:{region:'FL'},mortgage:{escrowStatus:'escrowed'}});
  assert.equal(JSON.stringify(applied.events).includes('Synthetic Policyholder'),false);
  assertDomainError(()=>applyPolicyExtractionDraft(reviewed,2,extractionContext('admin-b',['documents.extract']),deps),'FORBIDDEN',403);
  assertDomainError(()=>applyPolicyExtractionDraft(reviewed,1,extractionContext('admin-b',['documents.review_extraction']),deps),'VERSION_CONFLICT',412);
  assertDomainError(()=>applyPolicyExtractionDraft({...reviewed,status:'rejected'},3,extractionContext('admin-b',['documents.review_extraction']),deps),'PRECONDITION_FAILED',409);
  assertDomainError(()=>applyPolicyExtractionDraft(applied.draft,4,extractionContext('admin-b',['documents.review_extraction']),deps),'PRECONDITION_FAILED',409);
});
