/** Synthetic test helpers only; no clock/storage authority is configured for a runtime. */
import { generateKeyPairSync, sign } from 'node:crypto';
import { fixture, withObject, agency, document, actor, member, reviewer, reviewerMember } from './document-family-disposition-test-fixture.js';
import { createDocumentFamilyDispositionPlan as plan } from './document-family-disposition-plan.js';
import { createDocumentFamilyAuthorizationTerms as createTerms } from './document-family-authorization-model.js';
import { createDocumentFamilyInventorySnapshot as snap } from './document-family-retention-inventory.js';
import { createDocumentFamilyRetentionClock } from './document-family-retention-clock.js';
export const id = n => 'a2235000-1111-4111-8111-' + String(n).padStart(12, '0');
export const runtime = (agencyId = agency) => ({ agencyId, deploymentId: id(10), workerKind: 'document-blob-retention', workerRuntimeId: id(11), deploymentGeneration: 1, leaseId: id(12), generation: 1, leaseDurationMs: 30000 });
export function clockFor(agencyId, { current = () => true, runtimeCurrent = async () => true, observedAt = '2030-01-01T00:00:00.000000Z', monotonicNow, maxSampleAgeMs = 30000 } = {}) {
  const key = generateKeyPairSync('ed25519');
  return createDocumentFamilyRetentionClock({ agencyId, authorityId: 'synthetic-test-clock', resourceId: 'clock:synthetic-t2235',
    trustedPublicKeys: new Map([['synthetic', key.publicKey]]), current, assertRuntimeLeaseCurrent: runtimeCurrent,
    maxRoundTripMs: 1000, maxSampleAgeMs, maxUncertaintyMicros: 0, ...(monotonicNow ? { monotonicNow } : {}),
    async readSignedTime(c) {
      const payload = Buffer.from(JSON.stringify(snap({ ...c, kind: 'ocs-document-family-retention-clock-response-v1', observedAt, uncertaintyMicros: 0 }).inventory));
      return { keyId: 'synthetic', payload, signature: sign(null, payload, key.privateKey) };
    } });
}
export function model({ objects = true, inputOverride } = {}) {
  const input = inputOverride ?? (objects ? withObject() : fixture()), p = plan(input), b = input.inventory.inventory.policy, at = '2026-11-18T00:00:00.000000Z';
  const record = { kind: 'ocs-document-family-disposition-record-v1', private: true, executionAllowed: false, id: id(1), agencyId: agency, documentId: document, recordedActorId: '00000000-0000-4000-8000-000000000019', recordedAt: at, planCurrent: true, plan: structuredClone(p) };
  const terms = createTerms({ dispositionInput: input, planRecord: record, blobPolicy: { ...b, agencyId: agency, dataClass: 'document_blob', current: true },
    metadataPolicy: { agencyId: agency, draftId: id(2), approvalId: id(3), dataClass: 'document_metadata', policyVersion: 1, retentionDays: 90, hasLegalBasis: true, approved: true, current: true },
    intent: { planId: record.id, planFingerprint: p.planFingerprint, terminalKind: 'archive_transition', terminalFactId: input.inventory.inventory.archiveEvidence.latestFact.id, blobPolicyApprovalId: b.approvalId, metadataPolicyApprovalId: id(3), disposition: 'preserve_existing_lineage' } });
  const consent = { kind: 'ocs-document-family-consent-record-v1', private: true, executionAllowed: false, effectAuthorization: false, durableAuthorization: true, retentionStartApproved: true, metadataErasureAllowed: false,
    retentionClock: 'unverified', id: id(4), agencyId: agency, documentId: document, terms, requesterActorId: actor, requesterMembershipId: member, requestedAt: at,
    decision: { id: id(5), reviewerActorId: reviewer, reviewerMembershipId: reviewerMember, result: 'approve', decidedAt: at }, revocation: null,
    state: 'approved', currentness: 'observed', termsCurrent: true, participantsCurrent: true, authorizationCurrent: true };
  const event = { id: id(7), kind: 'consumed', ordinal: 2, leaseToken: id(8), leaseFence: '1', leaseSeconds: null, leaseExpiresAt: null, recordedAt: at };
  const reservation = { kind: 'ocs-document-family-reservation-v1', private: true, executionAllowed: false, effectAuthorization: false, metadataErasureAllowed: false, retentionClock: 'unverified',
    id: id(6), agencyId: agency, documentId: document, consentRequestId: consent.id, consentDecisionId: consent.decision.id, planId: record.id, termsFingerprint: terms.termsFingerprint,
    workerActorId: record.recordedActorId, recordedAt: at, state: 'consumed', lastEvent: event, commandEvent: structuredClone(event), leaseCurrent: false, consentCurrent: true };
  return { input, record, terms, consent, reservation, command: { reservationId: reservation.id, consumeEventId: event.id, termsFingerprint: terms.termsFingerprint, runtimeLease: runtime() } };
}
export function fakePool(f, hook = () => {}) {
  const queries = [], released = [];
  return { queries, released, async connect() { await hook('CONNECT'); return {
    async query(sql, args) {
      queries.push({ sql, args }); await hook(sql, args);
      const value = sql.includes('app_read_document_family_reservation') ? f.reservation : sql.includes('app_lock_document_family_consent') ? f.consent
        : sql.includes('app_read_document_family_disposition_plan') ? f.record : sql.includes('app_document_family_disposition_context') ? f.input : undefined;
      return { rows: value === undefined ? [] : [{ value }] };
    }, release(discard) { released.push(discard); },
  }; } };
}
