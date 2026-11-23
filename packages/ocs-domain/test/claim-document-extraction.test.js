import assert from 'node:assert/strict';
import test from 'node:test';
import { applyClaimDocumentExtractionDraft, createClaimDocumentExtractionDraft, reviewClaimDocumentExtractionDraft, submitClaimDocumentExtractionDraft, updateClaimDocumentExtractionDraft, validateClaimDocumentCandidates } from '../src/index.js';

const agencyId = 'agency-a';
const creator = { id: 'adjuster-a', agencyId };
const reviewer = { id: 'admin-b', agencyId };
const claim = { id: 'claim-a', agencyId, clientId: 'client-a', status: 'open' };
const document = {
  id: 'document-a', agencyId, clientId: claim.clientId, claimId: claim.id,
  documentType: 'estimate', classification: 'internal', visibility: 'internal',
  status: 'available_internal', scanStatus: 'clean', contentSha256: 'a'.repeat(64),
};
const candidates = { claim: { lossType: { value: 'wind', confidence: 0.94, sourcePage: 1 }, lossDate: { value: '2026-10-01', confidence: 0.9, sourcePage: 1 } } };
const context = (actor, permissions) => ({ actor, agencyId, permissions });
const deterministic = { now: () => new Date('2026-10-29T12:00:00.000Z'), idFactory: (() => { let index = 0; return () => `generated-${++index}`; })() };

test('claim document extraction draft requires same agency, claim/client link, clean scan, internal scope, and content provenance', () => {
  const result = createClaimDocumentExtractionDraft({ document, claim, candidates }, context(creator, ['documents.extract']), deterministic);
  assert.equal(result.draft.status, 'draft');
  assert.equal(result.draft.documentId, document.id);
  assert.equal(result.draft.sourceContentSha256, document.contentSha256);
  for (const change of [
    { document: { ...document, scanStatus: 'pending' } },
    { document: { ...document, status: 'quarantined' } },
    { document: { ...document, classification: 'customer_shareable' } },
    { document: { ...document, visibility: 'customer' } },
    { document: { ...document, claimId: 'claim-other' } },
    { document: { ...document, clientId: 'client-other' } },
    { claim: { ...claim, agencyId: 'agency-other' } },
    { document: { ...document, contentSha256: 'bad' } },
  ]) assert.throws(() => createClaimDocumentExtractionDraft({ document: { ...document, ...change.document }, claim: { ...claim, ...change.claim }, candidates }, context(creator, ['documents.extract']), deterministic), { code: 'PRECONDITION_FAILED' });
  assert.throws(() => createClaimDocumentExtractionDraft({ document, claim, candidates }, context(creator, []), deterministic), { code: 'FORBIDDEN' });
});

test('candidate allowlist follows source type and excludes unsupported fields and malformed values', () => {
  assert.deepEqual(Object.keys(validateClaimDocumentCandidates('policy_declaration', {
    policy: { policyNumber: { value: 'DEMO-123', confidence: 0.75, sourcePage: 2 } },
  })), ['policy']);
  for (const [type, invalid] of [
    ['photo', { claim: { lossDate: { value: '2026-10-01', confidence: 0.8, sourcePage: 1 } } }],
    ['estimate', { policy: { policyNumber: { value: 'DEMO', confidence: 0.8, sourcePage: 1 } } }],
    ['estimate', { claim: { checkNumber: { value: '123456', confidence: 0.8, sourcePage: 1 } } }],
    ['estimate', { claim: { lossDate: { value: '2026-02-30', confidence: 0.8, sourcePage: 1 } } }],
    ['estimate', { claim: { lossDate: { value: '2026-10-01', confidence: 1.1, sourcePage: 1 } } }],
    ['mortgage_statement', { mortgage: { loanStatus: { value: 'delinquent', confidence: 0.8, sourcePage: 1 } } }],
  ]) assert.throws(() => validateClaimDocumentCandidates(type, invalid), { code: 'VALIDATION_ERROR' });
});

test('proposal submits to a distinct human reviewer; approval accepts selected fields without applying them', () => {
  let { draft } = createClaimDocumentExtractionDraft({ document, claim, candidates }, context(creator, ['documents.extract']), deterministic);
  assert.throws(() => submitClaimDocumentExtractionDraft(draft, context(creator, []), deterministic), { code: 'FORBIDDEN' });
  draft = submitClaimDocumentExtractionDraft(draft, context(creator, ['documents.extract']), deterministic).draft;
  assert.equal(draft.status, 'pending_review');
  assert.throws(() => reviewClaimDocumentExtractionDraft(draft, { decision: 'approve', acceptedFields: ['claim.lossType'] }, context(creator, ['documents.review_extraction']), deterministic), { code: 'FORBIDDEN' });
  const { draft: approved } = reviewClaimDocumentExtractionDraft(draft, { decision: 'approve', acceptedFields: ['claim.lossType'] }, context(reviewer, ['documents.review_extraction']), deterministic);
  assert.equal(approved.status, 'approved');
  assert.deepEqual(approved.acceptedFields, ['claim.lossType']);
  assert.equal(approved.reviewedBy, reviewer.id);
  assert.equal(approved.version, 3);
  assert.equal(Object.hasOwn(approved, 'appliedAt'), false);
  assert.equal(Object.hasOwn(approved, 'applied'), false);
});

