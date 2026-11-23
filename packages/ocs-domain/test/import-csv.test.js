import assert from 'node:assert/strict';
import test from 'node:test';
import { CLAIM_IMPORT_CSV_MAX_BYTES, parseClaimImportCsv, projectClaimImportCsvRows } from '../src/import-csv.js';

test('Claim import CSV parses BOM, CRLF, escaped quotes, commas, and quoted newlines', () => {
  const result = parseClaimImportCsv('\uFEFFClaim ID,Customer,Address\r\nCW-1,"Rivera, Sofia","100 Main\nStreet"\r\nCW-2,"Jordan ""Jay"" Sample",200 Oak');
  assert.deepEqual(result.headers, ['Claim ID', 'Customer', 'Address']);
  assert.equal(result.rowCount, 2);
  assert.equal(result.rows[0].Customer, 'Rivera, Sofia');
  assert.equal(result.rows[0].Address, '100 Main\nStreet');
  assert.equal(result.rows[1].Customer, 'Jordan "Jay" Sample');
});

test('Claim import CSV rejects missing, duplicate, malformed, or oversized data', () => {
  for (const csv of ['', 'Claim ID,Customer\n', 'Claim ID,claim id\nA,B', ',Customer\nA,B', 'A,B\n"unterminated,B', 'A,B\n"bad"tail,C', 'A,B\n1,2,3']) {
    assert.throws(() => parseClaimImportCsv(csv), { code: 'INVALID_IMPORT_CSV' });
  }
  assert.throws(() => parseClaimImportCsv('A\n1', { maxBytes: 1 }), /bytes/);
  assert.throws(() => parseClaimImportCsv('A\n1\n2', { maxRows: 1 }), /registros/);
  assert.throws(() => parseClaimImportCsv('A,B\n1,2', { maxColumns: 1 }), /columnas/);
  assert.throws(() => parseClaimImportCsv(`A\n${'x'.repeat(12)}`, { maxCellChars: 10 }), /caracteres/);
  assert.equal(CLAIM_IMPORT_CSV_MAX_BYTES, 256 * 1024);
});

test('Claim CSV projection sends only selected OCS and approved custom-field columns', () => {
  const rows = parseClaimImportCsv('Claim ID,Policyholder,Customer,Routing Number\nCW-1,Sofia Rivera,Sofia Rivera,021000021').rows;
  const projected = projectClaimImportCsvRows(rows, { sourceRecordId: 'Claim ID', customerName: 'Customer' }, { client: { client_type: 'Policyholder' } });
  assert.deepEqual(Object.keys(projected[0]).sort(), ['Claim ID', 'Customer', 'Policyholder'].sort());
  assert.equal(Object.hasOwn(projected[0], 'Routing Number'), false);
  assert.equal(projected[0]['Claim ID'], 'CW-1');
});

test('Claim CSV projection rejects malformed rows without exposing unselected content', () => {
  assert.throws(() => projectClaimImportCsvRows([null], { claimNumber: 'Claim ID' }), { code: 'INVALID_IMPORT_CSV' });
});
