import { downloadCsvRows, serializeCsvRows } from './local-csv-export.js';

export const MAX_IMPORT_LINEAGE_EXPORT_ROWS = 10_000;

const columns = [
  ['source', 'Fuente'],
  ['sourceRecordId', 'Referencia de origen'],
  ['claimNumber', 'Número de claim OCS'],
  ['claimStatus', 'Estado'],
  ['clientName', 'Cliente demo'],
  ['importedAt', 'Fecha de registro'],
  ['approvedAt', 'Fecha de aprobación'],
];

function importLineageRows(records) {
  if (!Array.isArray(records)) throw new TypeError('La trazabilidad debe ser una lista.');
  const rows = [columns.map(([, label]) => label)];
  for (const record of records) {
    if (!record || typeof record !== 'object') throw new TypeError('La fila de trazabilidad no es válida.');
    rows.push(columns.map(([key]) => record[key]));
  }
  return rows;
}

export function appendImportLineagePage(records, pageItems, maxRows = MAX_IMPORT_LINEAGE_EXPORT_ROWS) {
  if (!Array.isArray(records) || !Array.isArray(pageItems)) throw new TypeError('La exportación requiere páginas de filas válidas.');
  if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > MAX_IMPORT_LINEAGE_EXPORT_ROWS) throw new RangeError('El límite de exportación no es válido.');
  if (records.length + pageItems.length > maxRows) throw new RangeError(`La exportación supera el límite de ${maxRows} filas; ajusta los filtros y vuelve a intentarlo.`);
  records.push(...pageItems);
  return records.length;
}

export function importLineageCsv(records) {
  return serializeCsvRows(importLineageRows(records));
}

export function downloadImportLineageCsv(records, filename, options) {
  return downloadCsvRows(importLineageRows(records), filename, options);
}
