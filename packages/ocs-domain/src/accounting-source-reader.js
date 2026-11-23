import { fail } from './errors.js';
import {
  ACCOUNTING_SOURCE_PAGE_MAX_ROWS,
  ACCOUNTING_SOURCE_SHEETS,
  mergeGoogleSheetsAccountingPages,
  projectGoogleSheetsAccountingPage,
} from './accounting-source-projection.js';

export const ACCOUNTING_SOURCE_SNAPSHOT_MAX_PAGES_PER_SHEET = 100;
export const ACCOUNTING_SOURCE_PAGE_TIMEOUT_MS = 15_000;
export const ACCOUNTING_SOURCE_PAGE_TIMEOUT_MAX_MS = 60_000;

/**
 * Read a complete, version-pinned accounting snapshot through a readPage-only adapter.
 * Each adapter response must attest agencyId, sourceSheet, pageCursor, accessMode,
 * sourceSnapshotId, and sourceVersion from its resolved source binding. No adapter
 * or network client is created here; callers must explicitly inject one.
 */
export async function readGoogleSheetsAccountingSnapshot({ agencyId, sourceSnapshotId, sourceVersion, readPage, sourceSheets = ACCOUNTING_SOURCE_SHEETS, timeoutMs = ACCOUNTING_SOURCE_PAGE_TIMEOUT_MS, signal } = {}) {
  if (typeof readPage !== 'function') fail('invalid_accounting_source_reader', 'A read-only accounting source page reader is required.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > ACCOUNTING_SOURCE_PAGE_TIMEOUT_MAX_MS) {
    fail('invalid_accounting_source_reader', 'The accounting source page timeout is invalid.');
  }
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    fail('invalid_accounting_source_reader', 'The accounting source cancellation signal is invalid.');
  }
  if (signal?.aborted) fail('accounting_source_read_failed', 'The accounting source page could not be read.');
  if (!Array.isArray(sourceSheets) || sourceSheets.length === 0
    || sourceSheets.length > ACCOUNTING_SOURCE_SHEETS.length
    || new Set(sourceSheets).size !== sourceSheets.length
    || sourceSheets.some((sheet) => !ACCOUNTING_SOURCE_SHEETS.includes(sheet))) {
    fail('invalid_accounting_source_reader', 'The requested accounting source sheets are invalid.');
  }
  projectGoogleSheetsAccountingPage({
    agencyId,
    sourceSnapshotId,
    sourceSheet: sourceSheets[0],
    sourceVersion,
    rows: [],
  });

  const sheets = [];
  for (const sourceSheet of sourceSheets) {
    const pages = [];
    const requestedCursors = new Set();
    let pageCursor = null;
    for (let pageNumber = 0; pageNumber < ACCOUNTING_SOURCE_SNAPSHOT_MAX_PAGES_PER_SHEET; pageNumber += 1) {
      let providerPage;
      const pageController = new AbortController();
      let timeoutHandle;
      let cancellationListener;
      let abortListener;
      const aborted = new Promise((_, reject) => {
        abortListener = () => reject(new Error('aborted'));
        pageController.signal.addEventListener('abort', abortListener, { once: true });
      });
      try {
        cancellationListener = () => pageController.abort();
        signal?.addEventListener('abort', cancellationListener, { once: true });
        if (signal?.aborted) pageController.abort();
        timeoutHandle = setTimeout(() => pageController.abort(), timeoutMs);
        const read = Promise.resolve().then(() => readPage(Object.freeze({
            agencyId,
            sourceSheet,
            sourceSnapshotId,
            sourceVersion,
            pageCursor,
            limit: ACCOUNTING_SOURCE_PAGE_MAX_ROWS,
            accessMode: 'read_only',
            signal: pageController.signal,
          })));
        providerPage = await Promise.race([read, aborted]);
        if (signal?.aborted || pageController.signal.aborted) fail('accounting_source_read_failed', 'The accounting source page could not be read.');
      } catch {
        fail('accounting_source_read_failed', 'The accounting source page could not be read.');
      } finally {
        clearTimeout(timeoutHandle);
        pageController.signal.removeEventListener('abort', abortListener);
        if (cancellationListener) signal?.removeEventListener('abort', cancellationListener);
      }
      if (!providerPage || typeof providerPage !== 'object' || Array.isArray(providerPage)
        || providerPage.agencyId !== agencyId || providerPage.sourceSheet !== sourceSheet
        || providerPage.pageCursor !== pageCursor || providerPage.accessMode !== 'read_only'
        || providerPage.sourceSnapshotId !== sourceSnapshotId || providerPage.sourceVersion !== sourceVersion) {
        fail('invalid_accounting_source_snapshot', 'The accounting source changed while its snapshot was being read.');
      }
      const projected = projectGoogleSheetsAccountingPage({
        agencyId,
        sourceSnapshotId,
        sourceSheet,
        sourceVersion,
        pageCursor,
        rows: providerPage.rows,
        nextCursor: providerPage.nextCursor ?? null,
      });
      pages.push(projected);
      if (projected.nextCursor === null) break;
      if (requestedCursors.has(projected.nextCursor) || projected.nextCursor === pageCursor) {
        fail('invalid_accounting_source_pages', 'Accounting source pages cannot repeat or cycle a cursor.');
      }
      requestedCursors.add(projected.nextCursor);
      pageCursor = projected.nextCursor;
      if (pageNumber === ACCOUNTING_SOURCE_SNAPSHOT_MAX_PAGES_PER_SHEET - 1) {
        fail('invalid_accounting_source_pages', 'The accounting source snapshot exceeds the page limit.');
      }
    }
    sheets.push(mergeGoogleSheetsAccountingPages(pages));
  }

  return Object.freeze({
    source: 'Google Sheets',
    accessMode: 'read_only',
    agencyId,
    sourceSnapshotId,
    sourceVersion,
    sheets: Object.freeze(sheets),
    rowCount: sheets.reduce((total, sheet) => total + sheet.rows.length, 0),
  });
}
