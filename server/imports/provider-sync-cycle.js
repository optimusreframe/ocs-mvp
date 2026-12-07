import { checkEndRecord, verifiedIdentities } from './claimwizard-export-coverage.js';
import { createHash } from 'node:crypto';
import {
  advanceEncryptedProviderCheckpoint,
  beginProviderImportAttempt,
  consumeProviderImportRestartRequest,
  finishProviderImportAttempt,
  recordProviderImportSourceStatus,
  readEncryptedProviderCheckpoint,
} from './provider-cursor-repository.js';
import { projectProviderImportRows } from './provider-import-projection.js';
import { ProviderSourceChangedError } from './provider-source-change.js';

const SOURCES = new Set(['ClaimWizard', 'Airtable', 'Google Sheets']);
const AGENCY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PAGE_BYTES = 256 * 1024;
const MAX_PAGE_ITEMS = 100;
const DEFAULT_READ_TIMEOUT_MS = 15_000;

function invalid() {
  throw new Error('Provider sync page could not be processed safely.');
}

function scrubPage(page) {
  if (!page || typeof page !== 'object' || Array.isArray(page)) return;
  if (Array.isArray(page.items)) {
    try {
      for (let index = 0; index < page.items.length; index += 1) page.items[index] = null;
      page.items.length = 0;
    } catch {}
  }
  try { page.nextCursor = null; } catch {}
  try { page.cursorExpiresAt = null; } catch {}
}

function pageBytes(page) {
  let serialized;
  try { serialized = JSON.stringify(page); } catch { invalid(); }
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_PAGE_BYTES) invalid();
  return Buffer.from(serialized, 'utf8');
}

function validatePage(page, source) {
  if (!page || typeof page !== 'object' || Array.isArray(page)
    || Object.getPrototypeOf(page) !== Object.prototype
    || !(Object.keys(page).sort().join(',') === 'cursorExpiresAt,items,nextCursor'
      || (source === 'ClaimWizard' && Object.keys(page).sort().join(',') === 'cursorExpiresAt,exportEnd,items,nextCursor'))
    || !Array.isArray(page.items) || page.items.length > MAX_PAGE_ITEMS
    || typeof page.nextCursor !== 'string' || page.nextCursor.length < 1 || page.nextCursor.length > 4096
    || typeof page.cursorExpiresAt !== 'string' || !Number.isFinite(Date.parse(page.cursorExpiresAt))
    || new Date(page.cursorExpiresAt).toISOString() !== page.cursorExpiresAt) invalid();
  const bytes = pageBytes(page);
  try {
    const clone = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(clone.items) || clone.items.length !== page.items.length) invalid();
    return clone;
  } catch {
    invalid();
  } finally {
    bytes.fill(0);
  }
}

async function readProviderPage({ adapter, request, signal, timeoutMs }) {
  if (signal?.aborted) invalid();
  const controller = new AbortController();
  let rejectCallerAbort;
  let discardResult = false;
  const abort = () => {
    discardResult = true;
    controller.abort();
    rejectCallerAbort?.(new Error('aborted'));
  };
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  let timer;
  const read = Promise.resolve().then(() => adapter.readPage(Object.freeze({ ...request, signal: controller.signal })));
  read.then((page) => { if (discardResult) scrubPage(page); }, () => {});
  try {
    const callerAbort = new Promise((_, reject) => { rejectCallerAbort = reject; });
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        discardResult = true;
        controller.abort();
        reject(new Error('timeout'));
      }, timeoutMs);
    });
    const page = await Promise.race([read, timeout, callerAbort]);
    if (signal?.aborted) { scrubPage(page); invalid(); }
    return page;
  } catch (error) {
    if (error instanceof ProviderSourceChangedError) throw error;
    invalid();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    rejectCallerAbort = undefined;
  }
}

function makePageKey({ agencyId, source, checkpoint }) {
  return createHash('sha256')
    .update(`${agencyId}\u0000${source}\u0000${checkpoint.version}\u0000${checkpoint.cursor}`)
    .digest('hex');
}

