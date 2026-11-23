import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIntegrationConnectionProposal,
  INTEGRATION_PROVIDER_CONTRACTS,
  receiveIntegrationEvent,
  triageIntegrationEvent,
  resolveIntegrationEvent,
  rejectIntegrationInboxDraft,
} from '../src/index.js';

const agency = 'agency-demo-17';
const now = '2026-11-04T16:00:00.000Z';
const connection = () => createIntegrationConnectionProposal({
  id: 'connection-demo-1', agencyId: agency, provider: 'gmail', now,
});
const inputEvent = (overrides = {}) => ({
  id: 'inbox-demo-1', connectionId: 'connection-demo-1', agencyId: agency,
  provider: 'gmail', sourceEventKey: 'c'.repeat(64), eventType: 'gmail.message.received',
  payloadDigest: 'a'.repeat(64), occurredAt: now,
  ...overrides,
});
const user = { id: 'staff-demo-5', agencyId: agency, role: 'claims_manager' };

test('provider contracts define metadata-only, tenant-scoped intake and human review for every source', () => {
  assert.deepEqual(Object.keys(INTEGRATION_PROVIDER_CONTRACTS).sort(), ['gmail', 'google_sheets', 'vonage', 'whatsapp']);
  assert.deepEqual(INTEGRATION_PROVIDER_CONTRACTS.gmail.eventTypes, ['gmail.message.received']);
  assert.deepEqual(INTEGRATION_PROVIDER_CONTRACTS.google_sheets.eventTypes, ['google_sheets.snapshot.available']);
  assert.deepEqual(INTEGRATION_PROVIDER_CONTRACTS.vonage.eventTypes, ['vonage.call.recorded', 'vonage.message.received']);
  assert.deepEqual(INTEGRATION_PROVIDER_CONTRACTS.whatsapp.eventTypes, ['whatsapp.message.received']);
  for (const item of Object.values(INTEGRATION_PROVIDER_CONTRACTS)) {
    assert.deepEqual(item.requiredEnvelope, ['sourceEventKey', 'eventType', 'payloadDigest', 'occurredAt']);
    assert.deepEqual(item.persistedContent, []);
    assert.equal(item.dedupeKey, 'agencyId + connectionId + SHA-256(source event identity)');
    assert.equal(item.reconciliation, 'human_review_only');
    assert.equal(item.externalEffects, false);
    assert.ok(Object.isFrozen(item) && Object.isFrozen(item.eventTypes) && Object.isFrozen(item.persistedContent));
  }
  assert.deepEqual(INTEGRATION_PROVIDER_CONTRACTS.gmail.demoOnlyFields, ['demoSourceMessageId']);
  for (const provider of ['google_sheets', 'vonage', 'whatsapp']) {
    assert.deepEqual(INTEGRATION_PROVIDER_CONTRACTS[provider].demoOnlyFields, []);
  }
});

test('connection proposals are agency-bound, disconnected and contain no credentials', () => {
  const proposal = connection();
  assert.equal(proposal.agencyId, agency);
  assert.equal(proposal.provider, 'gmail');
  assert.equal(proposal.status, 'disconnected');
  assert.deepEqual(proposal.capabilities, ['gmail.readonly']);
  assert.equal(proposal.credentialReference, null);
  assert.equal(proposal.externalServices, false);
  assert.equal(proposal.synthetic, true);
});

test('event intake is idempotent for the same provider event and digest', () => {
  const first = receiveIntegrationEvent({ connection: connection(), input: inputEvent(), now });
  const replay = receiveIntegrationEvent({ connection: connection(), existingEvents: [first.event], input: inputEvent(), now });
  assert.equal(first.event.status, 'received');
  assert.equal(first.event.version, 1);
  assert.equal(first.event.payloadDigest, 'a'.repeat(64));
  assert.equal(Object.hasOwn(first.event, 'sourceEventId'), false);
  assert.equal(Object.hasOwn(first.event, 'body'), false);
  assert.equal(replay.replayed, true);
  assert.equal(replay.event.id, first.event.id);
  assert.equal(replay.events.length, 1);
});

