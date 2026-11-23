import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReportSnapshotRows } from './report-snapshot-export.js';

test('report snapshot contains only the active filtered KPI projection and a synthetic-data watermark', () => {
  const rows = buildReportSnapshotRows({
    metrics: [{ label: 'Claims opened', value: 12 }, { label: 'Tasks on time', value: '91%' }],
    filterSummary: 'Last 30 days · Alex Parker · Water · Florida',
    generatedAt: '2026-10-26T05:00:00.000Z',
  });
  assert.deepEqual(rows, [
    ['OCS DEMO · SYNTHETIC REPORT', ''],
    ['Generated at', '2026-10-26T05:00:00.000Z'],
    ['Applied filters', 'Last 30 days · Alex Parker · Water · Florida'],
    [],
    ['Metric', 'Fictional value'],
    ['Claims opened', '12'],
    ['Tasks on time', '91%'],
    [],
    ['Data scope', 'Synthetic report fixtures only; no client or claim details'],
  ]);
});

test('report snapshot rejects missing filters, invalid time and malformed or overlong metric sets', () => {
  assert.throws(() => buildReportSnapshotRows({ metrics: [], filterSummary: '' }), /filter summary/);
  assert.throws(() => buildReportSnapshotRows({ metrics: [], filterSummary: 'all', generatedAt: 'invalid' }), /timestamp/);
  assert.throws(() => buildReportSnapshotRows({ metrics: Array.from({ length: 21 }, () => ({ label: 'A', value: 1 })), filterSummary: 'all' }), /metrics are invalid/);
  assert.throws(() => buildReportSnapshotRows({ metrics: [{ label: '', value: 1 }], filterSummary: 'all' }), /metric is invalid/);
});
