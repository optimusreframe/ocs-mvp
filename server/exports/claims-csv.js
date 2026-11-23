const CLAIM_EXPORT_COLUMNS = Object.freeze([
  ['Claim number', 'claimNumber'],
  ['Client', 'clientName'],
  ['Loss date', 'lossDate'],
  ['Loss type', 'lossType'],
  ['Region', 'region'],
  ['Status', 'status'],
  ['Stage', 'stage'],
  ['Last updated', 'updatedAt'],
]);

export const MAX_CLAIMS_EXPORT_ROWS = 1000;
export const MAX_CLAIMS_EXPORT_BYTES = 1024 * 1024;

function csvCell(value) {
  let text = String(value ?? '');
  const normalized = text.normalize('NFKC');
  const formulaLike = /^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(normalized);
  const startsWithControl = /^[\u0000-\u001F\u007F]/.test(text);
  if (formulaLike || startsWithControl) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function assertText(value, field, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new TypeError(`Invalid ${field} in claims export.`);
  }
  return value;
}

/**
 * Serialize an already-authorized, bounded claim projection. Never pass DB rows
 * directly: callers must select only the fields in CLAIM_EXPORT_COLUMNS under
 * the active agency and actor scope.
 */
export function buildClaimsCsv(rows, { generatedAt = new Date().toISOString(), agencyLabel = 'OCS Demo', filterSummary = 'All authorized claims' } = {}) {
  if (!Array.isArray(rows) || rows.length > MAX_CLAIMS_EXPORT_ROWS) {
    throw new TypeError(`Claims export must contain at most ${MAX_CLAIMS_EXPORT_ROWS} rows.`);
  }
  if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))) {
    throw new TypeError('Invalid claims export generation time.');
  }
  assertText(agencyLabel, 'agency label', 120);
  assertText(filterSummary, 'filter summary', 300);

  const outputRows = [
    ['OCS DEMO · SYNTHETIC EXPORT', agencyLabel],
    ['Generated at', new Date(generatedAt).toISOString()],
    ['Applied filters', filterSummary],
    [],
    CLAIM_EXPORT_COLUMNS.map(([label]) => label),
    ...rows.map((row) => CLAIM_EXPORT_COLUMNS.map(([, key]) => {
      const value = row?.[key];
      if (value === null || value === undefined) return '';
      if (typeof value === 'string') return assertText(value, key, key === 'clientName' ? 200 : 120);
      throw new TypeError(`Invalid ${key} in claims export.`);
    })),
  ];
  const csv = `\uFEFF${outputRows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
  if (Buffer.byteLength(csv, 'utf8') > MAX_CLAIMS_EXPORT_BYTES) {
    throw new RangeError(`Claims export exceeds ${MAX_CLAIMS_EXPORT_BYTES} bytes.`);
  }
  return csv;
}
