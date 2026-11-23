export const CLAIM_IMPORT_CSV_MAX_BYTES = 256 * 1024;
export const CLAIM_IMPORT_CSV_MAX_ROWS = 100;
export const CLAIM_IMPORT_CSV_MAX_COLUMNS = 50;
export const CLAIM_IMPORT_CSV_MAX_CELL_CHARS = 2_000;

function fail(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_IMPORT_CSV' });
}

export function parseClaimImportCsv(text, {
  maxBytes = CLAIM_IMPORT_CSV_MAX_BYTES,
  maxRows = CLAIM_IMPORT_CSV_MAX_ROWS,
  maxColumns = CLAIM_IMPORT_CSV_MAX_COLUMNS,
  maxCellChars = CLAIM_IMPORT_CSV_MAX_CELL_CHARS,
} = {}) {
  if (typeof text !== 'string') fail('El archivo debe ser texto CSV UTF-8.');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxRows) || maxRows < 1 || !Number.isSafeInteger(maxColumns) || maxColumns < 1 || !Number.isSafeInteger(maxCellChars) || maxCellChars < 1) {
    fail('Los límites del lector CSV no son válidos.');
  }
  if (new TextEncoder().encode(text).byteLength > maxBytes) fail(`El CSV supera el límite local de ${maxBytes} bytes.`);

  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const table = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let closedQuote = false;
  const pushCell = () => {
    if (cell.length > maxCellChars) fail(`Una celda supera ${maxCellChars} caracteres.`);
    row.push(cell);
    if (row.length > maxColumns) fail(`El CSV supera el límite de ${maxColumns} columnas.`);
    cell = '';
    closedQuote = false;
  };
  const pushRow = () => {
    pushCell();
    if (row.some(value => value.trim() !== '')) table.push(row);
    row = [];
    if (table.length > maxRows + 1) fail(`El CSV supera el límite de ${maxRows} registros.`);
  };

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') { cell += '"'; index += 1; }
        else { quoted = false; closedQuote = true; }
      } else cell += char;
      if (cell.length > maxCellChars) fail(`Una celda supera ${maxCellChars} caracteres.`);
      continue;
    }
    if (closedQuote && char !== ',' && char !== '\r' && char !== '\n') fail('Hay texto después del cierre de comillas en el CSV.');
    if (char === '"') {
      if (cell.length) fail('Hay comillas fuera de una celda CSV entrecomillada.');
      quoted = true;
    } else if (char === ',') pushCell();
    else if (char === '\r' || char === '\n') {
      pushRow();
      if (char === '\r' && input[index + 1] === '\n') index += 1;
    } else cell += char;
    if (cell.length > maxCellChars) fail(`Una celda supera ${maxCellChars} caracteres.`);
  }
  if (quoted) fail('El CSV termina con una celda sin cerrar.');
  if (cell.length || row.length || closedQuote) pushRow();

  if (table.length < 2) fail('El CSV debe tener encabezados y al menos un registro.');
  const headers = table[0].map(value => value.trim());
  if (headers.some(value => !value)) fail('Cada columna del CSV necesita un encabezado.');
  const normalized = headers.map(value => value.toLocaleLowerCase('en-US'));
  if (new Set(normalized).size !== normalized.length) fail('El CSV contiene encabezados repetidos.');
  const records = table.slice(1).map((values, index) => {
    if (values.length > headers.length) fail(`El registro ${index + 1} contiene más columnas que el encabezado.`);
    const record = Object.create(null);
    headers.forEach((header, headerIndex) => { record[header] = values[headerIndex] ?? ''; });
    return record;
  });
  return Object.freeze({ headers: Object.freeze(headers), rows: Object.freeze(records), rowCount: records.length });
}

export function projectClaimImportCsvRows(rows, mapping = {}, customFieldMapping = {}) {
  if (!Array.isArray(rows) || !mapping || typeof mapping !== 'object' || Array.isArray(mapping)) fail('No se pueden proyectar estas filas del CSV.');
  const selected = new Set(Object.values(mapping).filter(value => typeof value === 'string' && value.length <= 100));
  for (const entity of ['client', 'claim']) {
    const fields = customFieldMapping?.[entity];
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
      for (const sourceField of Object.values(fields)) if (typeof sourceField === 'string' && sourceField.length <= 100) selected.add(sourceField);
    }
  }
  return rows.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('Una fila CSV no es válida.');
    const projected = Object.create(null);
    for (const sourceField of selected) {
      const value = row[sourceField];
      if (typeof value === 'string' || typeof value === 'number') projected[sourceField] = String(value);
    }
    return projected;
  });
}
