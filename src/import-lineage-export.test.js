import test from 'node:test';
import assert from 'node:assert/strict';
import { appendImportLineagePage, downloadImportLineageCsv, importLineageCsv, MAX_IMPORT_LINEAGE_EXPORT_ROWS } from './import-lineage-export.js';

test('import lineage collection enforces a hard row cap without retaining a partial over-limit page', () => {
  const rows = [{ sourceRecordId: 'SYN-1' }, { sourceRecordId: 'SYN-2' }];
  assert.equal(appendImportLineagePage(rows, [{ sourceRecordId: 'SYN-3' }], 3), 3);
  assert.throws(() => appendImportLineagePage(rows, [{ sourceRecordId: 'SYN-4' }], 3), /exceeds|supera el límite de 3 filas/i);
  assert.deepEqual(rows.map(row => row.sourceRecordId), ['SYN-1', 'SYN-2', 'SYN-3']);
  assert.throws(() => appendImportLineagePage([], [], MAX_IMPORT_LINEAGE_EXPORT_ROWS + 1), /límite de exportación/);
});

test('exporta solo las columnas permitidas y conserva los delimitadores CSV', () => {
  const csv = importLineageCsv([{ source: 'Airtable', sourceRecordId: 'AT-DEMO-1', claimNumber: 'OCS-1', claimStatus: 'open', clientName: 'Fiction, Demo', importedAt: '2026-10-24T12:00:00Z', approvedAt: null, bankAccount: 'never export' }]);
  assert.match(csv, /"Fuente","Referencia de origen","Número de claim OCS"/);
  assert.match(csv, /"Airtable","AT-DEMO-1","OCS-1","open","Fiction, Demo","2026-10-24T12:00:00Z",""/);
  assert.doesNotMatch(csv, /never export|bankAccount/);
  assert.ok(csv.startsWith('\uFEFF'));
});

test('neutraliza prefijos de fórmula y escapa comillas', () => {
  const csv = importLineageCsv([{ source: '=HYPERLINK("https://invalid")', sourceRecordId: '+SUM(1,1)', clientName: 'Demo "Quoted"' }]);
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/invalid""\)"/);
  assert.match(csv, /"'\+SUM\(1,1\)"/);
  assert.match(csv, /"Demo ""Quoted"""/);
});

test('the lineage export uses the shared formula guard for locale-specific and control prefixes', () => {
  const csv = importLineageCsv([{ source: '＝HYPERLINK("https://invalid")', sourceRecordId: '\u00a0＋SUM(1,1)', clientName: '\u0000＠SUM(1,1)' }]);
  assert.match(csv, /"'＝HYPERLINK\(""https:\/\/invalid""\)"/);
  assert.match(csv, /"'\u00a0＋SUM\(1,1\)"/);
  assert.match(csv, /"'\u0000＠SUM\(1,1\)"/);
});

test('lineage downloads serialize through the shared safe row exporter', async () => {
  let blob;
  const documentRef = { body: { append() {} }, createElement() { return { click() {}, remove() {} }; } };
  const urlApi = { createObjectURL(value) { blob = value; return 'blob:lineage-demo'; }, revokeObjectURL() {} };
  assert.equal(downloadImportLineageCsv([{ source: '＝1+1' }], 'lineage.csv', { documentRef, urlApi, setTimeoutFn() {} }), true);
  assert.match(await blob.text(), /"'＝1\+1"/);
});

test('rechaza datos que no tienen forma de lista de filas', () => {
  assert.throws(() => importLineageCsv({}), /lista/);
  assert.throws(() => importLineageCsv([null]), /fila/);
});
