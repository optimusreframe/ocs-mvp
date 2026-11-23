import { createDocumentFamilyInventorySnapshot as snapshot } from './document-family-retention-inventory.js';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const hash = /^[a-f0-9]{64}$/;
const actor = '00000000-0000-4000-8000-000000000019';
const failure = code => Object.assign(new Error('Document family proposal evidence is unavailable.'), { code });
function copyProposal(raw, agencyId, storageResourceId) {
  const wire = JSON.stringify(raw);
  if (!wire || Buffer.byteLength(wire) > 16777216) throw TypeError('A bounded family proposal is required.');
  const value = JSON.parse(wire), { proposalFingerprint, ...payload } = value;
  if (value.kind !== 'ocs-document-family-retention-proposal-v1' || value.agencyId !== agencyId
    || !uuid.test(value.documentId ?? '') || value.storageResourceId !== storageResourceId || value.private !== true
    || value.executionAllowed !== false || value.durableAuthorization !== false || value.retentionStartApproved !== false
    || value.objectVersionsAreObservations !== true || !hash.test(proposalFingerprint ?? '')
    || snapshot(payload).fingerprint !== proposalFingerprint || !hash.test(value.inventoryFingerprint ?? '')
    || snapshot(value.inventory).fingerprint !== value.inventoryFingerprint || value.inventory?.agencyId !== agencyId
    || value.inventory.documentId !== value.documentId || value.inventory.executionAllowed !== false
    || value.inventory.retentionClock !== 'unverified' || value.inventory.archiveEvidence?.retentionStartApproved !== false
    || value.inventory.archiveEvidence.retentionStartAt !== null || !Array.isArray(value.inventory.observations)
    || value.inventory.observations.length > 10000 || !Array.isArray(value.inventory.objects) || value.inventory.objects.length > 10001
    || value.knownObjectCount !== value.inventory.objects.length || !Array.isArray(value.objects)
    || !Array.isArray(value.reviewRequirements) || !['inspected','no_objects','blocked'].includes(value.status))
    throw TypeError('A verified private family proposal is required.');
  return snapshot(value).inventory;
}

/** Durable review observations only; a saved record never grants execution authority. */
export function createDocumentFamilyProposalEvidence({ pool, agencyId, storageResourceId, current = () => true } = {}) {
  if (!pool || typeof pool.connect !== 'function' || !uuid.test(agencyId ?? '')
    || typeof storageResourceId !== 'string' || !storageResourceId || storageResourceId.length > 512 || typeof current !== 'function')
    throw TypeError('A fixed private family evidence context is required.');
  agencyId = agencyId.toLowerCase();
  const check = signal => {
    let live = false; try { live = current() === true; } catch {}
    if (!live) throw failure('DOCUMENT_FAMILY_EVIDENCE_CONTEXT_CHANGED');
    if (signal?.aborted) throw failure('DOCUMENT_FAMILY_EVIDENCE_ABORTED');
  };
  async function transact({ proposalId, documentId, proposal, signal }, write) {
    if (!uuid.test(proposalId ?? '') || !uuid.test(documentId ?? '') || (signal !== undefined && !(signal instanceof AbortSignal)))
      throw TypeError('A bounded private family evidence identity is required.');
    proposalId = proposalId.toLowerCase(); documentId = documentId.toLowerCase();
    check(signal);
    const frozen = write ? copyProposal(proposal, agencyId, storageResourceId) : null;
    if (write && frozen.documentId !== documentId) throw TypeError('A matching family document is required.');
    let db, open = false, discard = false;
    try {
      db = await pool.connect(); check(signal);
      open = true; await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await db.query("SET LOCAL lock_timeout='3000ms'"); await db.query("SET LOCAL statement_timeout='10000ms'");
      await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, actor]);
      await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker'); check(signal);
      const { rows } = write
        ? await db.query('SELECT public.app_record_document_family_proposal($1,$2,$3,$4::jsonb) AS evidence', [agencyId,documentId,proposalId,JSON.stringify(frozen)])
        : await db.query('SELECT public.app_read_document_family_proposal($1,$2,$3) AS evidence', [agencyId,documentId,proposalId]);
      check(signal);
      const row = rows?.[0]?.evidence;
      let output = null;
      if (row !== null) {
        if (!row || row.id !== proposalId || row.documentId !== documentId || row.recordedActorId !== actor
          || typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt)) || typeof row.inventoryCurrent !== 'boolean')
          throw failure('DOCUMENT_FAMILY_EVIDENCE_UNAVAILABLE');
        const verified = copyProposal(row.proposal,agencyId,storageResourceId);
        if (verified.documentId !== documentId || (write && snapshot(verified).fingerprint !== snapshot(frozen).fingerprint))
          throw failure('DOCUMENT_FAMILY_EVIDENCE_UNAVAILABLE');
        output = snapshot({ kind:'ocs-document-family-proposal-evidence-v1', private:true, executionAllowed:false,
          id:row.id, documentId, recordedActorId:actor, recordedAt:row.recordedAt, inventoryCurrent:row.inventoryCurrent, proposal:verified }).inventory;
      }
      check(signal); await db.query('COMMIT'); open = false; check(signal);
      return output;
    } catch (error) {
      if (open) { try { await db.query('ROLLBACK'); } catch { discard = true; } }
      check(signal);
      throw failure(error?.code === '23505' ? 'DOCUMENT_FAMILY_EVIDENCE_CONFLICT'
        : error?.code === '40001' ? 'DOCUMENT_FAMILY_EVIDENCE_CONTEXT_CHANGED'
        : error?.code === '42501' ? 'DOCUMENT_FAMILY_EVIDENCE_FORBIDDEN'
        : error?.code === '22023' || error?.code === '54000' ? 'DOCUMENT_FAMILY_EVIDENCE_INVALID' : 'DOCUMENT_FAMILY_EVIDENCE_UNAVAILABLE');
    } finally { if (db) { try { db.release(discard); } catch { throw failure('DOCUMENT_FAMILY_EVIDENCE_UNAVAILABLE'); } } }
  }
  return Object.freeze({
    save({ proposalId, proposal, signal } = {}) { return transact({ proposalId, documentId:proposal?.documentId, proposal, signal },true); },
    read(request = {}) { return transact(request,false); },
  });
}

// Pure verification shared with private planning; no pool or worker is constructed here.
export {copyProposal as verifyDocumentFamilyProposal};
