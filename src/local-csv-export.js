export function serializeCsvRows(rows) {
  if (!Array.isArray(rows) || rows.some((row) => !Array.isArray(row))) {
    throw new TypeError('CSV rows must be an array of arrays');
  }

  const cell = (value) => {
    let text = String(value ?? '');
    const normalized = text.normalize('NFKC');
    const formulaLike = /^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(normalized);
    const startsWithControl = /^[\u0000-\u001F\u007F]/.test(text);
    if (!(typeof value === 'number' && Number.isFinite(value)) && (formulaLike || startsWithControl)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };

  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

function downloadCsvText(csvText, filename, {
  documentRef = globalThis.document,
  urlApi = globalThis.URL,
  setTimeoutFn = globalThis.setTimeout,
  BlobCtor = globalThis.Blob,
} = {}) {
  if (typeof csvText !== 'string') {
    throw new TypeError('CSV content must be text');
  }
  if (typeof filename !== 'string' || !filename || /[\\/\u0000-\u001f\u007f]/.test(filename)) {
    throw new TypeError('CSV filename must be a plain filename');
  }
  if (typeof BlobCtor !== 'function') {
    throw new Error('Local CSV download is unavailable in this environment');
  }

  const blob = new BlobCtor([csvText], { type: 'text/csv;charset=utf-8' });
  return downloadLocalBlob(blob, filename, { documentRef, urlApi, setTimeoutFn });
}

export function downloadCsvRows(rows, filename, options) {
  return downloadCsvText(serializeCsvRows(rows), filename, options);
}
import { downloadLocalBlob } from './local-blob-download.js';

