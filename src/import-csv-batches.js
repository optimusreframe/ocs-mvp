import {projectClaimImportCsvRows} from '../packages/ocs-domain/src/import-csv.js';

export const CLAIM_WIZARD_CSV_FILE_MAX_BYTES = 16 * 1024 * 1024;
export const CLAIM_WIZARD_CSV_FILE_MAX_ROWS = 10_000;
export const CLAIM_WIZARD_CSV_BATCH_ROWS = 100;
export const CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES = 200 * 1024;

// Keep headroom for the mapping and field versions in the 256 KiB preview request.
export function planCsvBatches(rows, mapping, customFieldMapping) {
  const encoder = new TextEncoder();
  const batches = [];
  let start = 0;
  let bytes = 2;
  for (const [index, row] of projectClaimImportCsvRows(rows, mapping, customFieldMapping).entries()) {
    const size = encoder.encode(JSON.stringify(row)).byteLength;
    if (size + 2 > CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES) {
      throw Object.assign(Error('Una fila supera el límite seguro de un lote. Reduce los campos mapeados.'), {code:'INVALID_IMPORT_CSV'});
    }
    if (index - start === CLAIM_WIZARD_CSV_BATCH_ROWS || bytes + size + Number(index > start) > CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES) {
      batches.push(Object.freeze({start,end:index,rowCount:index-start,projectedBytes:bytes}));
      start = index;
      bytes = 2;
    }
    bytes += size + Number(index > start);
  }
  if (rows.length) batches.push(Object.freeze({start,end:rows.length,rowCount:rows.length-start,projectedBytes:bytes}));
  return Object.freeze(batches);
}
