import { createHash } from 'node:crypto';
import { ProviderSourceChangedError } from './provider-source-change.js';

export const GOOGLE_SHEETS_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
export const GOOGLE_SHEETS_READONLY_API_ROOT = 'https://sheets.googleapis.com/v4/spreadsheets';

const SOURCE = 'Google Sheets';
const AGENCY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{10,200}$/;
const COLUMN = /^[A-Z]{1,3}$/;
const ACCESS_TOKEN = /^[A-Za-z0-9._~-]{16,8192}$/;
const CURSOR = /^v2:(0|[1-9]\d{0,5}):([a-f0-9]{64}):(0|[1-9]\d{0,5}):([a-f0-9]{64}):([a-f0-9]{64})$/;
const MAX_ROWS = 5_000;
const MAX_PAGE_SIZE = 100;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const PAGE_TTL_MS = 60 * 60 * 1000;

const FIELD_LIMITS = Object.freeze({
  sourceRecordId: 128,
  sourceVersion: 128,
  claimNumber: 120,
  customerName: 160,
  lossDate: 10,
  lossType: 80,
  propertyAddress: 200,
  propertyCity: 100,
  propertyRegion: 2,
  propertyPostalCode: 16,
  mortgageLenderName: 160,
  mortgageLoanStatus: 16,
  mortgageEscrowStatus: 20,
  mortgageLastVerifiedOn: 10,
});
const DATE_FIELDS = new Set(['lossDate', 'mortgageLastVerifiedOn']);

const safeError = (code = 'provider_ambiguous') => {
  const error = new Error('Google Sheets read-only provider request failed.');
  error.name = 'GoogleSheetsReadOnlyProviderError';
  error.code = ['provider_ambiguous', 'provider_rejected', 'provider_retryable'].includes(code) ? code : 'provider_ambiguous';
  return error;
};

function invalid() {
  throw new TypeError('Google Sheets read-only provider configuration or request is invalid.');
}

function normalizeConfiguration({ agencyId, spreadsheetId, sheetTitle, columns, accessTokenProvider, fetchImpl = globalThis.fetch, pageSize = MAX_PAGE_SIZE, maxRows = MAX_ROWS, timeoutMs = DEFAULT_TIMEOUT_MS, now = () => new Date() } = {}) {
  if (!AGENCY_UUID.test(agencyId ?? '') || !SPREADSHEET_ID.test(spreadsheetId ?? '')
    || typeof sheetTitle !== 'string' || !sheetTitle.trim() || sheetTitle.length > 100
    || /[\u0000-\u001f\u007f]/.test(sheetTitle)
    || !columns || typeof columns !== 'object' || Array.isArray(columns)
    || typeof accessTokenProvider !== 'function' || typeof fetchImpl !== 'function'
    || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE
    || !Number.isInteger(maxRows) || maxRows < 1 || maxRows > MAX_ROWS
    || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000
    || typeof now !== 'function') invalid();

  const entries = Object.entries(columns);
  if (entries.length < 1 || entries.length > Object.keys(FIELD_LIMITS).length
    || !Object.hasOwn(columns, 'sourceRecordId')) invalid();
  const seenColumns = new Set();
  const normalizedColumns = entries.map(([field, mapping]) => {
    if (!Object.hasOwn(FIELD_LIMITS, field) || !mapping || typeof mapping !== 'object' || Array.isArray(mapping)
      || !COLUMN.test(mapping.column ?? '') || typeof mapping.header !== 'string'
      || !mapping.header.trim() || mapping.header.length > 120 || /[\u0000-\u001f\u007f]/.test(mapping.header)
      || seenColumns.has(mapping.column)) invalid();
    seenColumns.add(mapping.column);
    return Object.freeze({ field, column: mapping.column, header: mapping.header.trim() });
  });

  const mappingFingerprint = createHash('sha256')
    .update(JSON.stringify({ agencyId: agencyId.toLowerCase(), spreadsheetId, sheetTitle, columns: normalizedColumns }))
    .digest('hex');
  return Object.freeze({
    agencyId: agencyId.toLowerCase(), spreadsheetId, sheetTitle, columns: Object.freeze(normalizedColumns),
    mappingFingerprint, accessTokenProvider, fetchImpl, pageSize, maxRows, timeoutMs, now,
  });
}

