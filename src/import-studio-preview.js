import { previewClaimImport } from '../packages/ocs-domain/src/import-preview.js';
import { syntheticImportRows } from '../packages/ocs-domain/src/import-fixtures.js';
import { CLAIM_IMPORT_CSV_MAX_BYTES, parseClaimImportCsv, projectClaimImportCsvRows } from '../packages/ocs-domain/src/import-csv.js';
export { appendImportLineagePage, downloadImportLineageCsv, MAX_IMPORT_LINEAGE_EXPORT_ROWS } from './import-lineage-export.js';

export { parseClaimImportCsv, projectClaimImportCsvRows };

export const CLAIM_WIZARD_CSV_FILE_MAX_BYTES = 16 * 1024 * 1024;
export const CLAIM_WIZARD_CSV_FILE_MAX_ROWS = 10_000;
export const CLAIM_WIZARD_CSV_BATCH_ROWS = 100;
export const CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES = 200 * 1024;

import {suggestClaimWizardCsvMapping} from './import-csv-mapping.js';
export {suggestClaimWizardCsvMapping};

export async function parseCsvFile(file) {
  if (!file || !Number.isSafeInteger(file.size)) throw new Error('No se pudo leer el archivo CSV.');
  if (file.size > CLAIM_WIZARD_CSV_FILE_MAX_BYTES) throw new Error(`El CSV supera el límite local de ${CLAIM_WIZARD_CSV_FILE_MAX_BYTES} bytes.`);
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch { throw new Error('No se pudo leer el archivo CSV.'); }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch (error) { if (error instanceof TypeError) throw new Error('El archivo no contiene CSV UTF-8 válido.'); throw error; }
  const parsed=parseClaimImportCsv(text,{maxBytes:CLAIM_WIZARD_CSV_FILE_MAX_BYTES,maxRows:CLAIM_WIZARD_CSV_FILE_MAX_ROWS});
  let fingerprint='';
  try{const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);fingerprint=[...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('')}
  catch{throw new Error('No se pudo verificar la huella local del archivo CSV. El archivo no se cargó.')}
  return {...parsed,fingerprint};
}

let uploadedClaimWizardCsv = { headers: [], rows: [], busy: false, error: '', revision: 0, sequence: 0, fileName: '', byteSize: 0, fingerprint: '', corrections: Object.create(null) };

function freezeCsvResult(result) {
  const sourceHeaders = Array.isArray(result?.headers) ? Array.from(result.headers) : null;
  const sourceRows = Array.isArray(result?.rows) ? Array.from(result.rows) : null;
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || !sourceHeaders || sourceHeaders.length < 1 || sourceHeaders.length > 50
    || sourceHeaders.some(header => typeof header !== 'string' || !header || header.length > 100)
    || new Set(sourceHeaders.map(header => header.toLocaleLowerCase('en-US'))).size !== sourceHeaders.length
    || !sourceRows || sourceRows.length < 1 || sourceRows.length > CLAIM_WIZARD_CSV_FILE_MAX_ROWS
    || (result.fingerprint !== undefined && result.fingerprint !== '' && !/^[a-f0-9]{64}$/.test(result.fingerprint))) {
    throw new Error('El resultado del CSV no pasó la validación local.');
  }
  const headers = Object.freeze(sourceHeaders);
  const rows = Object.freeze(sourceRows.map(row => {
    const prototype = row && typeof row === 'object' ? Object.getPrototypeOf(row) : undefined;
    if (!row || typeof row !== 'object' || Array.isArray(row) || (prototype !== null && prototype !== Object.prototype)) throw new Error('El resultado del CSV no pasó la validación local.');
    const sourceKeys = Object.keys(row);
    if (sourceKeys.some(key => !headers.includes(key))) throw new Error('El resultado del CSV no pasó la validación local.');
    const copy = Object.create(null);
    for (const header of headers) {
      const descriptor = Object.getOwnPropertyDescriptor(row, header);
      if (descriptor && !Object.hasOwn(descriptor, 'value')) throw new Error('El resultado del CSV no pasó la validación local.');
      const value = descriptor?.value ?? '';
      if (typeof value !== 'string' || value.length > 2_000) throw new Error('El resultado del CSV no pasó la validación local.');
      copy[header] = value;
    }
    return Object.freeze(copy);
  }));
  return Object.freeze({ headers, rows, fingerprint: result.fingerprint || '' });
}

