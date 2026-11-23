import { fail } from './errors.js';

export const ACCOUNTING_SOURCE_SHEETS = Object.freeze(['Leads', 'Transactions', 'Gastos', 'Entradas']);
export const ACCOUNTING_SOURCE_ENTRY_TYPES = Object.freeze(['lead', 'carrier-payment', 'agency-receipt', 'check-received', 'expense']);
export const ACCOUNTING_SOURCE_PAGE_MAX_ROWS = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const boundedString = (value, max, { allowEmpty = false } = {}) => typeof value === 'string'
  && value.length <= max && (allowEmpty || value.trim().length > 0);

function validDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Validate and minimize one already-read Google Sheets accounting page.
 * This is a pure projection: it performs no network or database operation and
 * returns only the allowlisted fields accepted by the immutable source mirror.
 */
export function projectGoogleSheetsAccountingPage({ agencyId, sourceSnapshotId, sourceSheet, sourceVersion, pageCursor = null, rows, nextCursor = null } = {}) {
  if (typeof agencyId !== 'string' || !UUID.test(agencyId)) fail('invalid_accounting_source_scope', 'A valid agency scope is required for the accounting source page.');
  if (!boundedString(sourceSnapshotId, 80) || !boundedString(sourceVersion, 120)) fail('invalid_accounting_source_version', 'The accounting source snapshot and version are required.');
  if (!ACCOUNTING_SOURCE_SHEETS.includes(sourceSheet)) fail('invalid_accounting_source_sheet', 'The accounting source sheet is not supported.');
  if (pageCursor !== null && !boundedString(pageCursor, 500)) fail('invalid_accounting_source_cursor', 'The accounting source cursor is invalid.');
  if (!Array.isArray(rows) || rows.length > ACCOUNTING_SOURCE_PAGE_MAX_ROWS) fail('invalid_accounting_source_page', `The accounting source page must contain at most ${ACCOUNTING_SOURCE_PAGE_MAX_ROWS} rows.`);
  if (nextCursor !== null && !boundedString(nextCursor, 500)) fail('invalid_accounting_source_cursor', 'The accounting source cursor is invalid.');

  const references = new Set();
  const projectedRows = rows.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('invalid_accounting_source_row', `Accounting source row ${index + 1} is invalid.`);
    const { sourceReference, sourceDate, customerLabel, claimReference = null, entryType, description, amountCents, currency = 'USD', sourceMatch } = row;
    if (!boundedString(sourceReference, 120) || references.has(sourceReference)) fail('invalid_accounting_source_reference', `Accounting source row ${index + 1} has an invalid or duplicate reference.`);
    if (!validDate(sourceDate)) fail('invalid_accounting_source_date', `Accounting source row ${index + 1} has an invalid date.`);
    if (!boundedString(customerLabel, 160)) fail('invalid_accounting_source_label', `Accounting source row ${index + 1} has an invalid customer label.`);
    if (claimReference !== null && !boundedString(claimReference, 80)) fail('invalid_accounting_claim_reference', `Accounting source row ${index + 1} has an invalid claim reference.`);
    if (!ACCOUNTING_SOURCE_ENTRY_TYPES.includes(entryType)) fail('invalid_accounting_entry_type', `Accounting source row ${index + 1} has an unsupported entry type.`);
    if (!boundedString(description, 300)) fail('invalid_accounting_source_description', `Accounting source row ${index + 1} has an invalid description.`);
    if (!Number.isSafeInteger(amountCents) || amountCents < -2_147_483_648 || amountCents > 2_147_483_647) fail('invalid_accounting_amount', `Accounting source row ${index + 1} has an invalid amount.`);
    if (currency !== 'USD') fail('invalid_accounting_currency', `Accounting source row ${index + 1} uses an unsupported currency.`);
    if (!['matched', 'review'].includes(sourceMatch)) fail('invalid_accounting_match', `Accounting source row ${index + 1} has an invalid match state.`);
    references.add(sourceReference);
    return Object.freeze({ sourceReference, sourceDate, customerLabel, claimReference, entryType, description, amountCents, currency, sourceMatch });
  });

  return Object.freeze({
    source: 'Google Sheets',
    accessMode: 'read_only',
    agencyId,
    sourceSnapshotId,
    sourceSheet,
    sourceVersion,
    pageCursor,
    rows: Object.freeze(projectedRows),
    nextCursor,
  });
}

/** Validate and merge a cursor-linked sequence of already-projected pages. */
export function mergeGoogleSheetsAccountingPages(pages) {
  if (!Array.isArray(pages) || pages.length === 0 || pages.length > 100) fail('invalid_accounting_source_pages', 'Accounting source pages must contain between 1 and 100 pages.');
  const normalized = pages.map((page) => projectGoogleSheetsAccountingPage(page));
  const first = normalized[0];
  const references = new Set();
  const requestedCursors = new Set();
  const rows = [];

  normalized.forEach((page, index) => {
    if (page.agencyId !== first.agencyId || page.sourceSnapshotId !== first.sourceSnapshotId
      || page.sourceSheet !== first.sourceSheet || page.sourceVersion !== first.sourceVersion) {
      fail('invalid_accounting_source_pages', 'Accounting source pages must share the same agency, snapshot, sheet, and version.');
    }
    if (index === 0 ? page.pageCursor !== null : normalized[index - 1].nextCursor !== page.pageCursor || normalized[index - 1].nextCursor === null) {
      fail('invalid_accounting_source_pages', 'Accounting source page cursors must continue in order.');
    }
    if (page.pageCursor !== null) {
      if (requestedCursors.has(page.pageCursor)) fail('invalid_accounting_source_pages', 'Accounting source pages cannot revisit a cursor.');
      requestedCursors.add(page.pageCursor);
    }
    if (page.nextCursor !== null && (page.nextCursor === page.pageCursor || requestedCursors.has(page.nextCursor))) {
      fail('invalid_accounting_source_pages', 'Accounting source pages cannot repeat or cycle a cursor.');
    }
    for (const row of page.rows) {
      if (references.has(row.sourceReference)) fail('invalid_accounting_source_pages', 'Accounting source pages contain a duplicate record reference.');
      references.add(row.sourceReference);
      rows.push(row);
    }
  });

  return Object.freeze({
    source: first.source,
    accessMode: first.accessMode,
    agencyId: first.agencyId,
    sourceSnapshotId: first.sourceSnapshotId,
    sourceSheet: first.sourceSheet,
    sourceVersion: first.sourceVersion,
    rows: Object.freeze(rows),
    nextCursor: normalized.at(-1).nextCursor,
  });
}