test('demo source association is limited to the fixed Gmail fixture allowlist and is part of replay identity', () => {
  const fixture = 'email-demo-citizens-maria';
  const first = receiveIntegrationEvent({ connection: connection(), input: inputEvent({ demoSourceMessageId: fixture }), now }).event;
  assert.equal(first.demoSourceMessageId, fixture);
  assert.equal(receiveIntegrationEvent({ connection: connection(), existingEvents: [first], input: inputEvent({ demoSourceMessageId: fixture }), now }).replayed, true);
  assert.throws(() => receiveIntegrationEvent({ connection: connection(), input: inputEvent({ demoSourceMessageId: 'real-provider-message-id' }), now }), error => error.code === 'integration_event_invalid_source');
  assert.throws(() => receiveIntegrationEvent({ connection: connection(), input: inputEvent({ provider: 'vonage', eventType: 'vonage.message.received', demoSourceMessageId: fixture }), now }), error => error.code === 'integration_event_invalid_source');
  assert.throws(() => receiveIntegrationEvent({ connection: connection(), existingEvents: [first], input: inputEvent(), now }), error => error.code === 'integration_event_source_conflict');
});

test('event intake rejects changed payloads for an already-seen provider event', () => {
  const first = receiveIntegrationEvent({ connection: connection(), input: inputEvent(), now });
  assert.throws(() => receiveIntegrationEvent({
    connection: connection(), existingEvents: [first.event],
    input: inputEvent({ payloadDigest: 'b'.repeat(64) }), now,
  }), error => error.code === 'integration_event_source_conflict' && error.status === 409);
});

test('provider event types cannot be replayed through a different provider adapter', () => {
  assert.throws(() => receiveIntegrationEvent({
    connection: connection(), input: inputEvent({ eventType: 'whatsapp.message.received' }), now,
  }), error => error.code === 'integration_event_invalid_type');
  const first = receiveIntegrationEvent({ connection: connection(), input: inputEvent(), now });
  assert.throws(() => receiveIntegrationEvent({
    connection: connection(), existingEvents: [first.event], input: inputEvent({ sourceEventKey: 'd'.repeat(64) }), now,
  }), error => error.code === 'integration_event_id_conflict' && error.status === 409);
});

test('provider payload and cross-agency events are rejected before entering OCS', () => {
  assert.throws(() => receiveIntegrationEvent({
    connection: connection(), input: inputEvent({ body: 'synthetic message body' }), now,
  }), error => error.code === 'integration_event_unsupported_field');
  assert.throws(() => receiveIntegrationEvent({
    connection: connection(), input: inputEvent({ receivedAt: '2020-01-01T00:00:00Z' }), now,
  }), error => error.code === 'integration_event_unsupported_field');
  assert.throws(() => receiveIntegrationEvent({
    connection: connection(), input: inputEvent({ agencyId: 'agency-other-18' }), now,
  }), error => error.code === 'integration_event_scope_mismatch');
});

test('candidate matches always wait for a human decision, including a single candidate', () => {
  const received = receiveIntegrationEvent({ connection: connection(), input: inputEvent(), now }).event;
  const triaged = triageIntegrationEvent({
    event: received, agencyId: agency, expectedVersion: 1,
    candidateClaimIds: [{ agencyId: agency, id: 'claim-demo-2' }], now,
  });
  assert.equal(triaged.status, 'needs_review');
  assert.deepEqual(triaged.candidateClaimIds, ['claim-demo-2']);
  assert.equal(triaged.version, 2);
  assert.equal(triaged.externalServices, false);
});

