import { createDocumentFamilyInventorySnapshot } from './document-family-retention-inventory.js';
import { assertDocumentBlobRemovalWorkerStorageAdapter, inspectDocumentBlobObject } from './document-blob-storage-lifecycle.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
const ownFailure = Symbol('family-proposal-failure');
const maxBytes = 50 * 1024 * 1024;
const positive = n => Number.isSafeInteger(n) && n > 0;
function failure(code) {
  return Object.assign(new Error('Document family retention proposal is unavailable.'), { code, [ownFailure]: true });
}
const fail = code => { throw failure(code); };

/** Review only: no database transaction spans storage IO, and no deletion/receipt method is used. */
export function createDocumentFamilyRetentionProposal({ readInventory, storageAdapter, tenantStorageBinding, agencyId,
  current = () => true, inspectionTimeoutMs = 10000 } = {}) {
  if (!uuid.test(agencyId ?? '') || typeof readInventory !== 'function' || typeof current !== 'function'
    || !Number.isSafeInteger(inspectionTimeoutMs) || inspectionTimeoutMs < 100 || inspectionTimeoutMs > 30000)
    throw TypeError('A bounded tenant family proposal context is required.');
  agencyId = agencyId.toLowerCase();
  assertDocumentBlobRemovalWorkerStorageAdapter(storageAdapter, { tenantStorageBinding, agencyId });
  const resourceId = storageAdapter.resourceId, pending = new Set();
  let disposed = false;
  const live = () => { try { const permitted = current() === true; return !disposed && permitted; } catch { return false; } };

  function snapshot(raw, documentId, limit) {
    if (raw?.kind !== 'ocs-document-family-retention-inventory-v1' || raw.private !== true || raw.executionAllowed !== false
      || typeof raw.fingerprint !== 'string' || !hash.test(raw.fingerprint)) fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
    const copy = createDocumentFamilyInventorySnapshot(raw.inventory), i = copy.inventory;
    if (copy.fingerprint !== raw.fingerprint || i?.agencyId !== agencyId || i.documentId !== documentId
      || i.executionAllowed !== false || i.coverage !== 'observed_only' || i.retentionClock !== 'unverified'
      || i.storageInspection !== 'not_performed' || i.metadataDisposition !== 'review_required'
      || !positive(i.documentVersion) || !positive(i.visibilityRevision)
      || !['metadata_only','quarantined','available_internal','archived'].includes(i.status)
      || !['internal','customer'].includes(i.visibility)
      || i.archiveEvidence?.retentionStartApproved !== false || i.archiveEvidence.retentionStartAt !== null
      || !Array.isArray(i.observations) || i.observations.length > limit || !Array.isArray(i.objects) || i.objects.length > limit + 1)
      fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
    const observations = new Map(), keys = new Set(), covered = new Set();
    for (const row of i.observations) {
      if (!uuid.test(row?.artifactId ?? '') || observations.has(row.artifactId) || typeof row.storageKey !== 'string') fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
      observations.set(row.artifactId, row.storageKey);
    }
    for (const object of i.objects) {
      if (!object || typeof object.storageKey !== 'string' || !object.storageKey || object.storageKey.length > 1024 || keys.has(object.storageKey)
        || typeof object.identityConflict !== 'boolean' || typeof object.locatorSupported !== 'boolean' || typeof object.hasCurrentReference !== 'boolean'
        || !Array.isArray(object.artifactIds) || object.artifactIds.length > limit
        || ['foreignCurrentDocumentCount','foreignVersionObservationCount','foreignExportCount'].some(k => !Number.isSafeInteger(object[k]) || object[k] < 0))
        fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
      keys.add(object.storageKey);
      if (!object.identityConflict && (typeof object.contentSha256 !== 'string' || !hash.test(object.contentSha256)
        || !positive(object.byteSize) || object.byteSize > maxBytes)) fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
      for (const id of object.artifactIds) {
        if (!observations.has(id) || observations.get(id) !== object.storageKey || covered.has(id)) fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
        covered.add(id);
      }
    }
    if (covered.size !== observations.size) fail('DOCUMENT_FAMILY_PROPOSAL_INVALID');
    return copy;
  }

  const supported = object => {
    const parts = object.storageKey.split('/');
    return object.locatorSupported && parts.length === 3 && parts[0] === agencyId && uuid.test(parts[1])
      && /^[a-f0-9]{64}\.quarantine$/.test(parts[2]);
  };
  function proposal(base, documentId, status, reason, objects) {
    const i = base.inventory, requirements = ['retention_start_approval','metadata_lineage_disposition','durable_authorization_and_receipts'];
    if (i.policy?.approved !== true) requirements.push('policy_unapproved');
    if ((i.activeHolds?.document_blob ?? 0) > 0 || (i.activeHolds?.document_metadata ?? 0) > 0) requirements.push('active_document_holds');
    if (i.objects.some(o => o.foreignCurrentDocumentCount + o.foreignVersionObservationCount + o.foreignExportCount > 0)) requirements.push('foreign_references');
    if (i.status !== 'archived') requirements.push('document_not_archived');
    if (i.visibility !== 'internal') requirements.push('document_shared');
    const value = { kind: 'ocs-document-family-retention-proposal-v1', private: true, executionAllowed: false,
      agencyId, documentId, storageResourceId: resourceId, status, reason, inventoryFingerprint: base.fingerprint,
      inventory: i, knownObjectCount: i.objects.length, objects, retentionStartApproved: false,
      durableAuthorization: false, objectVersionsAreObservations: true, reviewRequirements: requirements };
    const frozen = createDocumentFamilyInventorySnapshot(value);
    return Object.freeze({ ...frozen.inventory, proposalFingerprint: frozen.fingerprint });
  }

  return Object.freeze({
    async propose({ documentId, limit = 1000, signal } = {}) {
      if (!uuid.test(documentId ?? '') || !Number.isSafeInteger(limit) || limit < 1 || limit > 10000
        || (signal !== undefined && !(signal instanceof AbortSignal))) throw TypeError('A bounded family proposal request is required.');
      documentId = documentId.toLowerCase();
      const controller = new AbortController(); pending.add(controller);
      let timedOut = false, timer;
      const forwardAbort = () => controller.abort();
      if (signal?.aborted) controller.abort(); else signal?.addEventListener('abort', forwardAbort, { once: true });
      const check = () => {
        if (!live()) fail('DOCUMENT_FAMILY_PROPOSAL_CONTEXT_CHANGED');
        if (controller.signal.aborted) fail(timedOut ? 'DOCUMENT_FAMILY_PROPOSAL_TIMED_OUT' : 'DOCUMENT_FAMILY_PROPOSAL_ABORTED');
      };
      async function inspect(object) {
        check();
        let abort;
        const interrupted = new Promise((_, reject) => {
          abort = () => reject(failure('DOCUMENT_FAMILY_PROPOSAL_ABORTED'));
          controller.signal.addEventListener('abort', abort, { once: true });
          if (controller.signal.aborted) abort();
        });
        const operation = Promise.resolve().then(() => { check(); return inspectDocumentBlobObject(storageAdapter, object, { signal: controller.signal }); });
        try { return await Promise.race([operation, interrupted]); }
        finally { controller.signal.removeEventListener('abort', abort); }
      }
      try {
        check();
        const raw = await readInventory({ documentId, limit }); check();
        if (raw === null) return null;
        const before = snapshot(raw, documentId, limit), objects = [...before.inventory.objects].sort((a,b) => a.storageKey < b.storageKey ? -1 : a.storageKey > b.storageKey ? 1 : 0);
        let reason = objects.some(o => o.identityConflict) ? 'identity_conflict' : objects.some(o => !supported(o)) ? 'unsupported_locator' : null;
        const matched = [];
        if (!reason && objects.length) {
          timer = setTimeout(() => { timedOut = true; controller.abort(); }, inspectionTimeoutMs);
          try {
            for (const object of objects) {
              const result = await inspect(object); check();
              if (result.status !== 'matched') { reason = 'object_not_matched'; break; }
              matched.push(Object.freeze({ storageKey: result.storageKey, objectVersion: result.objectVersion,
                contentSha256: result.contentSha256, byteSize: result.byteSize, artifactIds: [...object.artifactIds] }));
            }
          } finally { clearTimeout(timer); timer = undefined; }
        }
        check();
        const afterRaw = await readInventory({ documentId, limit }); check();
        if (afterRaw === null) fail('DOCUMENT_FAMILY_PROPOSAL_CONTEXT_CHANGED');
        const after = snapshot(afterRaw, documentId, limit);
        if (after.fingerprint !== before.fingerprint) fail('DOCUMENT_FAMILY_PROPOSAL_CONTEXT_CHANGED');
        check();
        return proposal(after, documentId, reason ? 'blocked' : objects.length ? 'inspected' : 'no_objects', reason, reason ? [] : matched);
      } catch (error) {
        check();
        if (error?.[ownFailure]) throw error;
        throw failure('DOCUMENT_FAMILY_PROPOSAL_UNAVAILABLE');
      } finally {
        clearTimeout(timer); pending.delete(controller); signal?.removeEventListener('abort', forwardAbort);
      }
    },
    dispose() { disposed = true; for (const controller of pending) controller.abort(); },
  });
}