export function csvStatus() { return { ...uploadedClaimWizardCsv, corrections: Object.create(null), correctionsCount: Object.keys(uploadedClaimWizardCsv.corrections).length, batchRows: CLAIM_WIZARD_CSV_BATCH_ROWS, batchCount: Math.ceil(uploadedClaimWizardCsv.rows.length/CLAIM_WIZARD_CSV_BATCH_ROWS), rows: uploadedClaimWizardCsv.rows }; }
export function claimWizardCsvRows() { return uploadedClaimWizardCsv.rows; }
export function beginCsvUpload(metadata = {}) {
  const sequence = uploadedClaimWizardCsv.sequence + 1;
  const rawName=typeof metadata?.name==='string'?metadata.name.split(/[\\/]/).pop().trim().slice(0,120):'';
  const fileName=rawName.replace(/[\u0000-\u001f\u007f]/g,'')||'CSV local';
  const byteSize=Number.isSafeInteger(metadata?.size)&&metadata.size>=0?metadata.size:0;
  uploadedClaimWizardCsv = { ...uploadedClaimWizardCsv, headers: [], rows: [], busy: true, error: '', revision: uploadedClaimWizardCsv.revision + 1, sequence, fileName, byteSize, fingerprint:'', corrections: Object.create(null) };
  return sequence;
}
export function finishCsvUpload(sequence, result, error = '') {
  if (!sequence || sequence !== uploadedClaimWizardCsv.sequence) return false;
  let accepted = null;
  if (!error) {
    try { accepted = freezeCsvResult(result); }
    catch (validationError) { error = validationError.message; }
  }
  uploadedClaimWizardCsv = { ...uploadedClaimWizardCsv, headers: error ? [] : accepted.headers, rows: error ? [] : accepted.rows, busy: false, error, fingerprint:error?'':accepted.fingerprint, corrections: Object.create(null) };
  return true;
}
export function clearCsvUpload() {
  uploadedClaimWizardCsv = { headers: [], rows: [], busy: false, error: '', revision: uploadedClaimWizardCsv.revision + 1, sequence: uploadedClaimWizardCsv.sequence + 1, fileName: '', byteSize: 0, fingerprint:'', corrections: Object.create(null) };
}
export function correctCsvRow(rowNumber, sourceField, value) {
  if(!Number.isSafeInteger(rowNumber)||rowNumber<1||rowNumber>uploadedClaimWizardCsv.rows.length||!uploadedClaimWizardCsv.headers.includes(sourceField)||typeof value!=='string'||value.length>2000)return false;
  const index=rowNumber-1;const original=uploadedClaimWizardCsv.corrections[index]||{};
  uploadedClaimWizardCsv={...uploadedClaimWizardCsv,corrections:{...uploadedClaimWizardCsv.corrections,[index]:{...original,[sourceField]:value}},revision:uploadedClaimWizardCsv.revision+1};
  return true;
}
export function csvCorrectionValue(rowNumber, sourceField) {
  if(!Number.isSafeInteger(rowNumber)||rowNumber<1||rowNumber>uploadedClaimWizardCsv.rows.length||!uploadedClaimWizardCsv.headers.includes(sourceField))return undefined;
  const corrections=uploadedClaimWizardCsv.corrections[rowNumber-1];
  return corrections&&Object.hasOwn(corrections,sourceField)?corrections[sourceField]:undefined;
}
export function mappedCsvFieldCount(mapping={},customFieldMapping={}) {
  const mapped=[...Object.values(mapping||{}),...Object.values(customFieldMapping?.client||{}),...Object.values(customFieldMapping?.claim||{})].filter(value=>typeof value==='string'&&value&&uploadedClaimWizardCsv.headers.includes(value));
  return new Set(mapped).size;
}
function correctedCsvRows(){return uploadedClaimWizardCsv.rows.map((row,index)=>Object.assign(Object.create(null),row,uploadedClaimWizardCsv.corrections[index]||{}))}
export function claimWizardCsvBatchPlan(mapping={},customFieldMapping={}){
  const rawRows=correctedCsvRows();if(!rawRows.length)return [];
  const projected=projectClaimImportCsvRows(rawRows,mapping,customFieldMapping);const encoder=new TextEncoder();const batches=[];let start=0;let rows=[];let jsonBytes=2;
  for(let index=0;index<projected.length;index++){
    const rowBytes=encoder.encode(JSON.stringify(projected[index])).byteLength+(rows.length?1:0);
    if(rowBytes+2>CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES)throw new Error(`La fila ${index+1} supera el límite seguro de un lote. Reduce los campos mapeados o corrige el valor.`);
    if(rows.length&&(rows.length>=CLAIM_WIZARD_CSV_BATCH_ROWS||jsonBytes+rowBytes>CLAIM_WIZARD_CSV_BATCH_MAX_JSON_BYTES)){batches.push({start,end:index,rowCount:rows.length,projectedBytes:jsonBytes});start=index;rows=[];jsonBytes=2}
    const nextRow=projected[index];const bytes=encoder.encode(JSON.stringify(nextRow)).byteLength+(rows.length?1:0);rows.push(nextRow);jsonBytes+=bytes;
  }
  if(rows.length)batches.push({start,end:projected.length,rowCount:rows.length,projectedBytes:jsonBytes});
  return batches;
}
export function projectCsvRows(mapping, customFieldMapping, chunkIndex=0) {
  const batches=claimWizardCsvBatchPlan(mapping,customFieldMapping);if(!Number.isSafeInteger(chunkIndex)||chunkIndex<0||chunkIndex>=batches.length)throw new Error('El lote CSV seleccionado ya no existe.');
  return uploadedClaimWizardCsv.rows.length ? projectClaimImportCsvRows(correctedCsvRows().slice(batches[chunkIndex].start,batches[chunkIndex].end), mapping, customFieldMapping) : undefined;
}

