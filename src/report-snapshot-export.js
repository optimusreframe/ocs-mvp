const MAX_METRICS = 20;

export function buildReportSnapshotRows({ metrics, filterSummary, generatedAt = new Date().toISOString() } = {}) {
  if (!Array.isArray(metrics) || metrics.length > MAX_METRICS) throw new TypeError('Report snapshot metrics are invalid.');
  if (typeof filterSummary !== 'string' || filterSummary.trim().length < 1 || filterSummary.length > 500) throw new TypeError('Report snapshot filter summary is invalid.');
  if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))) throw new TypeError('Report snapshot timestamp is invalid.');
  const rows = [
    ['OCS DEMO · SYNTHETIC REPORT', ''],
    ['Generated at', new Date(generatedAt).toISOString()],
    ['Applied filters', filterSummary.trim()],
    [],
    ['Metric', 'Fictional value'],
  ];
  for (const metric of metrics) {
    if (!metric || typeof metric.label !== 'string' || !metric.label.trim() || metric.label.length > 120
      || !['string', 'number'].includes(typeof metric.value) || String(metric.value).length > 120) {
      throw new TypeError('Report snapshot metric is invalid.');
    }
    rows.push([metric.label.trim(), String(metric.value)]);
  }
  rows.push([], ['Data scope', 'Synthetic report fixtures only; no client or claim details']);
  return rows;
}
