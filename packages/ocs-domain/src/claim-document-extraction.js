import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';

const fields = Object.freeze({
  claim: Object.freeze({ lossType: 40, lossDate: 10, damageDescription: 500 }),
  policy: Object.freeze({ carrierName: 120, policyNumber: 100, effectiveDate: 10, expirationDate: 10 }),
  property: Object.freeze({ addressLine1: 200, city: 100, region: 2, postalCode: 16 }),
  mortgage: Object.freeze({ lenderName: 160, loanStatus: 24, escrowStatus: 24 }),
});

const groupsByDocumentType = Object.freeze({
  policy_declaration: Object.freeze(['policy', 'property']),
  estimate: Object.freeze(['claim', 'property']),
  invoice: Object.freeze(['claim', 'property']),
  correspondence: Object.freeze(['claim']),
  mortgage_statement: Object.freeze(['mortgage', 'property']),
  other: Object.freeze(['claim']),
});
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function requireContext(context, capability) {
  if (!context?.actor?.id || !context?.agencyId || context.actor.agencyId !== context.agencyId) {
    fail('UNAUTHENTICATED', 'A valid agency membership is required.', 401);
  }
  if (!Array.isArray(context.permissions) || !context.permissions.includes(capability)) {
    fail('FORBIDDEN', 'This action is not permitted.', 403);
  }
}

export function validateClaimDocumentCandidates(documentType, candidates) {
  const allowedGroups = groupsByDocumentType[documentType];
  if (!allowedGroups || !plainObject(candidates) || Object.keys(candidates).some((group) => !allowedGroups.includes(group))) {
    fail('VALIDATION_ERROR', 'Candidate fields are not supported for this document type.');
  }
  const normalized = {};
  for (const [group, values] of Object.entries(candidates)) {
    if (!plainObject(values) || Object.keys(values).some((name) => !Object.hasOwn(fields[group], name))) {
      fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
    }
    const entries = {};
    for (const [name, candidate] of Object.entries(values)) {
      if (!plainObject(candidate) || Object.keys(candidate).some((key) => !['value', 'confidence', 'sourcePage'].includes(key))) {
        fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      }
      const value = typeof candidate.value === 'string' ? candidate.value.trim() : '';
      if (!value || value.length > fields[group][name]) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      if (typeof candidate.confidence !== 'number' || !Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1) {
        fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      }
      if (!Number.isInteger(candidate.sourcePage) || candidate.sourcePage < 1 || candidate.sourcePage > 10000) {
        fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      }
      if (name === 'region' && !/^[A-Z]{2}$/.test(value)) fail('VALIDATION_ERROR', 'The property region candidate must be a two-letter uppercase code.');
      if (name === 'postalCode' && !/^\d{5}(?:-\d{4})?$/.test(value)) fail('VALIDATION_ERROR', 'The property ZIP candidate is invalid.');
      if (['effectiveDate', 'expirationDate', 'lossDate'].includes(name) && !validDate(value)) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      if (name === 'loanStatus' && !['active', 'paid_off', 'unknown'].includes(value)) fail('VALIDATION_ERROR', 'Mortgage loan status is not an allowed candidate.');
      if (name === 'escrowStatus' && !['escrowed', 'not_escrowed', 'unknown'].includes(value)) fail('VALIDATION_ERROR', 'Mortgage escrow status is not an allowed candidate.');
      if (group === 'claim' && name === 'lossType' && !['water', 'mold', 'wind', 'hurricane', 'fire', 'other'].includes(value)) fail('VALIDATION_ERROR', 'Claim loss type is not an allowed candidate.');
      entries[name] = Object.freeze({ value, confidence: candidate.confidence, sourcePage: candidate.sourcePage });
    }
    if (Object.keys(entries).length) normalized[group] = Object.freeze(entries);
  }
  const candidateCount = Object.values(normalized).reduce((count, entries) => count + Object.keys(entries).length, 0);
  if (candidateCount < 1 || candidateCount > 30) fail('VALIDATION_ERROR', 'Provide between one and 30 candidate fields.');
  const effective = normalized.policy?.effectiveDate?.value;
  const expiration = normalized.policy?.expirationDate?.value;
  if (effective && expiration && expiration < effective) fail('VALIDATION_ERROR', 'Policy expiration cannot precede its effective date.');
  return Object.freeze(normalized);
}

