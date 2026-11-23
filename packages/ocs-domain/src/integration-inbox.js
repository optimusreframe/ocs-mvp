import { fail } from './errors.js';

const contract = (accessMode, capabilities, eventTypes, demoOnlyFields = []) => Object.freeze({
  accessMode,
  capabilities: Object.freeze(capabilities),
  eventTypes: Object.freeze(eventTypes),
  requiredEnvelope: Object.freeze(['sourceEventKey', 'eventType', 'payloadDigest', 'occurredAt']),
  demoOnlyFields: Object.freeze(demoOnlyFields),
  persistedContent: Object.freeze([]),
  dedupeKey: 'agencyId + connectionId + SHA-256(source event identity)',
  reconciliation: 'human_review_only',
  externalEffects: false,
});

/**
 * Local intake contract for future adapters. This is descriptive and enforced
 * by the metadata-only receiver below; it does not activate or authorize a
 * provider connection.
 */
export const INTEGRATION_PROVIDER_CONTRACTS = Object.freeze({
  gmail: contract('read_only', ['gmail.readonly'], ['gmail.message.received'], ['demoSourceMessageId']),
  google_sheets: contract('read_only', ['spreadsheets.readonly'], ['google_sheets.snapshot.available']),
  vonage: contract('read_only', ['reports.read'], ['vonage.call.recorded', 'vonage.message.received']),
  whatsapp: contract('inbound_review_only', ['inbound_webhook'], ['whatsapp.message.received']),
});
const EVENT_TYPES = new Set(Object.values(INTEGRATION_PROVIDER_CONTRACTS).flatMap(item => item.eventTypes));
const PROVIDER_EVENT_TYPES = Object.fromEntries(Object.entries(INTEGRATION_PROVIDER_CONTRACTS).map(([provider, item]) => [provider, new Set(item.eventTypes)]));
const REVIEW_ROLES = new Set(['agency_admin', 'adjuster', 'claims_manager']);
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DIGEST = /^[a-f0-9]{64}$/;
export const SYNTHETIC_EMAIL_SOURCE_IDS = Object.freeze([
  'email-demo-citizens-maria', 'email-demo-robert-diaz', 'email-demo-tower-hill-david', 'email-demo-new-lead-form',
]);
const failWith = (code, message, status = 400) => fail(code, message, status);

function timestamp(value, code = 'integration_event_invalid_time') {
  const date = typeof value === 'string' || value instanceof Date ? new Date(value) : null;
  const time = date?.getTime();
  if (!Number.isFinite(time)) failWith(code, 'A valid timestamp is required.');
  return new Date(time).toISOString();
}

function requireToken(value, code, label) {
  if (typeof value !== 'string' || !TOKEN.test(value)) failWith(code, `${label} must be a bounded opaque identifier.`);
  return value;
}

function validateConnection(connection, agencyId, provider) {
  if (!connection || connection.agencyId !== agencyId || connection.provider !== provider) {
    failWith('integration_event_scope_mismatch', 'The integration connection does not belong to this agency and provider.', 409);
  }
  if (connection.status !== 'disconnected' || connection.synthetic !== true || connection.externalServices !== false
    || connection.credentialReference !== null) {
    failWith('integration_connection_not_synthetic', 'Only a disconnected local demo proposal can receive a synthetic event.', 409);
  }
}

export function createIntegrationConnectionProposal({ id, agencyId, provider, now = new Date() } = {}) {
  requireToken(id, 'integration_connection_invalid', 'Connection ID');
  requireToken(agencyId, 'integration_connection_invalid', 'Agency ID');
  const access = INTEGRATION_PROVIDER_CONTRACTS[provider];
  if (!access) failWith('integration_connection_invalid_provider', 'The proposed provider is not supported.');
  const createdAt = timestamp(now, 'integration_connection_invalid_time');
  return Object.freeze({
    id, agencyId, provider, status: 'disconnected', accessMode: access.accessMode,
    capabilities: Object.freeze([...access.capabilities]), credentialReference: null,
    version: 1, createdAt, updatedAt: createdAt, synthetic: true, externalServices: false,
  });
}

