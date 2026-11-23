import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGoogleSheetsReadOnlyProvider,
  GOOGLE_SHEETS_READONLY_API_ROOT,
  GOOGLE_SHEETS_READONLY_SCOPE,
} from './google-sheets-readonly-provider.js';
import { ProviderSourceChangedError } from './provider-source-change.js';

const AGENCY = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const SPREADSHEET = 'synthetic_sheet_0123456789';
const MAPPINGS = {
  sourceRecordId: { column: 'A', header: 'Demo ID' },
  claimNumber: { column: 'C', header: 'Claim number' },
  lossDate: { column: 'G', header: 'Loss date' },
};

function response(rows) {
  return {
    spreadsheetId: SPREADSHEET,
    valueRanges: [
      { values: [['Demo ID'], ...rows.map((row) => [row.id])] },
      { values: [['Claim number'], ...rows.map((row) => [row.claim])] },
      { values: [['Loss date'], ...rows.map((row) => [row.date])] },
    ],
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function makeProvider({ rows = [], fetchImpl, pageSize = 2, extra = {} } = {}) {
  let calls = 0;
  const requests = [];
  const provider = createGoogleSheetsReadOnlyProvider({
    agencyId: AGENCY,
    spreadsheetId: SPREADSHEET,
    sheetTitle: "Demo's Claims",
    columns: MAPPINGS,
    pageSize,
    now: () => new Date('2026-11-10T12:00:00.000Z'),
    accessTokenProvider: async (request) => {
      calls += 1;
      assert.deepEqual(request, {
        agencyId: AGENCY,
        spreadsheetId: SPREADSHEET,
        requiredScope: GOOGLE_SHEETS_READONLY_SCOPE,
        signal: request.signal,
      });
      return 'synthetic-access-token-123456';
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: new URL(url), init });
      return fetchImpl ? fetchImpl(url, init) : jsonResponse(response(rows));
    },
    ...extra,
  });
  return { provider, requests, get tokenCalls() { return calls; } };
}

test('adapter remains dormant until called and performs only a mapped-column GET with readonly scope', async () => {
  const fixture = makeProvider({ rows: [{ id: 'demo-1', claim: 'DEMO-1001', date: '2026-10-03' }] });
  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.tokenCalls, 0);
  const page = await fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: 'start' });
  assert.deepEqual(page.items, [{ sourceRecordId: 'demo-1', claimNumber: 'DEMO-1001', lossDate: '2026-10-03' }]);
  assert.equal(page.nextCursor.startsWith('v2:1:'), true);
  assert.equal(page.cursorExpiresAt, '2026-11-10T13:00:00.000Z');
  assert.equal(fixture.tokenCalls, 1);
  assert.equal(fixture.requests.length, 1);
  const [{ url, init }] = fixture.requests;
  assert.equal(url.origin, 'https://sheets.googleapis.com');
  assert.equal(url.pathname, `${new URL(GOOGLE_SHEETS_READONLY_API_ROOT).pathname}/${SPREADSHEET}/values:batchGet`);
  assert.equal(url.searchParams.getAll('ranges').join('|'), "'Demo''s Claims'!A1:A5001|'Demo''s Claims'!C1:C5001|'Demo''s Claims'!G1:G5001");
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.headers.authorization, 'Bearer synthetic-access-token-123456');
  assert.equal(JSON.stringify(page).includes('synthetic-access-token'), false);
});

