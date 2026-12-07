import { fail } from './errors.js';
import { MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY, normalizeCustomFieldValue } from './custom-fields.js';

const IMPORTABLE_FIELDS = Object.freeze(['sourceRecordId', 'sourceVersion', 'claimNumber', 'customerName', 'lossDate', 'lossType', 'propertyAddress', 'propertyCity', 'propertyRegion', 'propertyPostalCode', 'mortgageLenderName', 'mortgageLoanStatus', 'mortgageEscrowStatus', 'mortgageLastVerifiedOn']);
const REQUIRED_FIELDS = Object.freeze(['sourceRecordId', 'claimNumber', 'customerName', 'lossDate', 'lossType', 'propertyAddress', 'propertyCity', 'propertyRegion', 'propertyPostalCode']);
const FIELD_LIMITS = Object.freeze({ sourceRecordId: 128, sourceVersion: 128, claimNumber: 120, customerName: 160, lossDate: 10, lossType: 80, propertyAddress: 200, propertyCity: 100, propertyRegion: 2, propertyPostalCode: 16, mortgageLenderName: 160, mortgageLoanStatus: 16, mortgageEscrowStatus: 20, mortgageLastVerifiedOn: 10 });
const LOSS_TYPES = Object.freeze({ water: 'water', mold: 'mold', mould: 'mold', wind: 'wind', hurricane: 'hurricane', fire: 'fire', other: 'other' });
function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeClaimNumber(value) {
  const number=normalizeText(value);
  // Migration 044 filters to ASCII before folding case. A present number
  // containing only symbols still occupies the empty key in the tenant index.
  return number ? number.replace(/[^A-Za-z0-9]/g,'').toUpperCase() : null;
}