function boundedSignal(parentSignal, timeoutMs) {
  if (parentSignal !== undefined && (!parentSignal || typeof parentSignal.addEventListener !== 'function'
    || typeof parentSignal.aborted !== 'boolean')) invalid();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  timer.unref?.();
  return Object.freeze({
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', abort);
    },
  });
}

async function readJsonBounded(response) {
  if (!response || typeof response.body?.getReader !== 'function') throw safeError();
  const declaredLength = response.headers?.get?.('content-length');
  if (typeof declaredLength === 'string' && /^\d+$/.test(declaredLength) && Number(declaredLength) > MAX_RESPONSE_BYTES) {
    await response.body.cancel().catch(() => {});
    throw safeError('provider_rejected');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || value.byteLength > MAX_RESPONSE_BYTES - total) {
        await reader.cancel().catch(() => {});
        throw safeError('provider_rejected');
      }
      total += value.byteLength;
      chunks.push(Buffer.from(value));
    }
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total)));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw safeError();
    return parsed;
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error?.name === 'GoogleSheetsReadOnlyProviderError') throw error;
    throw safeError();
  } finally {
    reader.releaseLock();
    for (const chunk of chunks) chunk.fill(0);
  }
}

function sheetRange(sheetTitle, column, maxRows) {
  const quotedTitle = `'${sheetTitle.replaceAll("'", "''")}'`;
  return `${quotedTitle}!${column}1:${column}${maxRows + 1}`;
}

function validateScalar(value, field) {
  if (value === undefined || value === null || value === '') return '';
  if (DATE_FIELDS.has(field)) {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value) return value;
      throw safeError('provider_rejected');
    }
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 100_000) {
      return new Date(Date.UTC(1899, 11, 30) + value * 86_400_000).toISOString().slice(0, 10);
    }
    throw safeError('provider_rejected');
  }
  if (typeof value !== 'string' && typeof value !== 'number') throw safeError('provider_rejected');
  const normalized = String(value).trim();
  if (normalized.length > FIELD_LIMITS[field]) throw safeError('provider_rejected');
  return normalized;
}