test('only the draft creator can edit an unsubmitted extraction proposal', () => {
  const { draft } = createClaimDocumentExtractionDraft({ document, claim, candidates }, context(creator, ['documents.extract']), deterministic);
  const changed = { claim: { lossType: { value: 'water', confidence: 0.88, sourcePage: 2 } } };
  assert.throws(() => updateClaimDocumentExtractionDraft(draft, changed, context(reviewer, ['documents.extract']), deterministic), { code: 'PRECONDITION_FAILED' });
  assert.equal(updateClaimDocumentExtractionDraft(draft, changed, context(creator, ['documents.extract']), deterministic).draft.version, 2);
  const pending = submitClaimDocumentExtractionDraft(draft, context(creator, ['documents.extract']), deterministic).draft;
  assert.throws(() => updateClaimDocumentExtractionDraft(pending, changed, context(creator, ['documents.extract']), deterministic), { code: 'PRECONDITION_FAILED' });
});

test('reviewer can reject, but cannot accept fields outside the proposal or approve none', () => {
  let { draft } = createClaimDocumentExtractionDraft({ document, claim, candidates }, context(creator, ['documents.extract']), deterministic);
  draft = submitClaimDocumentExtractionDraft(draft, context(creator, ['documents.extract']), deterministic).draft;
  assert.throws(() => reviewClaimDocumentExtractionDraft(draft, { decision: 'approve', acceptedFields: ['policy.policyNumber'] }, context(reviewer, ['documents.review_extraction']), deterministic), { code: 'VALIDATION_ERROR' });
  assert.throws(() => reviewClaimDocumentExtractionDraft(draft, { decision: 'approve', acceptedFields: [] }, context(reviewer, ['documents.review_extraction']), deterministic), { code: 'VALIDATION_ERROR' });
  assert.throws(() => reviewClaimDocumentExtractionDraft(draft, { decision: 'reject', acceptedFields: ['claim.lossType'] }, context(reviewer, ['documents.review_extraction']), deterministic), { code: 'VALIDATION_ERROR' });
  const { draft: rejected } = reviewClaimDocumentExtractionDraft(draft, { decision: 'reject', reviewNote: 'Insufficient source quality.' }, context(reviewer, ['documents.review_extraction']), deterministic);
  assert.equal(rejected.status, 'rejected');
  assert.deepEqual(rejected.acceptedFields, []);
});

test('approved claim loss fields require a separate authorized, versioned apply action', () => {
  let { draft } = createClaimDocumentExtractionDraft({ document, claim, candidates }, context(creator, ['documents.extract']), deterministic);
  draft = submitClaimDocumentExtractionDraft(draft, context(creator, ['documents.extract']), deterministic).draft;
  draft = reviewClaimDocumentExtractionDraft(draft, { decision: 'approve', acceptedFields: ['claim.lossType', 'claim.lossDate'] }, context(reviewer, ['documents.review_extraction']), deterministic).draft;
  assert.throws(() => applyClaimDocumentExtractionDraft(draft, { claimVersion: 1, appliedFields: ['claim.lossType'] }, context(reviewer, []), deterministic), { code: 'FORBIDDEN' });
  assert.throws(() => applyClaimDocumentExtractionDraft(draft, { claimVersion: 1, appliedFields: ['policy.policyNumber'] }, context(reviewer, ['claims.write']), deterministic), { code: 'VALIDATION_ERROR' });
  const result = applyClaimDocumentExtractionDraft(draft, { claimVersion: 7, appliedFields: ['claim.lossType', 'claim.lossDate'] }, context(reviewer, ['claims.write']), deterministic);
  assert.equal(result.draft.status, 'approved');
  assert.deepEqual(result.draft.appliedFields, ['claim.lossType', 'claim.lossDate']);
  assert.equal(result.draft.appliedBy, reviewer.id);
  assert.equal(result.draft.version, draft.version + 1);
  assert.equal(result.events[0].type, 'claim_document.extraction_draft.applied');
  assert.throws(() => applyClaimDocumentExtractionDraft(result.draft, { claimVersion: 8, appliedFields: ['claim.lossType'] }, context(reviewer, ['claims.write']), deterministic), { code: 'PRECONDITION_FAILED' });
});
