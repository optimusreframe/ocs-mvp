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
  database, agencyId, source, pageKey, checkpointVersion, snapshotGeneration = 1, workerRuntimeId, items,
} = {}) {
  const db = database;
  const scope = validateScope({ agencyId, source });
  if (!db || typeof db.query !== 'function' || !PAGE_KEY.test(pageKey ?? '')
    || !Number.isSafeInteger(checkpointVersion) || checkpointVersion < 1
    || !Number.isSafeInteger(snapshotGeneration) || snapshotGeneration < 1
    || !AGENCY_UUID.test(workerRuntimeId ?? '')) invalid();
  const { projected, json, payloadHash } = serializeItems(items);
  const inserted = await db.query(`INSERT INTO public.provider_import_review_proposals
      (agency_id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
    ON CONFLICT (agency_id,source,page_key) DO NOTHING
    RETURNING id,item_count AS "itemCount",created_at AS "createdAt"`,
  [scope.agencyId, scope.source, pageKey, checkpointVersion, snapshotGeneration, workerRuntimeId.toLowerCase(), json, projected.length, payloadHash]);
  if (inserted.rows?.[0]) return stageResult(inserted.rows[0], false);

  const existing = (await db.query(`SELECT id,checkpoint_version AS "checkpointVersion",snapshot_generation AS "snapshotGeneration",item_count AS "itemCount",
      payload_hash AS "payloadHash",created_at AS "createdAt"
    FROM public.provider_import_review_proposals
    WHERE agency_id=$1 AND source=$2 AND page_key=$3`,
  [scope.agencyId, scope.source, pageKey])).rows?.[0];
  if (!existing || existing.checkpointVersion !== checkpointVersion || existing.snapshotGeneration !== snapshotGeneration || existing.itemCount !== projected.length
    || !Buffer.isBuffer(existing.payloadHash) || !existing.payloadHash.equals(payloadHash)) invalid();
  return stageResult(existing, true);
}

/** Read a bounded tenant/source page; callers must authorize the staff actor before invoking this query. */
export async function readProviderImportReviewProposals({
  database, agencyId, source, beforeCreatedAt = null, beforeId = null, limit = 25,
} = {}) {
  const scope = validateScope({ agencyId, source });
  if (!database || typeof database.query !== 'function' || !Number.isInteger(limit) || limit < 1 || limit > 100
    || ((beforeCreatedAt === null) !== (beforeId === null))) invalid();
  if (beforeCreatedAt !== null && (!Number.isFinite(Date.parse(beforeCreatedAt)) || !AGENCY_UUID.test(beforeId ?? ''))) invalid();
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
