import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';

const textFields = Object.freeze({
  client: Object.freeze({ displayName: 200, email: 254, phone: 40 }),
  property: Object.freeze({ addressLine1: 200, city: 100, region: 2, postalCode: 16 }),
  policy: Object.freeze({ carrierName: 120, policyNumber: 100, effectiveDate: 10, expirationDate: 10 }),
  mortgage: Object.freeze({ lenderName: 160, loanStatus: 24, escrowStatus: 24 }),
  claim: Object.freeze({ lossType: 40, lossDate: 10 }),
});
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function requireExtractionContext(context, capability) {
  if (!context?.actor?.id || !context?.agencyId || context.actor.agencyId !== context.agencyId) fail('UNAUTHENTICATED', 'A valid agency membership is required.', 401);
  if (!Array.isArray(context.permissions) || !context.permissions.includes(capability)) fail('FORBIDDEN', 'This action is not permitted.', 403);
}

export function validatePolicyExtractionCandidates(candidates) {
  if (!plainObject(candidates) || Object.keys(candidates).some((group) => !Object.hasOwn(textFields, group))) fail('VALIDATION_ERROR', 'Candidate fields must use the supported policy extraction groups.');
  const normalized = {};
  for (const [group, values] of Object.entries(candidates)) {
    if (!plainObject(values)) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
    const allowed = textFields[group];
    if (Object.keys(values).some((name) => !Object.hasOwn(allowed, name))) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
    const entries = {};
    for (const [name, candidate] of Object.entries(values)) {
      if (!plainObject(candidate) || Object.keys(candidate).some((key) => !['value', 'confidence', 'sourcePage'].includes(key))) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      const value = typeof candidate.value === 'string' ? candidate.value.trim() : '';
      if (!value || value.length > allowed[name]) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      if (typeof candidate.confidence !== 'number' || !Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      if (!Number.isInteger(candidate.sourcePage) || candidate.sourcePage < 1 || candidate.sourcePage > 10000) fail('VALIDATION_ERROR', 'Candidate fields are invalid.');
      if (name === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail('VALIDATION_ERROR', 'The client email candidate is invalid.');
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
  const effective = normalized.policy?.effectiveDate?.value;
  const expiration = normalized.policy?.expirationDate?.value;
  if (effective && expiration && expiration < effective) fail('VALIDATION_ERROR', 'Policy expiration cannot precede its effective date.');
  return Object.freeze(normalized);
}

export function createPolicyExtractionDraft(input, context, dependencies = {}) {
  requireExtractionContext(context, 'documents.extract');
  const sourceMethod = input?.sourceMethod ?? 'manual_entry';
  if (!['manual_entry', 'automated', 'demo_simulation'].includes(sourceMethod)) fail('VALIDATION_ERROR', 'Extraction draft source method is not supported.');
  const engine = input?.engine ?? null;
  if (sourceMethod === 'manual_entry' && engine !== null || sourceMethod === 'demo_simulation' && engine !== null) fail('VALIDATION_ERROR', 'Manual and demo extraction drafts cannot claim engine provenance.');
  if (sourceMethod === 'demo_simulation' && context.runtime !== 'local-development') fail('FORBIDDEN', 'Demo extraction simulations are limited to local development.', 403);
  if (sourceMethod === 'automated' && (!plainObject(engine) || Object.keys(engine).some((key) => !['provider', 'model', 'version'].includes(key)) || !['openai', 'anthropic'].includes(engine.provider) || typeof engine.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(engine.model) || typeof engine.version !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(engine.version))) {
    fail('VALIDATION_ERROR', 'Automated extraction drafts require allowlisted engine provenance.');
  }
  if (!input?.document || input.document.agencyId !== context.agencyId || input.document.clientId !== input.clientId || input.document.documentType !== 'policy_source' || input.document.classification !== 'internal' || input.document.visibility !== 'internal' || input.document.status !== 'available_internal' || input.document.scanStatus !== 'clean' || !/^[0-9a-f]{64}$/.test(input.document.contentSha256 ?? '')) {
    fail('PRECONDITION_FAILED', 'Extraction requires an internal policy document with verified clean content.', 422);
  }
  const client = context.clients?.find((record) => record.id === input.clientId && record.agencyId === context.agencyId && record.status === 'active');
  if (!client) fail('NOT_FOUND', 'The requested client was not found.', 404);
  const fields = validatePolicyExtractionCandidates(input.candidates);
  if (!Object.keys(fields).length) fail('VALIDATION_ERROR', 'At least one candidate field is required.');
  const now = dependencies.now ?? (() => new Date());
  const idFactory = dependencies.idFactory ?? randomUUID;
  const createdAt = now().toISOString();
  const draft = Object.freeze({
    id: idFactory(), agencyId: context.agencyId, clientId: input.clientId, documentId: input.document.id,
    sourceContentSha256: input.document.contentSha256, sourceMethod, engine: engine === null ? null : Object.freeze({ provider: engine.provider, model: engine.model, version: engine.version }), status: 'draft', candidates: fields, acceptedFields: Object.freeze([]),
    createdBy: context.actor.id, reviewedBy: null, version: 1, createdAt, updatedAt: createdAt,
  });
  const event = Object.freeze({ id: idFactory(), agencyId: context.agencyId, actorId: context.actor.id, type: 'policy.extraction_draft.created', objectType: 'policy_extraction_draft', objectId: draft.id, occurredAt: createdAt, changes: Object.freeze({ documentId: draft.documentId, sourceMethod: draft.sourceMethod, ...(draft.engine ? { engine: draft.engine } : {}), candidateFields: Object.freeze(Object.entries(fields).flatMap(([group, values]) => Object.keys(values).map((name) => `${group}.${name}`))) }) });
  return Object.freeze({ draft, events: Object.freeze([event]) });
}

export function submitPolicyExtractionDraft(draft, expectedVersion, context, dependencies = {}) {
  requireExtractionContext(context, 'documents.extract');
  if (!draft || draft.agencyId !== context.agencyId || draft.createdBy !== context.actor.id) fail('NOT_FOUND', 'The requested draft was not found.', 404);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== draft.version) fail('VERSION_CONFLICT', 'The extraction draft changed. Reload it and try again.', 412);
  if (draft.status !== 'draft') fail('PRECONDITION_FAILED', 'Only an editable extraction draft can be submitted.', 422);
  const now = dependencies.now ?? (() => new Date());
  const updatedAt = now().toISOString();
  const updated = Object.freeze({ ...draft, status: 'pending_review', version: draft.version + 1, updatedAt });
  const event = Object.freeze({ id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id, type: 'policy.extraction_draft.submitted', objectType: 'policy_extraction_draft', objectId: draft.id, occurredAt: updatedAt, changes: Object.freeze({ status: updated.status, version: updated.version }) });
  return Object.freeze({ draft: updated, events: Object.freeze([event]) });
}

export function reviewPolicyExtractionDraft(draft, request, expectedVersion, context, dependencies = {}) {
  requireExtractionContext(context, 'documents.review_extraction');
  if (!draft || draft.agencyId !== context.agencyId) fail('NOT_FOUND', 'The requested draft was not found.', 404);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== draft.version) fail('VERSION_CONFLICT', 'The extraction draft changed. Reload it and try again.', 412);
  if (draft.status !== 'pending_review') fail('PRECONDITION_FAILED', 'Only a submitted extraction draft can be reviewed.', 422);
  if (draft.createdBy === context.actor.id) fail('SEPARATION_OF_DUTIES_REQUIRED', 'The extraction author cannot review their own draft.', 409);
  if (!request || !['approve', 'reject'].includes(request.decision) || !Array.isArray(request.acceptedFields)) fail('VALIDATION_ERROR', 'A decision and accepted field list are required.');
  if (request.reviewNote !== undefined && (typeof request.reviewNote !== 'string' || request.reviewNote.length > 1000)) fail('VALIDATION_ERROR', 'The review note is invalid.');
  const candidates = new Set(Object.entries(draft.candidates ?? {}).flatMap(([group, fields]) => Object.keys(fields).map((name) => `${group}.${name}`)));
  const acceptedFields = [...new Set(request.acceptedFields)];
  if (acceptedFields.some((field) => typeof field !== 'string' || !candidates.has(field))) fail('VALIDATION_ERROR', 'Review can select only fields in this draft.');
  if ((request.decision === 'approve' && !acceptedFields.length) || (request.decision === 'reject' && acceptedFields.length)) fail('VALIDATION_ERROR', 'Approval requires selected fields; rejection must not accept fields.');
  const now = dependencies.now ?? (() => new Date());
  const reviewedAt = now().toISOString();
  const updated = Object.freeze({ ...draft, status: request.decision === 'approve' ? 'approved' : 'rejected', acceptedFields: Object.freeze(acceptedFields), reviewedBy: context.actor.id, reviewedAt, reviewNote: request.reviewNote?.trim() ?? '', version: draft.version + 1, updatedAt: reviewedAt });
  const event = Object.freeze({ id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id, type: request.decision === 'approve' ? 'policy.extraction_draft.approved' : 'policy.extraction_draft.rejected', objectType: 'policy_extraction_draft', objectId: draft.id, occurredAt: reviewedAt, changes: Object.freeze({ status: updated.status, acceptedFields: updated.acceptedFields, reviewNotePresent: Boolean(updated.reviewNote), version: updated.version }) });
  return Object.freeze({ draft: updated, events: Object.freeze([event]) });
}

export function applyPolicyExtractionDraft(draft, expectedVersion, context, dependencies = {}) {
  requireExtractionContext(context, 'documents.review_extraction');
  if (!draft || draft.agencyId !== context.agencyId) fail('NOT_FOUND', 'The requested draft was not found.', 404);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== draft.version) fail('VERSION_CONFLICT', 'The extraction draft changed. Reload it and try again.', 412);
  if (draft.status !== 'approved' || !draft.acceptedFields?.length || !draft.reviewedBy) fail('PRECONDITION_FAILED', 'Only an approved extraction draft can be applied.', 409);
  const updates = {};
  for (const path of draft.acceptedFields) {
    const [group, field] = String(path).split('.');
    const candidate = draft.candidates?.[group]?.[field];
    if (!candidate || !Object.hasOwn(textFields[group] ?? {}, field)) fail('VALIDATION_ERROR', 'The approved field list no longer matches this draft.');
    (updates[group] ??= {})[field] = candidate.value;
  }
  const appliedAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const updated = Object.freeze({ ...draft, status: 'applied', appliedBy: context.actor.id, appliedAt, version: draft.version + 1, updatedAt: appliedAt });
  const event = Object.freeze({ id: (dependencies.idFactory ?? randomUUID)(), agencyId: context.agencyId, actorId: context.actor.id, type: 'policy.extraction_draft.applied', objectType: 'policy_extraction_draft', objectId: draft.id, occurredAt: appliedAt, changes: Object.freeze({ status: 'applied', acceptedFields: Object.freeze([...draft.acceptedFields]), version: updated.version }) });
  return Object.freeze({ draft: updated, updates: Object.freeze(Object.fromEntries(Object.entries(updates).map(([group, fields]) => [group, Object.freeze(fields)]))), events: Object.freeze([event]) });
}