async function loadProviderFieldSchema(database, agencyId, source) {
  for (const entityType of ['claim', 'client']) {
    await database.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`ocs-custom-fields:${agencyId}:${entityType}`]);
  }
  const stored = (await database.query(
    'SELECT version,mappings FROM public.provider_import_field_mappings WHERE agency_id=$1 AND source=$2',
    [agencyId, source],
  )).rows?.[0];
  const version = stored?.version ?? 1;
  const mappings = stored?.mappings ?? [];
  if (!Number.isSafeInteger(version) || version < 1 || !Array.isArray(mappings) || mappings.length > 50) invalid();
  const ids = mappings.map((mapping) => mapping?.fieldId);
  if (ids.some((id) => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) invalid();
  const definitions = ids.length ? (await database.query(
    `SELECT id,entity_type AS "entityType",field_key AS "fieldKey",field_type AS "fieldType",
        options,required,classification,status,version
      FROM public.agency_custom_fields WHERE agency_id=$1 AND id=ANY($2::uuid[])
        AND status='active' AND classification<>'restricted'`,
    [agencyId, ids],
  )).rows : [];
  const definitionsById = new Map(definitions.map((field) => [field.id, { ...field, canEdit: true }]));
  const normalizedMappings = mappings.map((mapping) => {
    const field = definitionsById.get(mapping.fieldId);
    if (!field || field.entityType !== mapping.entityType || field.fieldKey !== mapping.fieldKey
      || field.version !== mapping.fieldVersion) invalid();
    return { sourceField: mapping.sourceField, entityType: mapping.entityType, fieldKey: mapping.fieldKey, fieldId: mapping.fieldId };
  });
  return { version, mappings: normalizedMappings, definitions };
}

/**
 * Reads and commits one page. `commitPage` must persist only reviewed/projected fields
 * through the provided tenant transaction; its write and encrypted cursor advance
 * commit or roll back together.
 */
