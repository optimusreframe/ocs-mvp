import { fail } from './errors.js';
import { evaluateRetentionEligibility } from './retention-policy.js';

export const DOCUMENT_BLOB_DELETION_STATES = Object.freeze([
  'pending',
  'leased',
  'retry_wait',
  'reconcile_required',
  'bytes_removed',
  'metadata_redacted',
  'cancelled',
]);

const sha256Pattern = /^[0-9a-f]{64}$/;
const objectVersionPattern = /^[A-Za-z0-9._:-]{1,512}$/;
const intentIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const invalidTransition = () => fail('INVALID_DOCUMENT_BLOB_LIFECYCLE_TRANSITION', 'The document blob deletion transition is not allowed.', 409);

/**
 * Fail-closed candidate gate for a future document blob deletion worker.
 * This is a pure decision only. It never mutates metadata or calls storage.
 */
export function evaluateDocumentBlobDeletionCandidate({
  document,
  policy,
  approval,
  retentionStartedAt,
  objectVersion,
  hasLegalHold = false,
  preserveLineage = false,
  now = Date.now(),
} = {}) {
  if (!document || typeof document !== 'object') fail('VALIDATION_ERROR', 'A document snapshot is required.', 422);
  if (typeof document.id !== 'string' || !document.id || typeof document.agencyId !== 'string' || !document.agencyId
    || !Number.isSafeInteger(document.version) || document.version < 1) {
    return { eligible: false, reason: 'document_identity_snapshot_incomplete' };
  }
  if (document.status !== 'archived' || document.scanStatus !== 'clean' || document.visibility !== 'internal') {
    return { eligible: false, reason: 'document_not_archived_clean_internal' };
  }
  if (typeof document.storageKey !== 'string' || !document.storageKey.trim()
    || !sha256Pattern.test(document.contentSha256 ?? '')
    || !Number.isSafeInteger(document.byteSize) || document.byteSize < 1) {
    return { eligible: false, reason: 'document_content_snapshot_incomplete' };
  }
  if (!objectVersionPattern.test(objectVersion ?? '')) return { eligible: false, reason: 'object_version_unavailable' };
  if (document.hasTemplateProvenance === true && preserveLineage !== true) {
    return { eligible: false, reason: 'lineage_disposition_required' };
  }
  if (!policy || policy.dataClass !== 'document_blob' || policy.status !== 'active'
    || !Number.isSafeInteger(policy.version) || policy.version < 1
    || typeof policy.createdBy !== 'string' || !policy.createdBy
    || typeof policy.updatedBy !== 'string' || !policy.updatedBy) {
    return { eligible: false, reason: 'policy_not_active' };
  }
  if (!approval || typeof approval.id !== 'string' || !approval.id
    || typeof approval.approvedBy !== 'string' || !approval.approvedBy
    || approval.dataClass !== 'document_blob' || approval.isCurrent !== true
    || approval.policyVersion !== policy.version || approval.approvedBy === policy.createdBy
    || approval.approvedBy === policy.updatedBy) {
    return { eligible: false, reason: 'independent_current_approval_required' };
  }
  const eligibility = evaluateRetentionEligibility({
    dataClass: 'document_blob', policy, retentionStartedAt, now, hasLegalHold,
  });
  if (!eligibility.eligible) return eligibility;
  return {
    eligible: true,
    reason: 'approved_retention_elapsed',
    cutoffAt: eligibility.cutoffAt,
    snapshot: {
      documentId: document.id,
      agencyId: document.agencyId,
      storageKey: document.storageKey,
      objectVersion,
      contentSha256: document.contentSha256,
      byteSize: document.byteSize,
      documentVersion: document.version,
      policyVersion: policy.version,
      approvalId: approval.id,
      approvalVersion: approval.policyVersion,
      preserveLineage: preserveLineage === true,
    },
  };
}

/**
 * Pure, fenced state transition for a future two-phase blob removal worker.
 * `bytes_removed` is irreversible; cancellation/restoration ends before it.
 */
