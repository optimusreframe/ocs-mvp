import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCOUNTING_SOURCE_SNAPSHOT_MAX_PAGES_PER_SHEET, readGoogleSheetsAccountingSnapshot } from '../src/accounting-source-reader.js';
import { ACCOUNTING_SOURCE_PAGE_TIMEOUT_MAX_MS, ACCOUNTING_SOURCE_PAGE_TIMEOUT_MS } from '../src/accounting-source-reader.js';
import { ACCOUNTING_SOURCE_SHEETS } from '../src/accounting-source-projection.js';
import { DomainError } from '../src/errors.js';

const scope = {
  agencyId: '11111111-1111-4111-8111-111111111111',
  sourceSnapshotId: 'synthetic-sheets-snapshot-v1',
  sourceVersion: 'synthetic-etag-v1',
};
const row = (sourceSheet, reference = 'row-1') => ({
  sourceReference: `${sourceSheet}!${reference}`, sourceDate: '2026-11-07', customerLabel: 'Synthetic Client',
  claimReference: 'OCS-DEMO-104', entryType: 'carrier-payment', description: 'Synthetic payment row',
  amountCents: 125000, currency: 'USD', sourceMatch: 'review',
});
const page = (request, rows, nextCursor = null, overrides = {}) => ({
  agencyId: request.agencyId,
  sourceSheet: request.sourceSheet,
  pageCursor: request.pageCursor,
  accessMode: request.accessMode,
  sourceSnapshotId: request.sourceSnapshotId,
  sourceVersion: request.sourceVersion,
  rows,
  nextCursor,
  ...overrides,
});

test('accounting snapshot reader uses a read-page-only contract and pins every sheet to one version', async () => {
  const requests = [];
  const snapshot = await readGoogleSheetsAccountingSnapshot({
    ...scope,
    async readPage(request) {
      requests.push(request);
      assert.deepEqual(Object.keys(request).sort(), ['accessMode', 'agencyId', 'limit', 'pageCursor', 'signal', 'sourceSheet', 'sourceSnapshotId', 'sourceVersion'].sort());
      assert.equal(request.signal instanceof AbortSignal, true);
      return page(request, [row(request.sourceSheet)]);
    },
  });
  assert.equal(snapshot.rowCount, ACCOUNTING_SOURCE_SHEETS.length);
  assert.deepEqual(snapshot.sheets.map((sheet) => sheet.sourceSheet), ACCOUNTING_SOURCE_SHEETS);
  assert.equal(snapshot.accessMode, 'read_only');
  assert.equal(snapshot.sheets.every((sheet) => Object.isFrozen(sheet) && Object.isFrozen(sheet.rows)), true);
  assert.deepEqual(requests.map(({ pageCursor, limit, accessMode }) => ({ pageCursor, limit, accessMode })),
    ACCOUNTING_SOURCE_SHEETS.map(() => ({ pageCursor: null, limit: 100, accessMode: 'read_only' })));
});

test('accounting snapshot reader pins page order and returns no partial snapshot after a provider error', async () => {
  let pageNumber = 0;
  const snapshot = await readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'],
    async readPage(request) {
      const { pageCursor } = request;
      pageNumber += 1;
      return pageNumber === 1
        ? page(request, [row('Transactions')], 'cursor-page-2')
        : page(request, [row('Transactions', 'row-2')]);
    },
  });
  assert.equal(snapshot.rowCount, 2);
  assert.equal(snapshot.sheets[0].rows[1].sourceReference, 'Transactions!row-2');

  let failedReadCount = 0;
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'],
    async readPage(request) {
      if (failedReadCount++ === 0) return page(request, [row('Transactions')], 'cursor-page-2');
      throw new Error('Sensitive provider response must not escape');
    },
  }), (error) => error instanceof DomainError && error.code === 'accounting_source_read_failed' && !error.message.includes('Sensitive'));
});

test('accounting snapshot reader rejects a provider snapshot/version change and cursor loops', async () => {
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'],
    async readPage(request) { return page(request, [], null, { sourceSnapshotId: 'other-snapshot' }); },
  }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_snapshot');

  let reads = 0;
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'],
    async readPage(request) { reads += 1; return page(request, [row('Transactions')], 'same-cursor'); },
  }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
  assert.equal(reads, 2, 'the reader stops before requesting the cyclic cursor a third time');
});

test('accounting snapshot reader validates agency and snapshot scope before invoking the adapter', async () => {
  let reads = 0;
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, agencyId: 'not-an-agency', sourceSheets: ['Transactions'],
    async readPage() { reads += 1; return {}; },
  }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_scope');
  assert.equal(reads, 0);
});

test('accounting snapshot reader caps provider pages per sheet', async () => {
  let reads = 0;
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'],
    async readPage(request) {
      reads += 1;
      return page(request, [row('Transactions', `row-${reads}`)], `cursor-${reads + 1}`);
    },
  }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_pages');
  assert.equal(reads, ACCOUNTING_SOURCE_SNAPSHOT_MAX_PAGES_PER_SHEET);
});

test('accounting snapshot reader aborts timed-out provider reads with a fixed error', async () => {
  let providerSignal;
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'], timeoutMs: 10,
    readPage({ signal }) {
      providerSignal = signal;
      return new Promise(() => {});
    },
  }), (error) => error instanceof DomainError && error.code === 'accounting_source_read_failed' && !error.message.includes('timeout'));
  assert.equal(providerSignal.aborted, true);
});

test('accounting snapshot reader propagates cancellation and validates timeout before reading', async () => {
  const controller = new AbortController();
  let reads = 0;
  let adapterStarted;
  const started = new Promise((resolve) => { adapterStarted = resolve; });
  const cancelledRead = readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'], signal: controller.signal,
    readPage({ signal }) {
      reads += 1;
      adapterStarted();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
    },
  });
  await started;
  controller.abort();
  await assert.rejects(cancelledRead, (error) => error instanceof DomainError && error.code === 'accounting_source_read_failed');
  assert.equal(reads, 1);

  reads = 0;
  await assert.rejects(readGoogleSheetsAccountingSnapshot({
    ...scope, sourceSheets: ['Transactions'], timeoutMs: ACCOUNTING_SOURCE_PAGE_TIMEOUT_MAX_MS + 1,
    async readPage() { reads += 1; return {}; },
  }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_reader');
  assert.equal(reads, 0);
  assert.equal(ACCOUNTING_SOURCE_PAGE_TIMEOUT_MS, 15_000);
});

test('accounting reader rejects an adapter page bound to another tenant, sheet, cursor, or source version', async () => {
  const mismatches = [
    ['agencyId', '22222222-2222-4222-8222-222222222222'],
    ['sourceSheet', 'Leads'],
    ['pageCursor', 'different-page'],
    ['accessMode', 'read_write'],
    ['sourceVersion', 'other-version'],
  ];
  for (const [field, value] of mismatches) {
    let reads = 0;
    await assert.rejects(readGoogleSheetsAccountingSnapshot({
      ...scope, sourceSheets: ['Transactions'],
      async readPage(request) {
        reads += 1;
        return page(request, [row('Transactions')], null, { [field]: value });
      },
    }), (error) => error instanceof DomainError && error.code === 'invalid_accounting_source_snapshot');
    assert.equal(reads, 1, `${field} mismatch is rejected before another page is accepted`);
  }
});
