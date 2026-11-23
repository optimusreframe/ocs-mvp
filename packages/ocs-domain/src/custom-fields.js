import { fail } from './errors.js';

export const customFieldRoles = Object.freeze(['adjuster', 'assistant', 'accounting']);
export const customFieldTypes = Object.freeze(['text', 'number', 'date', 'boolean', 'select']);
export const customFieldClassifications = Object.freeze(['internal', 'sensitive', 'restricted']);
export const MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY = 50;

const roleList = (value, field) => {
  if (!Array.isArray(value) || value.length > customFieldRoles.length || value.some((role) => !customFieldRoles.includes(role))) {
    fail('CUSTOM_FIELD_ROLES_INVALID', `${field} must contain supported agency roles only.`);
  }
  const unique = [...new Set(value)];
  if (unique.length !== value.length) fail('CUSTOM_FIELD_ROLES_DUPLICATE', `${field} cannot contain duplicate roles.`);
  return unique.sort();
};

export function validateCustomFieldDefinition(input, previous = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('CUSTOM_FIELD_INVALID', 'A custom-field definition is required.');
  const entityType = input.entityType ?? previous?.entityType;
  if (!['client', 'claim'].includes(entityType)) fail('CUSTOM_FIELD_ENTITY_INVALID', 'Custom fields must belong to a client or claim.');

  const fieldKey = input.fieldKey ?? previous?.fieldKey;
  if (typeof fieldKey !== 'string' || !/^[a-z][a-z0-9_]{1,47}$/.test(fieldKey)) {
    fail('CUSTOM_FIELD_KEY_INVALID', 'Field keys must start with a lowercase letter and contain 2–48 lowercase letters, numbers, or underscores.');
  }

  const label = input.label ?? previous?.label;
  if (typeof label !== 'string' || !label.trim() || label.trim().length > 80) fail('CUSTOM_FIELD_LABEL_INVALID', 'A field label of 1–80 characters is required.');

  const fieldType = input.fieldType ?? previous?.fieldType;
  if (!customFieldTypes.includes(fieldType)) fail('CUSTOM_FIELD_TYPE_INVALID', 'Choose a supported field type.');

  const options = input.options ?? previous?.options ?? [];
  if (!Array.isArray(options) || options.length > 50 || options.some((option) => typeof option !== 'string' || !option.trim() || option.trim().length > 80)) {
    fail('CUSTOM_FIELD_OPTIONS_INVALID', 'Select options must be non-empty text values of at most 80 characters.');
  }
  const normalizedOptions = options.map((option) => option.trim());
  const normalizedOptionKeys = normalizedOptions.map((option) => option.toLocaleLowerCase('en-US'));
  if (new Set(normalizedOptionKeys).size !== normalizedOptionKeys.length) fail('CUSTOM_FIELD_OPTIONS_DUPLICATE', 'Select options cannot contain duplicates.');
  if (fieldType === 'select' && normalizedOptions.length < 1) fail('CUSTOM_FIELD_OPTIONS_REQUIRED', 'Select fields need at least one option.');
  if (fieldType !== 'select' && normalizedOptions.length) fail('CUSTOM_FIELD_OPTIONS_NOT_ALLOWED', 'Only select fields can define options.');

  const required = input.required ?? previous?.required ?? false;
  if (typeof required !== 'boolean') fail('CUSTOM_FIELD_REQUIRED_INVALID', 'Required must be true or false.');
  const classification = input.classification ?? previous?.classification ?? 'restricted';
  if (!customFieldClassifications.includes(classification)) fail('CUSTOM_FIELD_CLASSIFICATION_INVALID', 'Choose an allowed field classification.');
  const readRoles = roleList(input.readRoles ?? previous?.readRoles ?? ['adjuster', 'assistant'], 'readRoles');
  const writeRoles = roleList(input.writeRoles ?? previous?.writeRoles ?? ['adjuster', 'assistant'], 'writeRoles');
  if (writeRoles.some((role) => !readRoles.includes(role))) fail('CUSTOM_FIELD_WRITE_SCOPE_INVALID', 'Every role allowed to edit a field must also be allowed to read it.');
  if (!Number.isInteger(input.sortOrder ?? previous?.sortOrder ?? 0) || (input.sortOrder ?? previous?.sortOrder ?? 0) < 0 || (input.sortOrder ?? previous?.sortOrder ?? 0) > 10000) {
    fail('CUSTOM_FIELD_SORT_ORDER_INVALID', 'Sort order must be an integer from 0 to 10000.');
  }
  const status = input.status ?? previous?.status ?? 'active';
  if (!['active', 'archived'].includes(status)) fail('CUSTOM_FIELD_STATUS_INVALID', 'Choose active or archived status.');

  return {
    entityType,
    fieldKey,
    label: label.trim(),
    fieldType,
    options: normalizedOptions,
    required,
    classification,
    readRoles,
    writeRoles,
    sortOrder: input.sortOrder ?? previous?.sortOrder ?? 0,
    status,
  };
}

export function projectCustomFieldDefinition(field, role) {
  if (!field || !['agency_admin', ...customFieldRoles].includes(role)) return null;
  if (role !== 'agency_admin' && !['internal', 'sensitive'].includes(field.classification)) return null;
  if (field.status !== 'active' && role !== 'agency_admin') return null;
  if (role !== 'agency_admin' && !field.readRoles?.includes(role)) return null;
  if (role === 'agency_admin') {
    const { readRoles = [], writeRoles = [], ...publicField } = field;
    return { ...publicField, readRoles, writeRoles };
  }
  const { readRoles, writeRoles, ...publicField } = field;
  return publicField;
}

export function normalizeCustomFieldValue(field, value) {
  if (value === null) {
    if (field.required) fail('CUSTOM_FIELD_VALUE_REQUIRED', 'A required custom field cannot be cleared.');
    return null;
  }
  switch (field.fieldType) {
    case 'text': {
      if (typeof value !== 'string') fail('CUSTOM_FIELD_VALUE_INVALID', 'Text fields accept text values only.');
      const normalized = value.trim();
      if (!normalized && field.required) fail('CUSTOM_FIELD_VALUE_REQUIRED', 'A required custom field needs a value.');
      if (normalized.length > 2000) fail('CUSTOM_FIELD_VALUE_TOO_LONG', 'Text values cannot exceed 2000 characters.');
      return normalized || null;
    }
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000_000) fail('CUSTOM_FIELD_VALUE_INVALID', 'Number fields accept finite numbers only.');
      return value;
    case 'date': {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('CUSTOM_FIELD_VALUE_INVALID', 'Date fields use YYYY-MM-DD values.');
      const [year, month, day] = value.split('-').map(Number);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) fail('CUSTOM_FIELD_VALUE_INVALID', 'Enter a valid calendar date.');
      return value;
    }
    case 'boolean':
      if (typeof value !== 'boolean') fail('CUSTOM_FIELD_VALUE_INVALID', 'Boolean fields accept true or false only.');
      return value;
    case 'select':
      if (typeof value !== 'string' || !field.options?.includes(value)) fail('CUSTOM_FIELD_VALUE_INVALID', 'Choose one of the configured options.');
      return value;
    default:
      fail('CUSTOM_FIELD_TYPE_INVALID', 'The custom field type is unavailable.');
  }
}
