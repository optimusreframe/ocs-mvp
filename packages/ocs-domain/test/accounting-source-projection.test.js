import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNTING_SOURCE_PAGE_MAX_ROWS, mergeGoogleSheetsAccountingPages, projectGoogleSheetsAccountingPage } from '../src/accounting-source-projection.js';
import { DomainError } from '../src/errors.js';

const base = {
  agencyId: '11111111-1111-4111-8111-111111111111',
  sourceSnapshotId: 'synthetic-sheets-snapshot-v1',
  sourceSheet: 'Transactions',
  sourceVersion: 'synthetic-etag-v1',
  pageCursor: null,
  nextCursor: 'synthetic-next-page',
};
const sourceRow = (overrides = {}) => ({
  sourceReference: 'Transactions!row-17', sourceDate: '2026-11-07', customerLabel: 'Synthetic Client',
  claimReference: 'OCS-DEMO-104', entryType: 'carrier-payment', description: 'Synthetic payment row',
  amountCents: 125000, currency: 'USD', sourceMatch: 'review', ...overrides,
});

test('Google Sheets accounting page projects only mirror fields and carries immutable tenant/snapshot scope', () => {
  const result = projectGoogleSheetsAccountingPage({
    ...base,
    rows: [sourceRow({ checkNumber: 'DO-NOT-KEEP', routingNumber: 'DO-NOT-KEEP', accountNumber: 'DO-NOT-KEEP', accessToken: 'DO-NOT-KEEP', providerPayload: { secret: true } })],
  });
  assert.deepEqual(result, {
    source: 'Google Sheets', accessMode: 'read_only', agencyId: base.agencyId,
    sourceSnapshotId: base.sourceSnapshotId, sourceSheet: base.sourceSheet,
    sourceVersion: base.sourceVersion, pageCursor: null, rows: [sourceRow()], nextCursor: base.nextCursor,
  });
  for (const key of ['checkNumber', 'routingNumber', 'accountNumber', 'accessToken', 'providerPayload']) {
    assert.equal(Object.hasOwn(result.rows[0], key), false);
  }
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.rows), true);
  assert.equal(Object.isFrozen(result.rows[0]), true);
});

test('Google Sheets accounting page rejects invalid tenant, snapshot, sheet, cursor, and oversized pages', () => {
  assert.throws(() => projectGoogleSheetsAccountingPage({ ...base, agencyId: 'agency-a', rows: [] }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_scope');
  assert.throws(() => projectGoogleSheetsAccountingPage({ ...base, sourceSheet: 'Admin', rows: [] }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_sheet');
  assert.throws(() => projectGoogleSheetsAccountingPage({ ...base, sourceVersion: '', rows: [] }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_version');
  assert.throws(() => projectGoogleSheetsAccountingPage({ ...base, nextCursor: 'x'.repeat(501), rows: [] }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_cursor');
  assert.throws(() => projectGoogleSheetsAccountingPage({ ...base, rows: Array(ACCOUNTING_SOURCE_PAGE_MAX_ROWS + 1).fill(sourceRow()) }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_page');
});

test('Google Sheets accounting page rejects malformed or duplicate source records without partial projection', () => {
  for (const rows of [
    [sourceRow({ sourceDate: '2026-02-30' })],
    [sourceRow({ amountCents: 1.5 })],
    [sourceRow({ amountCents: 2_147_483_648 })],
    [sourceRow({ currency: 'CAD' })],
    [sourceRow({ entryType: 'bank-account' })],
    [sourceRow(), sourceRow()],
  ]) assert.throws(() => projectGoogleSheetsAccountingPage({ ...base, rows }), DomainError);
});

test('Google Sheets accounting pages merge only in cursor order under one stable snapshot', () => {
  const first = projectGoogleSheetsAccountingPage({ ...base, rows: [sourceRow()], nextCursor: 'cursor-page-2' });
  const second = projectGoogleSheetsAccountingPage({ ...base, pageCursor: 'cursor-page-2', rows: [sourceRow({ sourceReference: 'Transactions!row-18' })], nextCursor: null });
  const result = mergeGoogleSheetsAccountingPages([first, second]);
  assert.deepEqual(result.rows.map(({ sourceReference }) => sourceReference), ['Transactions!row-17', 'Transactions!row-18']);
  assert.equal(result.nextCursor, null);
  assert.equal(result.sourceSnapshotId, base.sourceSnapshotId);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.rows), true);
});

test('Google Sheets accounting pages reject cursor gaps, snapshot changes, and cross-page duplicates', () => {
  const first = projectGoogleSheetsAccountingPage({ ...base, rows: [sourceRow()], nextCursor: 'cursor-page-2' });
  const next = (overrides = {}) => projectGoogleSheetsAccountingPage({ ...base, pageCursor: 'cursor-page-2', rows: [sourceRow({ sourceReference: 'Transactions!row-18' })], nextCursor: null, ...overrides });
  assert.throws(() => mergeGoogleSheetsAccountingPages([first, next({ pageCursor: 'wrong-cursor' })]), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
  assert.throws(() => mergeGoogleSheetsAccountingPages([first, next({ sourceSnapshotId: 'synthetic-other-snapshot' })]), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
  assert.throws(() => mergeGoogleSheetsAccountingPages([first, next({ rows: [sourceRow()] })]), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
});

test('Google Sheets accounting pages reject repeated and cyclic cursors', () => {
  const page = (pageCursor, nextCursor, row) => projectGoogleSheetsAccountingPage({ ...base, pageCursor, nextCursor, rows: [sourceRow({ sourceReference: `Transactions!${row}` })] });
  assert.throws(() => mergeGoogleSheetsAccountingPages([
    page(null, 'cursor-page-2', 'row-17'),
    page('cursor-page-2', 'cursor-page-2', 'row-18'),
  ]), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
  assert.throws(() => mergeGoogleSheetsAccountingPages([
    page(null, 'cursor-page-2', 'row-17'),
    page('cursor-page-2', 'cursor-page-3', 'row-18'),
    page('cursor-page-3', 'cursor-page-2', 'row-19'),
  ]), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
});