export function createClaimDocumentExtractionDraft(input, context, dependencies = {}) {
  requireContext(context, 'documents.extract');
  const { document, claim } = input ?? {};
  if (!document || !claim || document.agencyId !== context.agencyId || claim.agencyId !== context.agencyId
    || claim.status !== 'open' || document.claimId !== claim.id || document.clientId !== claim.clientId || document.status !== 'available_internal'
    || document.scanStatus !== 'clean' || document.classification !== 'internal' || document.visibility !== 'internal'
    || !/^[0-9a-f]{64}$/.test(document.contentSha256 ?? '')) {
    fail('PRECONDITION_FAILED', 'Extraction requires a clean, available, internal document linked to this claim.', 422);
  }
  const candidates = validateClaimDocumentCandidates(document.documentType, input.candidates);
  const now = dependencies.now ?? (() => new Date());
  const idFactory = dependencies.idFactory ?? randomUUID;
  const createdAt = now().toISOString();
  const draft = Object.freeze({
    id: idFactory(), agencyId: context.agencyId, claimId: claim.id, clientId: claim.clientId,
    documentId: document.id, documentType: document.documentType,
    sourceContentSha256: document.contentSha256, status: 'draft', candidates,
    acceptedFields: Object.freeze([]), createdBy: context.actor.id,
    reviewedBy: null, reviewedAt: null, reviewNote: '', version: 1,
    createdAt, updatedAt: createdAt,
  });
  return Object.freeze({ draft, events: [Object.freeze({
    id: idFactory(), agencyId: context.agencyId, actorId: context.actor.id,
    type: 'claim_document.extraction_draft.created', objectType: 'claim_document_extraction_draft',
    objectId: draft.id, occurredAt: createdAt, changes: {
      candidateCount: Object.values(candidates).reduce((count, entries) => count + Object.keys(entries).length, 0),
      documentType: draft.documentType, status: 'draft',
    },
  })] });
}

export function submitClaimDocumentExtractionDraft(draft, context, dependencies = {}) {
  requireContext(context, 'documents.extract');
  if (!draft || draft.agencyId !== context.agencyId || draft.status !== 'draft') {
    fail('PRECONDITION_FAILED', 'Only a draft in this agency can be submitted for review.', 409);
  }
  const now = dependencies.now ?? (() => new Date());
  const updatedAt = now().toISOString();
  const updated = Object.freeze({ ...draft, status: 'pending_review', version: draft.version + 1, updatedAt });
  return Object.freeze({ draft: updated, events: [Object.freeze({ id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id, type: 'claim_document.extraction_draft.submitted', objectType: 'claim_document_extraction_draft', objectId: draft.id, occurredAt: updatedAt, changes: { status: updated.status, version: updated.version } })] });
}

export function updateClaimDocumentExtractionDraft(draft, candidates, context, dependencies = {}) {
  requireContext(context, 'documents.extract');
  if (!draft || draft.agencyId !== context.agencyId || draft.createdBy !== context.actor.id || draft.status !== 'draft') {
    fail('PRECONDITION_FAILED', 'Only the creator can edit a draft that has not been submitted.', 409);
  }
  const normalized = validateClaimDocumentCandidates(draft.documentType, candidates);
  const now = dependencies.now ?? (() => new Date());
  const updatedAt = now().toISOString();
  const updated = Object.freeze({ ...draft, candidates: normalized, version: draft.version + 1, updatedAt });
  return Object.freeze({ draft: updated, events: [Object.freeze({
    id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id,
    type: 'claim_document.extraction_draft.updated', objectType: 'claim_document_extraction_draft',
    objectId: draft.id, occurredAt: updatedAt,
    changes: { candidateCount: Object.values(normalized).reduce((count, entries) => count + Object.keys(entries).length, 0), changedFields: Object.keys(normalized).sort() },
  })] });
}

