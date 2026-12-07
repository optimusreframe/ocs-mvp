import { isDeepStrictEqual } from 'node:util';
import { checkEndRecord } from './claimwizard-export-coverage.js';
import { createHash } from 'node:crypto';
import { projectProviderImportRows } from './provider-import-projection.js';

const AGENCY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCES = new Set(['ClaimWizard', 'Airtable', 'Google Sheets']);
const PAGE_KEY = /^[a-f0-9]{64}$/;
const MAX_ITEMS_BYTES = 256 * 1024;

function invalid() {
  throw new Error('Provider import review proposal is invalid or unavailable.');
}

function validateScope({ agencyId, source }) {
  if (!AGENCY_UUID.test(agencyId ?? '') || !SOURCES.has(source)) invalid();
  return { agencyId: agencyId.toLowerCase(), source };
}

function serializeItems(rows) {
  let projected;
  let json;
  try {
    projected = projectProviderImportRows(rows, { allowStoredCustomFields: true });
    json = JSON.stringify(projected);
  } catch {
    invalid();
  }
  if (!Array.isArray(projected) || projected.length < 1 || projected.length > 100
    || typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_ITEMS_BYTES) invalid();
  return { projected, json, payloadHash: createHash('sha256').update(json).digest() };
}

function stageResult(row, duplicate) {
  if (!row || typeof row.id !== 'string' || !Number.isInteger(row.itemCount)
    || !Number.isFinite(new Date(row.createdAt).getTime())) invalid();
  return Object.freeze({
    id: row.id,
    itemCount: row.itemCount,
    createdAt: new Date(row.createdAt).toISOString(),
    status: 'pending_review',
    duplicate,
  });
}

/** Insert an immutable proposal using only the source projection and a deterministic page idempotency key. */
export async function stageProviderImportReviewProposal({
  database, agencyId, source, pageKey, checkpointVersion, snapshotGeneration = 1, workerRuntimeId, items, exportEnd = null,
} = {}) {
  const db = database;
  const scope = validateScope({ agencyId, source });
  if (!db || typeof db.query !== 'function' || !PAGE_KEY.test(pageKey ?? '')
    || !Number.isSafeInteger(checkpointVersion) || checkpointVersion < 1
    || !Number.isSafeInteger(snapshotGeneration) || snapshotGeneration < 1
    || !AGENCY_UUID.test(workerRuntimeId ?? '')) invalid();
  if (exportEnd !== null) {
    checkEndRecord(exportEnd);
    if (scope.source !== 'ClaimWizard' || exportEnd.agencyId !== scope.agencyId ||
      exportEnd.generation !== snapshotGeneration || exportEnd.endCheckpoint !== checkpointVersion) invalid();
  }
  const { projected, json, payloadHash } = serializeItems(items);
  const inserted = await db.query(`INSERT INTO public.provider_import_review_proposals
      (agency_id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash,export_end)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb)
    ON CONFLICT (agency_id,source,page_key) DO NOTHING
    RETURNING id,item_count AS "itemCount",created_at AS "createdAt"`,
  [scope.agencyId, scope.source, pageKey, checkpointVersion, snapshotGeneration, workerRuntimeId.toLowerCase(), json, projected.length, payloadHash, exportEnd && JSON.stringify(exportEnd)]);
  if (inserted.rows?.[0]) return stageResult(inserted.rows[0], false);

  const existing = (await db.query(`SELECT id,checkpoint_version AS "checkpointVersion",snapshot_generation AS "snapshotGeneration",item_count AS "itemCount",
      export_end AS "exportEnd",payload_hash AS "payloadHash",created_at AS "createdAt"
    FROM public.provider_import_review_proposals
    WHERE agency_id=$1 AND source=$2 AND page_key=$3`,
  [scope.agencyId, scope.source, pageKey])).rows?.[0];
  if (!existing || !isDeepStrictEqual(existing.exportEnd ?? null,exportEnd) || existing.checkpointVersion !== checkpointVersion || existing.snapshotGeneration !== snapshotGeneration || existing.itemCount !== projected.length
    || !Buffer.isBuffer(existing.payloadHash) || !existing.payloadHash.equals(payloadHash)) invalid();
  return stageResult(existing, true);
}

function validatePageScope({ database, agencyId, source, beforeCreatedAt, beforeId, limit }) {
  const scope = validateScope({ agencyId, source });
  if (!database || typeof database.query !== 'function' || !Number.isInteger(limit) || limit < 1 || limit > 100
    || ((beforeCreatedAt === null) !== (beforeId === null))) invalid();
  if (beforeCreatedAt !== null && (!Number.isFinite(Date.parse(beforeCreatedAt)) || !AGENCY_UUID.test(beforeId ?? ''))) invalid();
  return scope;
}

