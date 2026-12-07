import { createHash } from 'node:crypto';

const limit = 100;
const isDigest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
export class CoverageError extends Error {}
export function requireEvidence(condition, reason) {
  if (!condition) throw new CoverageError(reason);
}

export function checkEndRecord(cut) {
  requireEvidence(cut?.kind === 'synthetic-claimwizard-full-export-end-v1', 'missing_terminal_record');
  requireEvidence(typeof cut.agencyId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(cut.agencyId)
    && isDigest(cut.scopeDigest) && positive(cut.generation), 'invalid_scope');
  requireEvidence(Array.isArray(cut.pages) && positive(cut.pageCount) && cut.pageCount <= limit
    && cut.pages.length === cut.pageCount && positive(cut.startCheckpoint) && positive(cut.endCheckpoint)
    && cut.endCheckpoint === cut.startCheckpoint + cut.pageCount - 1, 'incomplete_page_range');
  requireEvidence(Object.keys(cut).every(key=>['kind','agencyId','scopeDigest','generation','startCheckpoint','endCheckpoint','pages','pageCount','rowCount'].includes(key)), 'unexpected_manifest_field');
  let rows = 0;
  for (const page of cut.pages) {
    requireEvidence(positive(page?.rowCount) && page.rowCount <= 100 && isDigest(page.identityDigest), 'invalid_page_receipt');
    requireEvidence(Object.keys(page).length === 2, 'unexpected_page_field');
    rows += page.rowCount;
  }
  requireEvidence(rows === cut.rowCount, 'row_count_mismatch');
}

export async function verifiedIdentities(db, cut) {
  // Request only source identities and page coordinates. An extra page,
  // including another page at the same checkpoint, invalidates the cut.
  const {rows} = await db.query(`
    SELECT id, checkpoint_version AS checkpoint, item_count AS count,
      ARRAY(SELECT item->>'sourceRecordId' FROM jsonb_array_elements(items) WITH ORDINALITY AS r(item,n) ORDER BY n) AS ids
    FROM provider_import_review_proposals
    WHERE agency_id=$1 AND source='ClaimWizard' AND snapshot_generation=$2
    ORDER BY checkpoint_version,id LIMIT $3`, [cut.agencyId, cut.generation, limit + 1]);
  requireEvidence(rows.length === cut.pageCount, 'staged_page_count_mismatch');
  const identities = new Map();
  for (const [i, page] of rows.entries()) {
    const expected = cut.pages[i];
    requireEvidence(page.checkpoint === cut.startCheckpoint + i && page.count === expected.rowCount
      && page.ids.length === page.count, 'staged_page_mismatch');
    requireEvidence(page.ids.every(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)), 'unusable_identity');
    const hash = createHash('sha256').update(JSON.stringify(page.ids)).digest('hex');
    requireEvidence(hash === expected.identityDigest, 'staged_identity_mismatch');
    for (const [index, id] of page.ids.entries()) {
      // A duplicate has no unique origin row to present for review.
      identities.set(id, identities.has(id) ? null : {proposalId:page.id, rowNumber:index + 1});
    }
  }
  return identities;
}


// A terminal proposal is valid for the head immediately after its consumed page.
export async function isClosedClaimWizardHead(db,agencyId,source,head) {
  if(source!=='ClaimWizard' || head?.status!=='ready')return false;
  const result=await db.query(`SELECT 1 FROM public.provider_import_review_proposals
    WHERE agency_id=$1 AND source='ClaimWizard' AND snapshot_generation=$2
      AND checkpoint_version=$3 AND export_end IS NOT NULL`,
    [agencyId,head.snapshotGeneration,head.checkpointVersion-1]);
  return result.rowCount===1;
}

export async function compareClaimWizardExports(db, previous, current) {
  checkEndRecord(previous);
  checkEndRecord(current);
  requireEvidence(previous.agencyId === current.agencyId && previous.scopeDigest === current.scopeDigest, 'scope_mismatch');
  requireEvidence(previous.generation < current.generation && previous.endCheckpoint < current.startCheckpoint, 'unordered_cuts');
  const before = await verifiedIdentities(db, previous);
  const after = await verifiedIdentities(db, current);
  const status = await db.query(`
    SELECT status, snapshot_generation AS generation, checkpoint_version AS checkpoint
    FROM provider_import_source_status WHERE agency_id=$1 AND source='ClaimWizard'`, [current.agencyId]);
  const head = status.rows[0];
  requireEvidence(head?.status === 'ready' && head.generation === current.generation
    && head.checkpoint === current.endCheckpoint + 1, 'current_cut_not_at_committed_head');
  const absentForReview = [];
  let ambiguousMissing = 0;
  for (const [id, row] of before) {
    if (after.has(id)) continue;
    if (row) absentForReview.push(row);
    else ambiguousMissing++;
  }
  return {status:'reviewed', previousGeneration:previous.generation, currentGeneration:current.generation,
    absentForReview, ambiguousMissing};
}

export async function compareStoredClaimWizardExports(db, agencyId, previousGeneration, currentGeneration) {
  requireEvidence(positive(previousGeneration) && positive(currentGeneration)
    && previousGeneration < currentGeneration, 'invalid_stored_selection');
  const result = await db.query(`SELECT export_end FROM public.provider_import_review_proposals
    WHERE agency_id=$1 AND source='ClaimWizard' AND snapshot_generation IN ($2,$3)
      AND export_end IS NOT NULL ORDER BY snapshot_generation`, [agencyId,previousGeneration,currentGeneration]);
  requireEvidence(result.rowCount === 2, 'missing_stored_terminal_record');
  const [previous,current] = result.rows.map(row => row.export_end);
  requireEvidence(previous?.agencyId === agencyId && current?.agencyId === agencyId
    && previous.generation === previousGeneration && current.generation === currentGeneration, 'scope_mismatch');
  return compareClaimWizardExports(db, previous, current);
}
