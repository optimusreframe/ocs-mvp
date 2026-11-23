import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildClaimsCsv, MAX_CLAIMS_EXPORT_BYTES, MAX_CLAIMS_EXPORT_ROWS } from './claims-csv.js';

test('claims CSV has a visible synthetic watermark and an explicit non-sensitive column allowlist', () => {
  const csv = buildClaimsCsv([{
    claimNumber: 'OCS-DEMO-1001', clientName: 'Synthetic Client', lossDate: '2026-10-01',
    lossType: 'water', region: 'FL', status: 'open', stage: 'intake', updatedAt: '2026-10-26T10:00:00.000Z',
    email: 'must-not-export@example.invalid', phone: '5550101', policyNumber: 'must-not-export', mortgageAccount: 'must-not-export', lenderName: 'Synthetic private servicer',
  }], { generatedAt: '2026-10-26T12:00:00.000Z', agencyLabel: 'OCS · Synthetic Agency' });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /OCS DEMO · SYNTHETIC EXPORT/);
  assert.match(csv, /OCS · Synthetic Agency/);
  assert.match(csv, /"Claim number","Client","Loss date","Loss type","Region","Status","Stage","Last updated"/);
  assert.match(csv, /OCS-DEMO-1001/);
  assert.doesNotMatch(csv, /must-not-export|example\.invalid|mortgageAccount|Synthetic private servicer|lenderName/);
});

test('claims CSV neutralizes spreadsheet formulas and quotes delimiters and line breaks', () => {
  const csv = buildClaimsCsv([{
    claimNumber: '=HYPERLINK("https://invalid.example","x")',
    clientName: 'Synthetic, Client\nSecond line', lossDate: '2026-10-01', lossType: '+SUM(1,1)',
    region: 'FL', status: 'open', stage: '@malicious', updatedAt: '2026-10-26T10:00:00.000Z',
  }]);
  assert.ok(csv.includes("'=HYPERLINK(\"\"https://invalid.example\"\",\"\"x\"\")"));
  assert.match(csv, /"Synthetic, Client\nSecond line"/);
  assert.match(csv, /'\+SUM\(1,1\)/);
  assert.match(csv, /'@malicious/);
});

test('claims CSV enforces row, byte, timestamp, and field bounds', () => {
  assert.throws(() => buildClaimsCsv(Array.from({ length: MAX_CLAIMS_EXPORT_ROWS + 1 }, () => ({}))), /at most/);
  assert.throws(() => buildClaimsCsv([], { generatedAt: 'not-a-date' }), /generation time/);
  assert.throws(() => buildClaimsCsv([{ clientName: 'x\u0000y' }]), /Invalid clientName/);
  assert.throws(() => buildClaimsCsv([{ clientName: 'x'.repeat(201) }]), /Invalid clientName/);
  assert.throws(() => buildClaimsCsv(Array.from({ length: MAX_CLAIMS_EXPORT_ROWS }, () => ({
    claimNumber: 'C'.repeat(120), clientName: 'x'.repeat(200), lossDate: 'd'.repeat(120),
    lossType: 'l'.repeat(120), region: 'r'.repeat(120), status: 's'.repeat(120),
    stage: 'g'.repeat(120), updatedAt: 'u'.repeat(120),
  }))), new RegExp(`${MAX_CLAIMS_EXPORT_BYTES} bytes`));
});