export async function runProviderSyncPage({
  agencyId,
  source,
  database,
  keyRing,
  adapter,
  commitPage,
  signal,
  readTimeoutMs = DEFAULT_READ_TIMEOUT_MS,
  now = new Date(),
} = {}) {
  if (!AGENCY_UUID.test(agencyId ?? '') || !SOURCES.has(source)
    || !database || typeof database.query !== 'function' || typeof database.withTenantTransaction !== 'function'
    || typeof adapter?.readPage !== 'function' || typeof commitPage !== 'function'
    || (signal && !(signal instanceof AbortSignal))
    || !Number.isInteger(readTimeoutMs) || readTimeoutMs < 10 || readTimeoutMs > 30_000) invalid();
  if (signal?.aborted) return Object.freeze({ status: 'stopped', processed: 0 });

  let checkpoint;
  try {
    const restart = await database.withTenantTransaction((transaction) => consumeProviderImportRestartRequest({
      database: transaction, agencyId, source, keyRing, now,
    }));
    if (restart?.status === 'source_changed') return Object.freeze({ status: 'source_changed', processed: 0 });
    if (restart?.status === 'superseded') return Object.freeze({ status: 'stopped', processed: 0 });
  } catch { invalid(); }
  try {
    checkpoint = await readEncryptedProviderCheckpoint({ database, agencyId, source, keyRing });
  } catch { invalid(); }
  if (checkpoint?.sealed) return Object.freeze({status:'stopped', processed:0});
  const current = new Date(now);
  if (!checkpoint || checkpoint.status !== 'ready' || !Number.isFinite(current.getTime())
    || new Date(checkpoint.cursorExpiresAt).getTime() <= current.getTime()) invalid();

  let sourcePage;
  let projectedPage;
  let importRows;
  let pageKey;
  let attempt;
  try {
    await database.withTenantTransaction(async (transaction) => {
      await recordProviderImportSourceStatus({ database: transaction, agencyId, source, status: 'ready',
        checkpointVersion: checkpoint.version, snapshotGeneration: checkpoint.snapshotGeneration, now: current });
      attempt = await beginProviderImportAttempt({ database: transaction, agencyId, source,
        checkpointVersion: checkpoint.version, snapshotGeneration: checkpoint.snapshotGeneration, now: current });
    });
    try {
      sourcePage = await readProviderPage({
        adapter,
        request: { agencyId: agencyId.toLowerCase(), source, cursor: checkpoint.cursor, accessMode: 'read_only' },
        signal,
        timeoutMs: readTimeoutMs,
      });
    } catch (error) {
      if (source === 'Google Sheets' && error instanceof ProviderSourceChangedError) {
        await database.withTenantTransaction(async (transaction) => {
          await recordProviderImportSourceStatus({ database: transaction, agencyId, source, status: 'source_changed',
            checkpointVersion: checkpoint.version, snapshotGeneration: checkpoint.snapshotGeneration, now: current });
          await finishProviderImportAttempt({ database: transaction, agencyId, source, attemptId: attempt.id,
            result: 'source_changed', now: current });
        });
        return Object.freeze({ status: 'source_changed', processed: 0 });
      }
      throw error;
    }
    projectedPage = validatePage(sourcePage, source);
    if (Object.hasOwn(projectedPage, 'exportEnd')) {
      checkEndRecord(projectedPage.exportEnd);
      const end = projectedPage.exportEnd;
      if (end.agencyId !== agencyId.toLowerCase() || end.generation !== checkpoint.snapshotGeneration || end.endCheckpoint !== checkpoint.version) invalid();
    }
    // Validate the fixed OCS projection before opening a transaction; custom
    // mappings are then applied from the same cloned source page after loading
    // the tenant's current, RLS-scoped schema inside the transaction.
    projectProviderImportRows(projectedPage.items);
    pageKey = makePageKey({ agencyId: agencyId.toLowerCase(), source, checkpoint });
    if (signal?.aborted) invalid();
    const advanced = await database.withTenantTransaction(async (transaction) => {
      if (!transaction || typeof transaction.query !== 'function') invalid();
      const latest = await readEncryptedProviderCheckpoint({ database: transaction, agencyId, source, keyRing });
      if (!latest || latest.sealed || latest.version !== checkpoint.version || latest.cursor !== checkpoint.cursor || latest.status !== 'ready') invalid();
      const fieldSchema = await loadProviderFieldSchema(transaction, agencyId.toLowerCase(), source);
      importRows = projectProviderImportRows(projectedPage.items, {
        customFieldMappings: fieldSchema.mappings,
        customFieldDefinitions: fieldSchema.definitions,
        mappingVersion: fieldSchema.version,
      });
      if (signal?.aborted) invalid();
      await commitPage(Object.freeze({
        database: transaction,
        agencyId: agencyId.toLowerCase(),
        source,
        expectedVersion: checkpoint.version,
        snapshotGeneration: checkpoint.snapshotGeneration,
        ...(projectedPage.exportEnd && {exportEnd: structuredClone(projectedPage.exportEnd)}),
        consumedCursor: checkpoint.cursor,
        pageKey,
        items: importRows,
        signal,
      }));
      if (signal?.aborted) invalid();
      if (projectedPage.exportEnd) {
        const end = projectedPage.exportEnd;
        const stored = await transaction.query(`SELECT id FROM public.provider_import_review_proposals
          WHERE agency_id=$1 AND source=$2 AND page_key=$3 AND export_end=$4::jsonb`,
          [end.agencyId, source, pageKey, JSON.stringify(end)]);
        if (stored.rowCount !== 1) invalid();
        await verifiedIdentities(transaction, end);
      }
      const advanced = await advanceEncryptedProviderCheckpoint({
        database: transaction,
        agencyId,
        source,
        expectedVersion: checkpoint.version,
        cursor: projectedPage.nextCursor,
        cursorExpiresAt: projectedPage.cursorExpiresAt,
        keyRing,
        now: current,
      });
      await recordProviderImportSourceStatus({ database: transaction, agencyId, source, status: 'ready',
        checkpointVersion: advanced.version, snapshotGeneration: advanced.snapshotGeneration, now: current });
      await finishProviderImportAttempt({ database: transaction, agencyId, source, attemptId: attempt.id,
        result: 'succeeded', now: current });
      return advanced;
    });
    return Object.freeze({ status: 'advanced', version: advanced.version, pageCount: advanced.pageCount });
  } catch (error) {
    // A lost runtime lease aborts the signal. Preserve `running` as an honest
    // indication that the old attempt did not finish, without writing after lease loss.
    if (attempt && !signal?.aborted) {
      try {
        await database.withTenantTransaction((transaction) => finishProviderImportAttempt({
          database: transaction, agencyId, source, attemptId: attempt.id, result: 'failed', now: current,
        }));
      } catch {}
    }
    if (error instanceof ProviderSourceChangedError && source === 'Google Sheets') {
      return Object.freeze({ status: 'source_changed', processed: 0 });
    }
    invalid();
  } finally {
    scrubPage(sourcePage);
    scrubPage(projectedPage);
    scrubPage({ items: importRows });
  }
}