function validDate(value) {
  const date = normalizeText(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

function normalizeLossType(value) {
  const normalized = normalizeText(value).toLocaleLowerCase('en-US').replace(/\s+loss$/i, '');
  return LOSS_TYPES[normalized] || '';
}

function sourceValue(row, sourceField) {
  if (!sourceField || typeof sourceField !== 'string' || sourceField.length > 100) return '';
  const value = row[sourceField];
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function mapCustomValues(raw, entityType, definitions, mapping) {
  const values = {};
  const issues = [];
  const review = [];
  const entityDefinitions = definitions.filter((field) => field.entityType === entityType && field.status !== 'archived');
  for (const field of entityDefinitions) {
    const sourceField = mapping?.[entityType]?.[field.fieldKey];
    const source = sourceValue(raw, sourceField);
    if (!source) {
      const requiredMissing = Boolean(field.required);
      if (requiredMissing) issues.push(`Falta el campo requerido de ${entityType}: ${field.label}.`);
      review.push({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, required: Boolean(field.required), canEdit: field.canEdit !== false, status: requiredMissing ? 'missing_required' : 'empty', value: null });
      continue;
    }
    let candidate = source;
    if (field.fieldType === 'number') {
      if (!/^-?(?:\d+|\d*\.\d+)$/.test(source)) {
        issues.push(`Valor numérico inválido para ${field.label}.`);
        review.push({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, required: Boolean(field.required), canEdit: field.canEdit !== false, status: 'invalid', value: null });
        continue;
      }
      candidate = Number(source);
    } else if (field.fieldType === 'boolean') {
      if (source !== 'true' && source !== 'false') {
        issues.push(`Valor sí/no inválido para ${field.label}; usa true o false.`);
        review.push({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, required: Boolean(field.required), canEdit: field.canEdit !== false, status: 'invalid', value: null });
        continue;
      }
      candidate = source === 'true';
    }
    try {
      const normalized = normalizeCustomFieldValue(field, candidate);
      const canEdit = field.canEdit !== false;
      if (!canEdit) issues.push(`El rol actual no puede importar el campo ${field.label}.`);
      review.push({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, required: Boolean(field.required), canEdit, status: canEdit ? (normalized === null ? 'empty' : 'valid') : 'read_only', value: normalized });
      if (normalized !== null && canEdit) values[field.fieldKey] = normalized;
    } catch {
      issues.push(`Valor incompatible con el campo ${field.label}.`);
      if (field.canEdit === false) issues.push(`El rol actual no puede importar el campo ${field.label}.`);
      review.push({ fieldKey: field.fieldKey, label: field.label, fieldType: field.fieldType, required: Boolean(field.required), canEdit: field.canEdit !== false, status: 'invalid', value: null });
    }
  }
  return { values, issues, review };
}

/**
 * Build a read-only import preview from already supplied records.
 * Only the explicit claim allowlist is copied into the result; source payloads
 * and financial/contact fields are never returned or persisted here.
 */
export function previewClaimImport({ rows, mapping, existingClaims = [], customFieldDefinitions = [], customFieldMapping = {}, previouslyImportedSourceRecordIds = [], maxRows = 1000 } = {}) {
  if (!Number.isInteger(maxRows) || maxRows < 1 || maxRows > 10000) fail('invalid_import_limit', 'Import preview row limit must be between 1 and 10000.');
  if (!Array.isArray(rows) || !rows.length || rows.length > maxRows) fail('invalid_import_rows', `Import preview must contain between 1 and ${maxRows} rows.`);
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) fail('invalid_import_mapping', 'A field mapping is required.');
  if (!Array.isArray(existingClaims)) fail('invalid_existing_claims', 'Existing claims must be an array.');
  if (!Array.isArray(previouslyImportedSourceRecordIds) || previouslyImportedSourceRecordIds.some((id) => typeof id !== 'string' || id.length > FIELD_LIMITS.sourceRecordId)) fail('invalid_import_lineage', 'Previously imported source record identifiers must be a valid list.');
  if (!Array.isArray(customFieldDefinitions) || customFieldDefinitions.length > MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY * 2) fail('invalid_custom_field_definitions', `Import preview supports up to ${MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY} configured custom fields per entity.`);
  if (customFieldDefinitions.some((field) => !field || !['client', 'claim'].includes(field.entityType) || typeof field.fieldKey !== 'string' || !/^[a-z][a-z0-9_]{1,47}$/.test(field.fieldKey) || !['text', 'number', 'date', 'boolean', 'select'].includes(field.fieldType))) fail('invalid_custom_field_definitions', 'A configured custom field is invalid.');
  const customFieldCounts = customFieldDefinitions.reduce((counts, field) => ({ ...counts, [field.entityType]: counts[field.entityType] + 1 }), { client: 0, claim: 0 });
  if (customFieldCounts.client > MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY || customFieldCounts.claim > MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY) fail('invalid_custom_field_definitions', `Import preview supports up to ${MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY} configured custom fields per entity.`);
  const customFieldKeys = customFieldDefinitions.map((field) => `${field.entityType}:${field.fieldKey}`);
  if (new Set(customFieldKeys).size !== customFieldKeys.length) fail('invalid_custom_field_definitions', 'Custom field keys must be unique within each entity.');
  if (!customFieldMapping || typeof customFieldMapping !== 'object' || Array.isArray(customFieldMapping)) fail('invalid_custom_field_mapping', 'Custom field mappings must be an object.');

  const sourceClaimNumbers = new Map();
  const sourceRecordIds = new Map();
  const existingByClaimNumber = new Map();
  const previouslyImported = new Set(previouslyImportedSourceRecordIds);
  for (const claim of existingClaims) {
    if (!claim || typeof claim !== 'object') continue;
    const key = normalizeClaimNumber(claim.claimNumber);
    if (key !== null) existingByClaimNumber.set(key, String(claim.reference || 'Claim existente · demo'));
  }

  const mapped = rows.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('invalid_import_row', `Source row ${index + 1} must be an object.`);
    const values = Object.fromEntries(IMPORTABLE_FIELDS.map((field) => [field, sourceValue(raw, mapping[field])]));
    const sourceLossType=values.lossType;values.lossType=normalizeLossType(sourceLossType);values.propertyRegion=values.propertyRegion.toLocaleUpperCase('en-US');
    const missing = REQUIRED_FIELDS.filter((field) => !values[field]);
    const mappedClient = mapCustomValues(raw, 'client', customFieldDefinitions, customFieldMapping);
    const mappedClaim = mapCustomValues(raw, 'claim', customFieldDefinitions, customFieldMapping);
    const policyholders=Array.isArray(raw.policyholders)?raw.policyholders.map(normalizeText).filter(Boolean).slice(0,10):[values.customerName];
    const issues = [...mappedClient.issues, ...mappedClaim.issues];
    if(!policyholders.length||policyholders.some(name=>name.length>200))issues.push('Los policyholders deben incluir al menos un nombre ficticio de hasta 200 caracteres.');
    if (missing.length) issues.push(`Faltan campos: ${missing.join(', ')}`);
    const tooLong = IMPORTABLE_FIELDS.filter((field) => values[field].length > FIELD_LIMITS[field]);
    if (tooLong.length) issues.push(`Campos exceden el límite: ${tooLong.join(', ')}`);
    if (values.sourceRecordId && !/^[A-Za-z0-9._:-]+$/.test(values.sourceRecordId)) issues.push('Identificador externo inválido.');
    if (values.sourceVersion && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(values.sourceVersion)) issues.push('Versión opaca de origen inválida.');
    const alreadyImported = Boolean(values.sourceRecordId && previouslyImported.has(values.sourceRecordId));
    if (alreadyImported) issues.push('Este registro de origen ya está asociado a una importación previa de la agencia.');
    if (values.lossDate && !validDate(values.lossDate)) issues.push('Fecha de pérdida inválida; usa YYYY-MM-DD.');
    if (values.mortgageLenderName && values.mortgageLenderName.length > FIELD_LIMITS.mortgageLenderName) issues.push('El nombre de la entidad hipotecaria supera el límite permitido.');
    if (!values.mortgageLenderName && [values.mortgageLoanStatus, values.mortgageEscrowStatus, values.mortgageLastVerifiedOn].some(Boolean)) issues.push('Los datos hipotecarios requieren mapear la entidad hipotecaria.');
    if (values.mortgageLoanStatus && !['active', 'paid_off', 'unknown'].includes(values.mortgageLoanStatus)) issues.push('Estado de hipoteca inválido.');
    if (values.mortgageEscrowStatus && !['escrowed', 'not_escrowed', 'unknown'].includes(values.mortgageEscrowStatus)) issues.push('Estado escrow inválido.');
    if (values.mortgageLastVerifiedOn && !validDate(values.mortgageLastVerifiedOn)) issues.push('Fecha de verificación de hipoteca inválida; usa YYYY-MM-DD.');
    if(sourceLossType&&!values.lossType)issues.push('Tipo de pérdida incompatible con el catálogo de OCS.');
    if(values.propertyRegion&&!/^[A-Z]{2}$/.test(values.propertyRegion))issues.push('Región de la propiedad inválida; usa el código de dos letras.');
    const normalizedNumber = normalizeClaimNumber(values.claimNumber);
    const existingReference = existingByClaimNumber.get(normalizedNumber);
    if (normalizedNumber !== null) {
      const indexes = sourceClaimNumbers.get(normalizedNumber) || [];
      indexes.push(index);sourceClaimNumbers.set(normalizedNumber,indexes);
    }
    if (values.sourceRecordId) {
      const indexes = sourceRecordIds.get(values.sourceRecordId) || [];
      indexes.push(index);sourceRecordIds.set(values.sourceRecordId,indexes);
    }
    const status = missing.length || tooLong.length || issues.some((issue) => !issue.startsWith('Este registro de origen ya está asociado')) || (values.sourceRecordId && !/^[A-Za-z0-9._:-]+$/.test(values.sourceRecordId)) || !validDate(values.lossDate) || (values.mortgageLastVerifiedOn && !validDate(values.mortgageLastVerifiedOn)) ? 'invalid'
      : alreadyImported ? 'already_imported' : existingReference ? 'existing_match' : 'new_candidate';
    return {
      rowNumber: index + 1,
      sourceRecordId: values.sourceRecordId,
      sourceVersion: values.sourceVersion || null,
      status,
      existingReference: existingReference || null,
      issues,
      client: { displayName: values.customerName, customFields: mappedClient.values, customFieldReview: mappedClient.review },
      property: { addressLine1: values.propertyAddress, city: values.propertyCity, region: values.propertyRegion, postalCode: values.propertyPostalCode },
      claim: { ...Object.fromEntries(IMPORTABLE_FIELDS.filter((field) => !['sourceRecordId', 'sourceVersion'].includes(field) && !field.startsWith('property') && !field.startsWith('mortgage')).map((field) => [field, values[field]])), customerName: values.customerName, region: values.propertyRegion, customFields: mappedClaim.values, customFieldReview: mappedClaim.review },
      policyholders,
      mortgage: values.mortgageLenderName ? {
        lenderName: values.mortgageLenderName,
        loanStatus: ['active', 'paid_off', 'unknown'].includes(values.mortgageLoanStatus) ? values.mortgageLoanStatus : 'unknown',
        escrowStatus: ['escrowed', 'not_escrowed', 'unknown'].includes(values.mortgageEscrowStatus) ? values.mortgageEscrowStatus : 'unknown',
        lastVerifiedOn: values.mortgageLastVerifiedOn || null,
      } : null,
    };
  });

  for (const indexes of sourceRecordIds.values()) {
    if (indexes.length < 2) continue;
    const rowsLabel = indexes.map((index) => index + 1).join(' y ');
    for (const index of indexes) {
      if (['invalid','already_imported'].includes(mapped[index].status)) continue;
      mapped[index].status = 'conflict';
      mapped[index].issues.push(`Identificador externo duplicado dentro del origen (filas ${rowsLabel}).`);
    }
  }

  for (const indexes of sourceClaimNumbers.values()) {
    if (indexes.length < 2) continue;
    const rowsLabel = indexes.map((index) => index + 1).join(' y ');
    for (const index of indexes) {
      if (['invalid','already_imported'].includes(mapped[index].status)) continue;
      mapped[index].status = 'conflict';
      mapped[index].issues.push(`Número de claim duplicado dentro del origen (filas ${rowsLabel}).`);
    }
  }
  const counts = mapped.reduce((result, item) => { result[item.status] += 1; return result; }, { new_candidate: 0, existing_match: 0, conflict: 0, invalid: 0, already_imported: 0 });
  return { rows: mapped, counts, importableCount: counts.new_candidate, requiresReview: counts.existing_match + counts.conflict + counts.invalid };
}

export const claimImportFields = IMPORTABLE_FIELDS;