/**
 * Accepts metadata only for local synthetic work. A provider adapter must hash
 * stable source/event identities and content before calling; message content,
 * contact data, attachment bytes, OAuth tokens and caller-controlled receive
 * time are deliberately outside this contract.
 */
export function receiveIntegrationEvent({ connection, existingEvents = [], input, now = new Date() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) failWith('integration_event_invalid', 'A synthetic event envelope is required.');
  const allowed = new Set(['id', 'agencyId', 'connectionId', 'provider', 'sourceEventKey', 'eventType', 'payloadDigest', 'occurredAt', 'demoSourceMessageId']);
  if (Object.keys(input).some(key => !allowed.has(key))) failWith('integration_event_unsupported_field', 'Provider content and unknown event fields are not accepted.');
  const id = requireToken(input.id, 'integration_event_invalid', 'Event ID');
  const agencyId = requireToken(input.agencyId, 'integration_event_invalid', 'Agency ID');
  const connectionId = requireToken(input.connectionId, 'integration_event_invalid', 'Connection ID');
  const sourceEventKey = input.sourceEventKey;
  if (typeof sourceEventKey !== 'string' || !DIGEST.test(sourceEventKey)) failWith('integration_event_invalid', 'A SHA-256 event key is required.');
  if (!EVENT_TYPES.has(input.eventType) || !PROVIDER_EVENT_TYPES[input.provider]?.has(input.eventType)) failWith('integration_event_invalid_type', 'The event type is not allowlisted for this provider.');
  const demoSourceMessageId = input.demoSourceMessageId ?? null;
  if (demoSourceMessageId !== null && (!SYNTHETIC_EMAIL_SOURCE_IDS.includes(demoSourceMessageId)
    || input.provider !== 'gmail' || input.eventType !== 'gmail.message.received')) {
    failWith('integration_event_invalid_source', 'Only a known synthetic Gmail fixture may carry a demo source reference.');
  }
  if (typeof input.payloadDigest !== 'string' || !DIGEST.test(input.payloadDigest)) failWith('integration_event_invalid', 'A SHA-256 payload digest is required.');
  if (!Array.isArray(existingEvents)) failWith('integration_event_invalid', 'Existing local event state must be an array.');
  validateConnection(connection, agencyId, input.provider);
  if (connection.id !== connectionId) failWith('integration_event_scope_mismatch', 'The event references a different integration connection.', 409);
  const occurredAt = timestamp(input.occurredAt);
  const receivedAt = timestamp(now);
  const prior = existingEvents.find(event => event.agencyId === agencyId && event.connectionId === connectionId
    && event.provider === input.provider && event.sourceEventKey === sourceEventKey);
  if (prior) {
    if (prior.payloadDigest !== input.payloadDigest || prior.eventType !== input.eventType || (prior.demoSourceMessageId ?? null) !== demoSourceMessageId) {
      failWith('integration_event_source_conflict', 'The same provider event key was received with different content metadata.', 409);
    }
    return { event: prior, events: existingEvents, replayed: true };
  }
  if (existingEvents.some(event => event.id === id)) failWith('integration_event_id_conflict', 'The event ID is already assigned to another source event.', 409);
  const event = Object.freeze({
    id, agencyId, connectionId, provider: input.provider, sourceEventKey,
    eventType: input.eventType, payloadDigest: input.payloadDigest, demoSourceMessageId, occurredAt,
    receivedAt, status: 'received', version: 1, candidateClaimIds: Object.freeze([]),
    claimId: null, draftId: null, reviewedBy: null, reviewedAt: null,
    synthetic: true, externalServices: false,
  });
  return { event, events: [...existingEvents, event], replayed: false };
}