/** Read a bounded tenant/source page; callers must authorize the staff actor before invoking this query. */
export async function readProviderImportReviewProposals({
  database, agencyId, source, beforeCreatedAt = null, beforeId = null, limit = 25,
} = {}) {
  const scope = validatePageScope({ database, agencyId, source, beforeCreatedAt, beforeId, limit });
  const currentStatus=(await database.query(`SELECT snapshot_generation AS "snapshotGeneration"
    FROM public.provider_import_source_status WHERE agency_id=$1 AND source=$2`,[scope.agencyId,scope.source])).rows?.[0];
  if (!currentStatus) {
    // A new source has no generation yet. Check the whole scope, not just the
    // requested cursor page, so missing metadata cannot conceal stored proposals.
    const existence = (await database.query(`SELECT EXISTS (
      SELECT 1 FROM public.provider_import_review_proposals WHERE agency_id=$1 AND source=$2
    ) AS "hasProposals"`, [scope.agencyId, scope.source])).rows?.[0];
    if (existence?.hasProposals !== false) invalid();
    return Object.freeze({ items: Object.freeze([]), nextCursor: null });
  }
  const currentSnapshotGeneration = currentStatus.snapshotGeneration;
  if(!Number.isSafeInteger(currentSnapshotGeneration)||currentSnapshotGeneration<1)invalid();
  const rows = (await database.query(`SELECT id,source,page_key AS "pageKey",checkpoint_version AS "checkpointVersion",
      snapshot_generation AS "snapshotGeneration",
      items,item_count AS "itemCount",created_at AS "createdAt",
      to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorCreatedAt"
    FROM public.provider_import_review_proposals
    WHERE agency_id=$1 AND source=$2
      AND ($3::timestamptz IS NULL OR (created_at,id)<($3::timestamptz,$4::uuid))
    ORDER BY created_at DESC,id DESC LIMIT $5`,
  [scope.agencyId, scope.source, beforeCreatedAt, beforeId, limit + 1])).rows;
  if (!Array.isArray(rows) || rows.length > limit + 1) invalid();
  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const last = pageRows.at(-1);
  return Object.freeze({
    items: Object.freeze(pageRows.map((row) => {
      const item = stageResult({ id: row.id, itemCount: row.itemCount, createdAt: row.createdAt }, false);
      if (!PAGE_KEY.test(row.pageKey ?? '') || !Number.isSafeInteger(row.checkpointVersion)
        || !Number.isSafeInteger(row.snapshotGeneration)
        || !Array.isArray(row.items) || row.items.length !== row.itemCount) invalid();
    const projected = projectProviderImportRows(row.items, { allowStoredCustomFields: true });
      return Object.freeze({ ...item, status: row.snapshotGeneration===currentSnapshotGeneration?'pending_review':'stale', source: scope.source, pageKey: row.pageKey,
        checkpointVersion: row.checkpointVersion, snapshotGeneration:row.snapshotGeneration, items: Object.freeze(projected.map((value) => Object.freeze(value))) });
    })),
    nextCursor: hasMore && last ? Object.freeze({ createdAt: last.cursorCreatedAt, id: last.id }) : null,
  });
}

function projectProposalSummary(row, source) {
  if (row.snapshotGeneration > row.currentGeneration || row.checkpointVersion > row.currentVersion) invalid();
  if (row.batchId && (row.batchSource !== source || row.batchMode !== 'provider_sync_review'
    || row.batchItemCount > row.itemCount || !row.batchStatus)) invalid();

  const conversion = row.batchId === null ? null : {
    batchId: row.batchId, status: row.batchStatus, version: row.batchVersion,
    itemCount: row.batchItemCount, updatedAt: row.batchUpdatedAt.toISOString(),
    decidedAt: row.batchDecidedAt?.toISOString() ?? null,
  };
  return {
    id: row.id, source, checkpointVersion: row.checkpointVersion, snapshotGeneration: row.snapshotGeneration,
    itemCount: row.itemCount, status: row.snapshotGeneration === row.currentGeneration ? 'pending_review' : 'stale',
    createdAt: row.createdAt.toISOString(), conversion,
  };
}

export const providerExceptionSelections = Object.freeze(['exceptions', 'pending_exceptions', 'corrected_exceptions']);