export function reviewClaimDocumentExtractionDraft(draft, request, context, dependencies = {}) {
  requireContext(context, 'documents.review_extraction');
  if (!draft || draft.agencyId !== context.agencyId || draft.status !== 'pending_review') fail('PRECONDITION_FAILED', 'Only a pending draft in this agency can be reviewed.', 409);
  if (draft.createdBy === context.actor.id) fail('FORBIDDEN', 'The proposer cannot review their own extraction draft.', 403);
  if (!plainObject(request) || Object.keys(request).some((key) => !['decision', 'acceptedFields', 'reviewNote'].includes(key)) || !['approve', 'reject'].includes(request.decision)) {
    fail('VALIDATION_ERROR', 'A valid review decision is required.');
  }
  const paths = Object.entries(draft.candidates).flatMap(([group, values]) => Object.keys(values).map((name) => `${group}.${name}`));
  const requestedFields = request.acceptedFields ?? [];
  if (!Array.isArray(requestedFields) || (request.decision === 'reject' && requestedFields.length > 0)) fail('VALIDATION_ERROR', 'Accepted fields must only be supplied when approving a draft.');
  const acceptedFields = request.decision === 'approve' ? requestedFields : [];
  if (!Array.isArray(acceptedFields) || acceptedFields.length > 30 || new Set(acceptedFields).size !== acceptedFields.length
    || acceptedFields.some((field) => typeof field !== 'string' || !paths.includes(field))) {
    fail('VALIDATION_ERROR', 'Accepted fields must be unique candidates from this draft.');
  }
  if (request.decision === 'approve' && acceptedFields.length === 0) fail('VALIDATION_ERROR', 'Approve at least one candidate field.');
  if (request.reviewNote !== undefined && typeof request.reviewNote !== 'string') fail('VALIDATION_ERROR', 'The review note must be text.');
  const reviewNote = typeof request.reviewNote === 'string' ? request.reviewNote.trim() : '';
  if (reviewNote.length > 500) fail('VALIDATION_ERROR', 'The review note is too long.');
  const now = dependencies.now ?? (() => new Date());
  const reviewedAt = now().toISOString();
  const status = request.decision === 'approve' ? 'approved' : 'rejected';
  const updated = Object.freeze({ ...draft, status, acceptedFields: Object.freeze([...acceptedFields]), reviewedBy: context.actor.id, reviewedAt, reviewNote, version: draft.version + 1, updatedAt: reviewedAt });
  return Object.freeze({ draft: updated, events: [Object.freeze({ id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id, type: `claim_document.extraction_draft.${status}`, objectType: 'claim_document_extraction_draft', objectId: draft.id, occurredAt: reviewedAt, changes: { status, acceptedFields, version: updated.version } })] });
}

export function applyClaimDocumentExtractionDraft(draft, { claimVersion, appliedFields } = {}, context, dependencies = {}) {
  requireContext(context, 'claims.write');
  if (!draft || draft.agencyId !== context.agencyId || draft.status !== 'approved' || draft.appliedAt) {
    fail('PRECONDITION_FAILED', 'Only an approved extraction draft in this agency can be applied.', 409);
  }
  const supported = new Set(['claim.lossType', 'claim.lossDate']);
  if (!Number.isSafeInteger(claimVersion) || claimVersion < 1) fail('VALIDATION_ERROR', 'A current claim version is required.');
  if (!Array.isArray(draft.acceptedFields) || !Array.isArray(appliedFields) || appliedFields.length === 0
    || new Set(appliedFields).size !== appliedFields.length
    || appliedFields.some((field) => !supported.has(field) || !draft.acceptedFields.includes(field))) {
    fail('VALIDATION_ERROR', 'Apply only selected, approved claim loss type and loss date fields.');
  }
  const now = dependencies.now ?? (() => new Date());
  const appliedAt = now().toISOString();
  const updated = Object.freeze({
    ...draft,
    appliedFields: Object.freeze([...(draft.appliedFields ?? []), ...appliedFields]),
    appliedBy: context.actor.id,
    appliedAt,
    version: draft.version + 1,
    updatedAt: appliedAt,
  });
  return Object.freeze({ draft: updated, events: [Object.freeze({
    id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id,
    type: 'claim_document.extraction_draft.applied', objectType: 'claim_document_extraction_draft',
    objectId: draft.id, occurredAt: appliedAt,
    changes: { appliedFields: Object.freeze([...appliedFields]), version: updated.version },
  })] });
}