test('cursor pages pin the previous full snapshot, allow only appended rows, and reject edits anywhere in it', async () => {
  let currentRows = [
    { id: 'demo-1', claim: 'DEMO-1001', date: 46000 },
    { id: 'demo-2', claim: 'DEMO-1002', date: 46001 },
    { id: 'demo-3', claim: 'DEMO-1003', date: 46002 },
  ];
  const fixture = makeProvider({ pageSize: 2, fetchImpl: async () => jsonResponse(response(currentRows)) });
  const first = await fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: 'start' });
  assert.deepEqual(first.items.map((item) => item.sourceRecordId), ['demo-1', 'demo-2']);
  assert.match(first.items[0].lossDate, /^2025-/);
  currentRows = [...currentRows, { id: 'demo-4', claim: 'DEMO-1004', date: 46003 }];
  const second = await fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: first.nextCursor });
  assert.deepEqual(second.items.map((item) => item.sourceRecordId), ['demo-3', 'demo-4']);
  currentRows[0] = { ...currentRows[0], claim: 'CHANGED-ROW' };
  await assert.rejects(fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: first.nextCursor }), ProviderSourceChangedError);
  currentRows[0] = { id: 'demo-1', claim: 'DEMO-1001', date: 46000 };
  currentRows[2] = { ...currentRows[2], claim: 'CHANGED-UNREAD-ROW' };
  await assert.rejects(fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: first.nextCursor }), ProviderSourceChangedError);
});

test('a completed cursor can poll for append-only rows without accepting edits to its prior snapshot', async () => {
  let currentRows = [{ id: 'demo-1', claim: 'DEMO-1001', date: 46000 }];
  const fixture = makeProvider({ pageSize: 2, fetchImpl: async () => jsonResponse(response(currentRows)) });
  const first = await fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: 'start' });
  assert.deepEqual(first.items.map((item) => item.sourceRecordId), ['demo-1']);
  const empty = await fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: first.nextCursor });
  assert.deepEqual(empty.items, []);
  currentRows = [...currentRows, { id: 'demo-2', claim: 'DEMO-1002', date: 46001 }];
  const appended = await fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: empty.nextCursor });
  assert.deepEqual(appended.items.map((item) => item.sourceRecordId), ['demo-2']);
});

test('adapter rejects any request outside its bound agency and read-only source contract before token access', async () => {
  const fixture = makeProvider();
  for (const request of [
    { agencyId: '94a2b1d5-68bb-4a63-a2b7-61ffbe987001', source: 'Google Sheets', accessMode: 'read_only', cursor: 'start' },
    { agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_write', cursor: 'start' },
    { agencyId: AGENCY, source: 'Airtable', accessMode: 'read_only', cursor: 'start' },
  ]) await assert.rejects(fixture.provider.readPage(request), { code: 'provider_rejected' });
  assert.equal(fixture.tokenCalls, 0);
  assert.equal(fixture.requests.length, 0);
});

test('provider rejects unmapped headers, duplicate ids, malformed values, and arbitrary response identifiers', async () => {
  const invalidBodies = [
    { ...response([{ id: 'demo-1', claim: 'A', date: '2026-01-02' }]), spreadsheetId: 'other-sheet' },
    { ...response([{ id: 'demo-1', claim: 'A', date: '2026-01-02' }]), valueRanges: [{ values: [['Wrong header']] }, ...response([]).valueRanges.slice(1)] },
    response([{ id: 'demo-1', claim: 'A', date: '2026-01-02' }, { id: 'demo-1', claim: 'B', date: '2026-01-03' }]),
    response([{ id: 'demo-1', claim: 'A', date: 'not-a-date' }]),
  ];
  for (const body of invalidBodies) {
    const fixture = makeProvider({ fetchImpl: async () => jsonResponse(body) });
    await assert.rejects(fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: 'start' }));
  }
});

test('provider returns only generic errors for upstream failures and never follows redirects', async () => {
  let observed;
  const fixture = makeProvider({ fetchImpl: async (_url, init) => {
    observed = init;
    return new Response('private upstream details', { status: 403, headers: { 'content-type': 'text/plain' } });
  } });
  await assert.rejects(fixture.provider.readPage({ agencyId: AGENCY, source: 'Google Sheets', accessMode: 'read_only', cursor: 'start' }), (error) => {
    assert.equal(error.code, 'provider_rejected');
    assert.equal(error.message, 'Google Sheets read-only provider request failed.');
    assert.doesNotMatch(error.message, /private upstream details/);
    return true;
  });
  assert.equal(observed.redirect, 'error');
});