// A hidden correction is historical evidence, so it must never reappear as pending.
// Use one EXISTS per proposal before keyset pagination, even if multiple ordinals qualify.
function correctionFilter(selection) {
  const origin = 'c.agency_id=e.agency_id AND c.proposal_id=e.proposal_id AND c.row_number=e.row_number';
  if (selection === 'pending_exceptions') {
    return `AND NOT EXISTS (SELECT 1 FROM public.provider_import_exception_corrections c WHERE ${origin})`;
  }
  if (selection === 'corrected_exceptions') {
    return `AND EXISTS (SELECT 1 FROM public.provider_import_exception_corrections c
      WHERE ${origin} AND ($6::boolean OR NOT c.target_has_mortgage))`;
  }
  return '';
}

/** Read proposal and conversion metadata in one MVCC snapshot, including an empty or retired page. */
export async function readProviderImportProposalSummaries({
  database, agencyId, source, beforeCreatedAt = null, beforeId = null, limit = 25, selection = null, mortgageVisible = false,
} = {}) {
  const scope = validatePageScope({ database, agencyId, source, beforeCreatedAt, beforeId, limit });
  if (![null, 'partial', ...providerExceptionSelections].includes(selection) || typeof mortgageVisible !== 'boolean') invalid();
  const params = [scope.agencyId, scope.source, beforeCreatedAt, beforeId, limit + 1];
  let selectionFilter = '';
  if (selection === 'partial') {
    selectionFilter = `AND EXISTS (
        SELECT 1 FROM public.provider_import_review_conversions selected
        JOIN public.import_batches batch ON batch.agency_id=selected.agency_id AND batch.id=selected.batch_id
        WHERE selected.agency_id=p.agency_id AND selected.proposal_id=p.id AND batch.item_count<p.item_count
      )`;
  }
  if (providerExceptionSelections.includes(selection)) {
    selectionFilter = `AND EXISTS (
        SELECT 1 FROM public.provider_import_review_exceptions e
        WHERE e.agency_id=p.agency_id AND e.proposal_id=p.id AND ($6::boolean OR NOT e.has_mortgage)
          ${correctionFilter(selection)}
      )`;
    params.push(mortgageVisible);
  }
  const { rows } = await database.query(`WITH scope AS (SELECT $1::uuid AS agency_id, $2::text AS source),
    page AS (
      SELECT p.agency_id,p.id,p.created_at,p.checkpoint_version,p.snapshot_generation,p.item_count
      FROM public.provider_import_review_proposals p JOIN scope USING (agency_id,source)
      WHERE ($3::timestamptz IS NULL OR (p.created_at,p.id)<($3::timestamptz,$4::uuid))
      ${selectionFilter}
      ORDER BY p.created_at DESC,p.id DESC LIMIT $5
    )
    SELECT s.snapshot_generation AS "currentGeneration",s.checkpoint_version AS "currentVersion",
      CASE WHEN s.agency_id IS NULL THEN EXISTS (
        SELECT 1 FROM public.provider_import_review_proposals p
        WHERE p.agency_id=scope.agency_id AND p.source=scope.source
      ) ELSE false END AS "missingStatus",
      p.id,p.created_at AS "createdAt",p.checkpoint_version AS "checkpointVersion",
      p.snapshot_generation AS "snapshotGeneration",p.item_count AS "itemCount",
      to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorCreatedAt",
      c.batch_id AS "batchId",b.source AS "batchSource",b.source_mode AS "batchMode",b.status AS "batchStatus",
      b.version AS "batchVersion",b.item_count AS "batchItemCount",b.updated_at AS "batchUpdatedAt",b.decided_at AS "batchDecidedAt"
    FROM scope LEFT JOIN public.provider_import_source_status s USING (agency_id,source)
    LEFT JOIN page p ON p.agency_id=scope.agency_id
    LEFT JOIN public.provider_import_review_conversions c ON c.agency_id=p.agency_id AND c.proposal_id=p.id
    LEFT JOIN public.import_batches b ON b.agency_id=c.agency_id AND b.id=c.batch_id
    ORDER BY p.created_at DESC,p.id DESC`, params);

  // Keep the scope row when this page is empty: a cursor must not hide an orphaned source.
  if (!rows.length || rows[0].missingStatus !== false) invalid();
  if (rows[0].id === null) return { items: [], nextCursor: null };
  const items = rows.map(row => projectProposalSummary(row, scope.source));
  const last = rows[limit - 1];
  return {
    items: items.slice(0, limit),
    nextCursor: rows.length > limit ? { createdAt: last.cursorCreatedAt, id: last.id } : null,
  };
}