test('unmatched events can request a local draft and matching needs a role-authorized reviewer', () => {
  const received = receiveIntegrationEvent({ connection: connection(), input: inputEvent(), now }).event;
  const triaged = triageIntegrationEvent({ event: received, agencyId: agency, expectedVersion: 1, candidateClaimIds: [], now });
  const draft = resolveIntegrationEvent({
    event: triaged, agencyId: agency, expectedVersion: 2, reviewer: user,
    decision: 'create_draft', draft: { agencyId: agency, id: 'draft-demo-7' }, now,
  });
  assert.equal(draft.status, 'drafted');
  assert.equal(draft.draftId, 'draft-demo-7');
  assert.equal(draft.reviewedBy, user.id);
  assert.equal(draft.externalServices, false);

  const oneCandidate = triageIntegrationEvent({ event: received, agencyId: agency, expectedVersion: 1, candidateClaimIds: [{ agencyId: agency, id: 'claim-demo-2' }], now });
  const associated = resolveIntegrationEvent({
    event: oneCandidate, agencyId: agency, expectedVersion: 2, reviewer: user,
    decision: 'associate_claim', claim: { agencyId: agency, id: 'claim-demo-2' }, now,
  });
  assert.equal(associated.status, 'associated');
  assert.equal(associated.claimId, 'claim-demo-2');
});

test('resolution checks tenant, role and optimistic version, and never accepts provider-send actions', () => {
  const received = receiveIntegrationEvent({ connection: connection(), input: inputEvent(), now }).event;
  const triaged = triageIntegrationEvent({ event: received, agencyId: agency, expectedVersion: 1, candidateClaimIds: [], now });
  const resolve = (patch = {}) => resolveIntegrationEvent({
    event: triaged, agencyId: agency, expectedVersion: 2, reviewer: user,
    decision: 'ignore', now, ...patch,
  });
  assert.throws(() => resolve({ agencyId: 'agency-other-18' }), error => error.code === 'integration_event_scope_mismatch');
  assert.throws(() => resolve({ reviewer: { ...user, agencyId: 'agency-other-18' } }), error => error.code === 'integration_event_reviewer_scope_mismatch');
  assert.throws(() => resolve({ reviewer: { ...user, role: 'client' } }), error => error.code === 'integration_event_review_forbidden');
  assert.throws(() => resolve({ expectedVersion: 1 }), error => error.code === 'integration_event_version_conflict');
  assert.throws(() => resolve({ decision: 'send_email' }), error => error.code === 'integration_event_invalid_decision');
  assert.throws(() => resolve({ decision: 'associate_claim', claim: { agencyId: 'agency-other-18', id: 'claim-demo-2' } }), error => error.code === 'integration_event_target_scope_mismatch');
});

test('metadata-only classification drafts can be rejected only by a scoped reviewer at the current version', () => {
  const draft = { id: 'draft-demo-1', agencyId: agency, eventId: 'inbox-demo-1', status: 'pending_classification', version: 1, synthetic: true, externalServices: false };
  const rejected = rejectIntegrationInboxDraft({ draft, agencyId: agency, expectedVersion: 1, reviewer: user, now });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.version, 2);
  assert.equal(rejected.rejectedBy, user.id);
  assert.equal(rejected.externalServices, false);
  assert.equal(draft.status, 'pending_classification', 'the source snapshot stays immutable');
  assert.throws(() => rejectIntegrationInboxDraft({ draft, agencyId: 'agency-other-18', expectedVersion: 1, reviewer: user, now }), error => error.code === 'integration_draft_scope_mismatch');
  assert.throws(() => rejectIntegrationInboxDraft({ draft, agencyId: agency, expectedVersion: 2, reviewer: user, now }), error => error.code === 'integration_draft_version_conflict');
  assert.throws(() => rejectIntegrationInboxDraft({ draft, agencyId: agency, expectedVersion: 1, reviewer: { ...user, role: 'client' }, now }), error => error.code === 'integration_draft_review_forbidden');
  assert.throws(() => rejectIntegrationInboxDraft({ draft: { ...draft, status: 'applied' }, agencyId: agency, expectedVersion: 1, reviewer: user, now }), error => error.code === 'integration_draft_invalid_transition');
});