function projectSheetValues(response, config) {
  if (response.spreadsheetId !== config.spreadsheetId || !Array.isArray(response.valueRanges)
    || response.valueRanges.length !== config.columns.length) throw safeError();
  const columns = response.valueRanges.map((range, index) => {
    if (!range || typeof range !== 'object' || Array.isArray(range)
      || !Array.isArray(range.values) || range.values.length > config.maxRows + 1
      || range.values.some(row => !Array.isArray(row) || row.length > 1
        || row.some(value => value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean'))) {
      throw safeError('provider_rejected');
    }
    const header = range.values[0]?.[0];
    if (typeof header !== 'string' || header.trim() !== config.columns[index].header) throw safeError('provider_rejected');
    return range.values.slice(1).map(row => row[0] ?? '');
  });
  const rowCount = Math.max(0, ...columns.map(values => values.length));
  const items = [];
  const recordIds = new Set();
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const item = {};
    let hasValue = false;
    for (let columnIndex = 0; columnIndex < config.columns.length; columnIndex += 1) {
      const { field } = config.columns[columnIndex];
      const raw = columns[columnIndex][rowIndex] ?? '';
      const value = validateScalar(raw, field);
      if (value !== '') hasValue = true;
      if (value !== '') item[field] = value;
    }
    if (!hasValue) continue;
    if (typeof item.sourceRecordId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(item.sourceRecordId)
      || recordIds.has(item.sourceRecordId)) throw safeError('provider_rejected');
    recordIds.add(item.sourceRecordId);
    items.push(item);
  }
  return items;
}

function parseCursor(cursor, mappingFingerprint, maxRows) {
  const emptyHash = createHash('sha256').update('[]').digest('hex');
  if (cursor === 'start') return { offset: 0, snapshotCount: 0, snapshotHash: emptyHash, prefixHash: emptyHash };
  if (typeof cursor !== 'string' || cursor.length > 256) throw safeError('provider_rejected');
  const match = CURSOR.exec(cursor);
  if (!match || match[2] !== mappingFingerprint) throw safeError('provider_rejected');
  const offset = Number(match[1]);
  const snapshotCount = Number(match[3]);
  if (offset > snapshotCount || snapshotCount > maxRows) throw safeError('provider_rejected');
  return { offset, snapshotCount, snapshotHash: match[4], prefixHash: match[5] };
}

function prefixHash(items, offset) {
  return createHash('sha256').update(JSON.stringify(items.slice(0, offset))).digest('hex');
}

function snapshotHash(items) {
  return createHash('sha256').update(JSON.stringify(items)).digest('hex');
}

function timestamp(config) {
  const result = new Date(config.now());
  if (!Number.isFinite(result.getTime())) throw safeError();
  return result;
}

/**
 * Create a dormant, read-only Google Sheets provider. It has no token, fetches
 * nothing until readPage is called, and requests only explicitly mapped columns.
 * The production provider registry intentionally does not register this adapter.
 */
export function createGoogleSheetsReadOnlyProvider(configuration = {}) {
  const config = normalizeConfiguration(configuration);

  return Object.freeze({
    async readPage(request = {}) {
      if (request.agencyId?.toLowerCase() !== config.agencyId || request.source !== SOURCE
        || request.accessMode !== 'read_only' || typeof request.cursor !== 'string'
        || request.cursor.length > 256 || request.signal && request.signal.aborted) throw safeError('provider_rejected');
      const position = parseCursor(request.cursor, config.mappingFingerprint, config.maxRows);
      const controller = boundedSignal(request.signal, config.timeoutMs);
      let accessToken;
      try {
        accessToken = await config.accessTokenProvider({ agencyId: config.agencyId, spreadsheetId: config.spreadsheetId, requiredScope: GOOGLE_SHEETS_READONLY_SCOPE, signal: controller.signal });
        if (typeof accessToken !== 'string' || !ACCESS_TOKEN.test(accessToken)) throw safeError('provider_rejected');

        const query = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' });
        for (const mapping of config.columns) query.append('ranges', sheetRange(config.sheetTitle, mapping.column, config.maxRows));
        const url = new URL(`${GOOGLE_SHEETS_READONLY_API_ROOT}/${encodeURIComponent(config.spreadsheetId)}/values:batchGet?${query}`);
        if (url.origin !== 'https://sheets.googleapis.com') throw safeError('provider_rejected');
        let response;
        try {
          response = await config.fetchImpl(url, {
            method: 'GET', redirect: 'error', cache: 'no-store', signal: controller.signal,
            headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` },
          });
        } catch { throw safeError(); }
        if (!response?.ok) {
          const status = response?.status;
          await response?.body?.cancel?.().catch(() => {});
          throw safeError(status === 429 ? 'provider_retryable' : Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 ? 'provider_rejected' : 'provider_ambiguous');
        }
        const body = await readJsonBounded(response);
        const items = projectSheetValues(body, config);
        if (position.offset > position.snapshotCount || position.snapshotCount > items.length
          || prefixHash(items, position.snapshotCount) !== position.snapshotHash
          || position.offset > items.length || prefixHash(items, position.offset) !== position.prefixHash) throw new ProviderSourceChangedError();
        const pageItems = items.slice(position.offset, position.offset + config.pageSize);
        const nextOffset = position.offset + pageItems.length;
        const nextCursor = `v2:${nextOffset}:${config.mappingFingerprint}:${items.length}:${snapshotHash(items)}:${prefixHash(items, nextOffset)}`;
        const expiresAt = new Date(timestamp(config).getTime() + PAGE_TTL_MS).toISOString();
        return { items: pageItems, nextCursor, cursorExpiresAt: expiresAt };
      } finally {
        accessToken = '';
        controller.dispose();
      }
    },
  });
}