export function importSourceRows(source) {
  if (source === 'ClaimWizard' && uploadedClaimWizardCsv.rows.length) return correctedCsvRows();
  return syntheticImportRows(source);
}

export function previewSyntheticImport({ source, mapping, customFieldDefinitions = [], customFieldMapping = {}, chunkIndex = 0 } = {}) {
  if (source === 'ClaimWizard' && uploadedClaimWizardCsv.rows.length) {
    const batch=claimWizardCsvBatchPlan(mapping,customFieldMapping)[chunkIndex];if(!Number.isSafeInteger(chunkIndex)||chunkIndex<0||!batch)throw new Error('El lote CSV seleccionado ya no existe.');
    return previewImportRows({ rows: correctedCsvRows().slice(batch.start,batch.end), mapping, customFieldDefinitions, customFieldMapping, rowNumberOffset:batch.start });
  }
  return previewClaimImport({
    rows: importSourceRows(source || 'ClaimWizard'),
    mapping,
    customFieldDefinitions,
    customFieldMapping,
    existingClaims: [{ claimNumber: 'CW-260001', reference: 'OCS-DEMO-01482' }],
  });
}

export function previewImportRows({ rows, mapping, customFieldDefinitions = [], customFieldMapping = {}, rowNumberOffset = 0 } = {}) {
  const preview=previewClaimImport({
    rows: projectClaimImportCsvRows(rows, mapping, customFieldMapping),
    mapping,
    customFieldDefinitions,
    customFieldMapping,
    existingClaims: [{ claimNumber: 'CW-260001', reference: 'OCS-DEMO-01482' }],
  });
  if(Number.isSafeInteger(rowNumberOffset)&&rowNumberOffset>0)for(const row of preview.rows)row.rowNumber+=rowNumberOffset;
  return preview;
}
