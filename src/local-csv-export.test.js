import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadCsvRows, serializeCsvRows } from './local-csv-export.js';

test('serializes CSV with UTF-8 BOM, CRLF, quoted delimiters, and formula-safe cells', () => {
  const csv = serializeCsvRows([
    ['Metric', 'Value'],
    ['Carrier, review', '"Draft"'],
    ['User value', '=HYPERLINK("https://example.invalid")'],
    ['Negative metric', -2],
  ]);

  assert.equal(csv, '\uFEFF"Metric","Value"\r\n"Carrier, review","""Draft"""\r\n"User value","\'=HYPERLINK(""https://example.invalid"")"\r\n"Negative metric","-2"\r\n');
});

test('neutralizes spreadsheet formulas after compatibility normalization and leading controls', () => {
  for (const value of ['＝1+1', '＋SUM(1,1)', '－2', '＠SUM(1,1)', '\u00a0=1+1', '\u0000=1+1', '\t', '\r=1+1', '\n=1+1']) {
    const escaped = value.replaceAll('"', '""');
    assert.equal(serializeCsvRows([[value]]), `\uFEFF"'${escaped}"\r\n`, `unsafe spreadsheet prefix ${JSON.stringify(value)} is treated as text`);
  }
  assert.equal(serializeCsvRows([[-2]]), '\uFEFF"-2"\r\n', 'validated numeric values remain numeric when opened in a spreadsheet');
});

test('downloads with a temporary anchor and revokes the blob URL after the browser can consume it', async () => {
  let appended;
  let removed = false;
  let revoke;
  let storedBlob;
  const body = { append(element) { appended = element; } };
  const documentRef = {
    body,
    createElement(tag) {
      assert.equal(tag, 'a');
      return { click() { this.clicked = true; }, remove() { removed = true; } };
    },
  };
  const urlApi = {
    createObjectURL(blob) { storedBlob = blob; return 'blob:local-demo'; },
    revokeObjectURL(url) { revoke = url; },
  };
  let delay;
  assert.equal(downloadCsvRows([['Metric', 'Value']], 'ocs-reporte-demo.csv', {
    documentRef,
    urlApi,
    setTimeoutFn(callback, ms) { revoke = callback; delay = ms; },
  }), true);

  assert.equal(appended.href, 'blob:local-demo');
  assert.equal(appended.download, 'ocs-reporte-demo.csv');
  assert.equal(appended.hidden, true);
  assert.equal(appended.clicked, true);
  assert.equal(removed, true);
  assert.equal(delay, 1000);
  assert.equal(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await storedBlob.arrayBuffer()), '\uFEFF"Metric","Value"\r\n');
  revoke();
  assert.equal(revoke, 'blob:local-demo');
});

test('rejects malformed rows and unsafe filenames', () => {
  assert.throws(() => serializeCsvRows(['not a row']), TypeError);
  assert.throws(() => downloadCsvRows([], '../report.csv'), TypeError);
  assert.throws(() => downloadCsvRows([[]], new String('report.csv')), TypeError);
});

test('revokes a CSV blob immediately when download initiation fails', () => {
  let revoked;
  let removed = false;
  const documentRef = {
    body: { append() {} },
    createElement() { return { click() { throw new Error('download denied'); }, remove() { removed = true; } }; },
  };
  const urlApi = {
    createObjectURL() { return 'blob:failed-demo'; },
    revokeObjectURL(url) { revoked = url; },
  };

  assert.throws(() => downloadCsvRows([['synthetic', 'csv']], 'report.csv', { documentRef, urlApi }), /download denied/);
  assert.equal(removed, true);
  assert.equal(revoked, 'blob:failed-demo');
});

test('revokes a downloaded CSV blob if deferred cleanup cannot be scheduled', () => {
  let revoked;
  const documentRef = {
    body: { append() {} },
    createElement() { return { click() {}, remove() {} }; },
  };
  const urlApi = {
    createObjectURL() { return 'blob:timer-failed-demo'; },
    revokeObjectURL(url) { revoked = url; },
  };

  assert.equal(downloadCsvRows([['synthetic', 'csv']], 'report.csv', { documentRef, urlApi, setTimeoutFn() { throw new Error('timer unavailable'); } }), true);
  assert.equal(revoked, 'blob:timer-failed-demo');
});