export function triageIntegrationEvent({ event, agencyId, expectedVersion, candidateClaimIds = [], now = new Date() } = {}) {
  if (!event || event.agencyId !== agencyId) failWith('integration_event_scope_mismatch', 'The event does not belong to this agency.', 409);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== event.version) failWith('integration_event_version_conflict', 'The event changed; reload it before triage.', 409);
  if (event.status !== 'received') failWith('integration_event_invalid_transition', 'Only received events can enter review.');
  if (!Array.isArray(candidateClaimIds) || candidateClaimIds.length > 20) failWith('integration_event_invalid_candidates', 'At most 20 candidate claims can be suggested.');
  const seen = new Set();
  const candidates = candidateClaimIds.map(candidate => {
    if (!candidate || candidate.agencyId !== agencyId) failWith('integration_event_scope_mismatch', 'A candidate claim belongs to a different agency.', 409);
    const id = requireToken(candidate.id, 'integration_event_invalid_candidates', 'Candidate claim ID');
    if (seen.has(id)) failWith('integration_event_invalid_candidates', 'Candidate claims must be unique.');
    seen.add(id);
    return id;
  });
  return Object.freeze({
    ...event, status: 'needs_review', candidateClaimIds: Object.freeze(candidates),
    version: event.version + 1, triagedAt: timestamp(now),
  });
}

export function resolveIntegrationEvent({ event, agencyId, expectedVersion, reviewer, decision, claim, draft, now = new Date() } = {}) {
  if (!event || event.agencyId !== agencyId) failWith('integration_event_scope_mismatch', 'The event does not belong to this agency.', 409);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== event.version) failWith('integration_event_version_conflict', 'The event changed; reload it before resolving.', 409);
  if (event.status !== 'needs_review') failWith('integration_event_invalid_transition', 'Only events in human review can be resolved.');
  if (!reviewer || reviewer.agencyId !== agencyId) failWith('integration_event_reviewer_scope_mismatch', 'The reviewer must belong to this agency.', 403);
  requireToken(reviewer.id, 'integration_event_reviewer_invalid', 'Reviewer ID');
  if (!REVIEW_ROLES.has(reviewer.role)) failWith('integration_event_review_forbidden', 'This role cannot resolve integration events.', 403);
  const reviewedAt = timestamp(now);
  const next = { ...event, version: event.version + 1, reviewedBy: reviewer.id, reviewedAt };
  if (decision === 'associate_claim') {
    if (!claim || claim.agencyId !== agencyId) failWith('integration_event_target_scope_mismatch', 'The selected claim must belong to this agency.', 409);
    const claimId = requireToken(claim.id, 'integration_event_invalid_target', 'Claim ID');
    return Object.freeze({ ...next, status: 'associated', claimId });
  }
  if (decision === 'create_draft') {
    if (!draft || draft.agencyId !== agencyId) failWith('integration_event_target_scope_mismatch', 'The intake draft must belong to this agency.', 409);
    const draftId = requireToken(draft.id, 'integration_event_invalid_target', 'Draft ID');
    // The persistence adapter must commit the draft and this state transition atomically.
    return Object.freeze({ ...next, status: 'drafted', draftId });
  }
  if (decision === 'ignore') return Object.freeze({ ...next, status: 'ignored' });
  failWith('integration_event_invalid_decision', 'Only associate, create-draft or ignore decisions are allowed.');
}

export function rejectIntegrationInboxDraft({ draft, agencyId, expectedVersion, reviewer, now = new Date() } = {}) {
  if (!draft || draft.agencyId !== agencyId) failWith('integration_draft_scope_mismatch', 'The draft does not belong to this agency.', 409);
  if (!Number.isInteger(expectedVersion) || expectedVersion !== draft.version) failWith('integration_draft_version_conflict', 'The draft changed; reload it before rejection.', 409);
  if (!['pending_classification', 'submitted_for_review'].includes(draft.status)) failWith('integration_draft_invalid_transition', 'Only an unresolved classification draft can be rejected.');
  if (!reviewer || reviewer.agencyId !== agencyId) failWith('integration_draft_reviewer_scope_mismatch', 'The reviewer must belong to this agency.', 403);
  requireToken(reviewer.id, 'integration_draft_reviewer_invalid', 'Reviewer ID');
  if (!REVIEW_ROLES.has(reviewer.role)) failWith('integration_draft_review_forbidden', 'This role cannot reject integration drafts.', 403);
  const rejectedAt = timestamp(now);
  return Object.freeze({
    ...draft,
    status: 'rejected',
    version: draft.version + 1,
    updatedAt: rejectedAt,
    rejectedBy: reviewer.id,
    rejectedAt,
  });
}