export function transitionDocumentBlobDeletionIntent(current, event = {}) {
  if (!current || typeof current !== 'object' || !intentIdPattern.test(current.id ?? '')
    || typeof current.documentId !== 'string' || !current.documentId
    || !objectVersionPattern.test(current.objectVersion ?? '') || !sha256Pattern.test(current.contentSha256 ?? '')
    || typeof current.preserveLineage !== 'boolean'
    || !DOCUMENT_BLOB_DELETION_STATES.includes(current.status)
    || !Number.isSafeInteger(current.version) || current.version < 1) {
    fail('VALIDATION_ERROR', 'The document blob deletion intent is invalid.', 422);
  }
  if (!event || typeof event !== 'object' || event.expectedVersion !== current.version) invalidTransition();

  const expiredLease = current.status === 'leased' && isoInstant(current.leaseUntil) && isoInstant(event.now)
    && Date.parse(current.leaseUntil) <= Date.parse(event.now);
  if ((['pending', 'retry_wait'].includes(current.status) || expiredLease) && event.type === 'lease') {
    if (typeof event.workerId !== 'string' || !intentIdPattern.test(event.workerId)
      || !Number.isSafeInteger(event.fence) || event.fence <= (current.fence ?? 0)
      || !isoInstant(event.leaseUntil) || !isoInstant(event.now)
      || Date.parse(event.leaseUntil) <= Date.parse(event.now)) invalidTransition();
    return { ...current, status: 'leased', workerId: event.workerId, fence: event.fence, leaseUntil: event.leaseUntil, version: current.version + 1 };
  }

  if (['pending', 'retry_wait'].includes(current.status) && event.type === 'cancel') {
    if (typeof event.actorId !== 'string' || !intentIdPattern.test(event.actorId) || !isoInstant(event.now)
      || typeof event.reason !== 'string' || !event.reason.trim() || event.reason.length > 240) invalidTransition();
    return { ...current, status: 'cancelled', cancelledBy: event.actorId, cancelledAt: event.now, cancelReason: event.reason.trim(), version: current.version + 1 };
  }

  if (current.status === 'leased' && event.fence === current.fence && event.workerId === current.workerId
    && isoInstant(event.now) && Date.parse(event.now) <= Date.parse(current.leaseUntil)) {
    if (event.type === 'retry' && event.outcome === 'still_present') {
      if (!isoInstant(event.retryAt) || Date.parse(event.retryAt) <= Date.parse(event.now)) invalidTransition();
      return { ...current, status: 'retry_wait', workerId: null, leaseUntil: null, retryAt: event.retryAt, version: current.version + 1 };
    }
    if (event.type === 'retry' && event.outcome === 'ambiguous') {
      return { ...current, status: 'reconcile_required', workerId: null, leaseUntil: null, version: current.version + 1 };
    }
  }

  if (current.status === 'reconcile_required' && event.type === 'retry' && event.outcome === 'still_present'
    && event.objectVersion === current.objectVersion && isoInstant(event.now) && isoInstant(event.retryAt)
    && Date.parse(event.retryAt) > Date.parse(event.now)) {
    return { ...current, status: 'retry_wait', retryAt: event.retryAt, version: current.version + 1 };
  }

  if (['leased', 'reconcile_required'].includes(current.status) && event.type === 'bytes_removed') {
    const receipt = event.receipt;
    if (!receipt || receipt.verified !== true || receipt.intentId !== current.id
      || receipt.objectVersion !== current.objectVersion || receipt.contentSha256 !== current.contentSha256
      || receipt.deleted !== true || !isoInstant(receipt.completedAt)) invalidTransition();
    if (current.status === 'leased' && (event.fence !== current.fence || event.workerId !== current.workerId
      || !isoInstant(event.now) || Date.parse(event.now) > Date.parse(current.leaseUntil))) invalidTransition();
    return { ...current, status: 'bytes_removed', removalReceipt: receipt, workerId: null, leaseUntil: null, version: current.version + 1 };
  }

  if (current.status === 'bytes_removed' && event.type === 'redact_metadata') {
    if (!event.auditReceipt || event.auditReceipt.intentId !== current.id
      || event.auditReceipt.objectId !== current.documentId || event.auditReceipt.result !== 'success'
      || event.preserveLineage !== current.preserveLineage || !isoInstant(event.now)) invalidTransition();
    return { ...current, status: 'metadata_redacted', metadataRedactedAt: event.now, auditReceipt: event.auditReceipt, version: current.version + 1 };
  }

  invalidTransition();
}
