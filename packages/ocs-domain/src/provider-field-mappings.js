import { normalizeCustomFieldValue } from './custom-fields.js';

const SOURCE_KEY = /^[^\u0000-\u001f\u007f]{1,100}$/u;
const TARGET_KEY = /^[a-z][a-z0-9_]{1,47}$/;
const SENSITIVE_SOURCE_KEY = /(?:email|e-mail|phone|mobile|bank|account|routing|check|cheque|ssn|tax.?id|password|secret|token|credential|birth.?date)/i;
const MAX_MAPPINGS = 50;
const MAX_VALUE_LENGTH = 2000;

function invalid() {
  throw new Error('Provider custom field mapping is invalid or unavailable.');
}

/** Validate an agency-owned source-to-custom-field map against the current schema. */
export function validateProviderFieldMappings(mappings, definitions) {
  if (!Array.isArray(mappings) || mappings.length > MAX_MAPPINGS || !Array.isArray(definitions)) invalid();
  const byKey = new Map(definitions
    .filter((field) => field?.status === 'active' && field.classification !== 'restricted')
    .map((field) => [`${field.entityType}:${field.fieldKey}`, field]));
  const seenSources = new Set();
  const seenTargets = new Set();
  return Object.freeze(mappings.map((mapping) => {
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)
      || !SOURCE_KEY.test(mapping.sourceField ?? '') || SENSITIVE_SOURCE_KEY.test(mapping.sourceField)
      || !['client', 'claim'].includes(mapping.entityType) || !TARGET_KEY.test(mapping.fieldKey ?? '')) invalid();
    const sourceKey = mapping.sourceField.trim();
    const targetKey = `${mapping.entityType}:${mapping.fieldKey}`;
    if (sourceKey !== mapping.sourceField || seenSources.has(sourceKey) || seenTargets.has(targetKey)) invalid();
    const definition = byKey.get(targetKey);
    if (!definition || definition.canEdit === false || definition.classification === 'restricted') invalid();
    seenSources.add(sourceKey);
    seenTargets.add(targetKey);
    return Object.freeze({ sourceField: sourceKey, entityType: mapping.entityType, fieldKey: mapping.fieldKey });
  }));
}

/** Project only explicitly mapped, non-restricted values; raw source keys are discarded. */
export function projectProviderCustomFieldValues(row, mappings, definitions) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) invalid();
  const validMappings = validateProviderFieldMappings(mappings, definitions);
  const definitionsByKey = new Map(definitions.map((field) => [`${field.entityType}:${field.fieldKey}`, field]));
  const values = { client: {}, claim: {} };
  for (const mapping of validMappings) {
    if (!Object.hasOwn(row, mapping.sourceField)) continue;
    const sourceValue = row[mapping.sourceField];
    const definition = definitionsByKey.get(`${mapping.entityType}:${mapping.fieldKey}`);
    if (typeof sourceValue === 'string' && sourceValue.length > MAX_VALUE_LENGTH) invalid();
    if (!(typeof sourceValue === 'string' || typeof sourceValue === 'number' && Number.isFinite(sourceValue) || typeof sourceValue === 'boolean')) invalid();
    let candidate = sourceValue;
    if (definition.fieldType === 'number' && typeof sourceValue === 'string') {
      if (!/^-?(?:\d+|\d*\.\d+)$/.test(sourceValue.trim())) invalid();
      candidate = Number(sourceValue);
    } else if (definition.fieldType === 'boolean' && typeof sourceValue === 'string') {
      const normalized = sourceValue.trim().toLocaleLowerCase('en-US');
      if (!['true', 'false'].includes(normalized)) invalid();
      candidate = normalized === 'true';
    }
    try {
      const normalized = normalizeCustomFieldValue(definition, candidate);
      if (normalized !== null) values[mapping.entityType][mapping.fieldKey] = normalized;
    } catch {
      invalid();
    }
  }
  return Object.freeze({ client: Object.freeze(values.client), claim: Object.freeze(values.claim) });
}
