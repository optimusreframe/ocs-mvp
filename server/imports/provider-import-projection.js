import { projectProviderCustomFieldValues, validateProviderFieldMappings } from '../../packages/ocs-domain/src/provider-field-mappings.js';

const MAX_TEXT_LENGTH = Object.freeze({
  sourceRecordId: 128,
  sourceVersion: 128,
  claimNumber: 120,
  customerName: 160,
  lossDate: 10,
  lossType: 80,
  propertyAddress: 200,
  propertyCity: 100,
  propertyRegion: 2,
  propertyPostalCode: 16,
  mortgageLenderName: 160,
  mortgageLoanStatus: 16,
  mortgageEscrowStatus: 20,
  mortgageLastVerifiedOn: 10,
});
const ALLOWED_FIELDS = Object.freeze(Object.keys(MAX_TEXT_LENGTH));
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const FIELD_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid() {
  throw new Error('Provider import row could not be projected safely.');
}

/**
 * Drop all source properties except fields accepted by the OCS import preview.
 * This boundary deliberately excludes contact, financial-account, credential,
 * and arbitrary custom fields. Tenant mappings can be added after review.
 */
function projectStoredCustomFields(row, projected) {
  if (!Object.hasOwn(row, 'customFields') && !Object.hasOwn(row, 'mappingVersion') && !Object.hasOwn(row, 'mappedFieldVersions')) return;
  const fields = row.customFields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)
    || Object.keys(fields).some((entity) => !['client', 'claim'].includes(entity))) invalid();
  const safeFields = { client: {}, claim: {} };
  for (const entity of ['client', 'claim']) {
    const values = fields[entity] ?? {};
    if (!values || typeof values !== 'object' || Array.isArray(values)
      || Object.keys(values).length > 50) invalid();
    for (const [key, value] of Object.entries(values)) {
      if (!/^[a-z][a-z0-9_]{1,47}$/.test(key)
        || !(typeof value === 'string' && value.length <= 2000)
          && !(typeof value === 'number' && Number.isFinite(value))
          && typeof value !== 'boolean') invalid();
      safeFields[entity][key] = value;
    }
  }
  if (!Number.isSafeInteger(row.mappingVersion) || row.mappingVersion < 1
    || !Array.isArray(row.mappedFieldVersions) || row.mappedFieldVersions.length > 50) invalid();
  const seen = new Set();
  projected.customFields = safeFields;
  projected.mappingVersion = row.mappingVersion;
  projected.mappedFieldVersions = row.mappedFieldVersions.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || !FIELD_UUID.test(item.id ?? '') || !Number.isSafeInteger(item.version) || item.version < 1
      || seen.has(item.id)) invalid();
    seen.add(item.id);
    return { id: item.id, version: item.version };
  });
}

export function projectProviderImportRows(rows, {
  customFieldMappings = null,
  customFieldDefinitions = [],
  mappingVersion = null,
  allowStoredCustomFields = false,
} = {}) {
  if (!Array.isArray(rows) || rows.length > 100) invalid();
  const hasMappings = customFieldMappings !== null;
  if (hasMappings && (!Number.isSafeInteger(mappingVersion) || mappingVersion < 1)) invalid();
  if (!hasMappings && (!Array.isArray(customFieldDefinitions) || customFieldDefinitions.length !== 0)) invalid();
  if (hasMappings) {
    try { validateProviderFieldMappings(customFieldMappings, customFieldDefinitions); } catch { invalid(); }
  }
  return rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Object.getPrototypeOf(row) !== Object.prototype) invalid();
    const projected = {};
    for (const field of ALLOWED_FIELDS) {
      if (!Object.hasOwn(row, field)) continue;
      const value = row[field];
      if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH[field]) invalid();
      projected[field] = value;
    }
    if (typeof projected.sourceRecordId !== 'string' || !OPAQUE_ID.test(projected.sourceRecordId)) invalid();
    if (projected.sourceVersion !== undefined && projected.sourceVersion !== ''
      && !OPAQUE_ID.test(projected.sourceVersion)) invalid();
    if (Object.hasOwn(row, 'policyholders')) {
      if (!Array.isArray(row.policyholders) || row.policyholders.length > 10
        || row.policyholders.some((name) => typeof name !== 'string' || name.length > 200)) invalid();
      projected.policyholders = [...row.policyholders];
    }
    if (hasMappings) {
      try {
        projected.customFields = projectProviderCustomFieldValues(row, customFieldMappings, customFieldDefinitions);
      } catch { invalid(); }
      projected.mappingVersion = mappingVersion;
      const definitionsByTarget = new Map(customFieldDefinitions.map((field) => [`${field.entityType}:${field.fieldKey}`, field]));
      projected.mappedFieldVersions = customFieldMappings.map((mapping) => {
        const definition = definitionsByTarget.get(`${mapping.entityType}:${mapping.fieldKey}`);
        if (!definition || !FIELD_UUID.test(definition.id ?? '') || !Number.isSafeInteger(definition.version) || definition.version < 1) invalid();
        return { id: definition.id, version: definition.version };
      });
    } else if (allowStoredCustomFields) {
      projectStoredCustomFields(row, projected);
    }
    return projected;
  });
}
