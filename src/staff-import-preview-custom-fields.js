import { clientAssetId, closedAssetObject as closed } from './staff-client-asset-sdk.js';

const entities = ['client', 'claim'];
const fieldTypes = ['text', 'number', 'date', 'boolean', 'select'];
const keyPattern = /^[a-z][a-z0-9_]{1,47}$/;
const invalid = () => { throw TypeError('Invalid import custom field mapping.'); };
const changed = () => { throw Object.assign(Error('Reviewed custom fields changed.'), { status: 412 }); };
const version = value => Number.isInteger(value) && value > 0 && value <= 2147483647;

export async function readImportFields(client) {
  const pages = await Promise.all(entities.map(entity => client.readCustomFields(entity)));
  const result = [];
  for (const [i, page] of pages.entries()) {
    if (!Array.isArray(page) || page.length > 50) invalid();
    for (const field of page) {
      if (field.status !== 'active' || field.entityType !== entities[i] || typeof field.fieldKey !== 'string' || !keyPattern.test(field.fieldKey)
        || !clientAssetId(field.id) || !version(field.version) || !fieldTypes.includes(field.fieldType)
        || typeof field.label !== 'string' || !field.label.length || field.label.length > 80
        || typeof field.required !== 'boolean') invalid();
      if (field.canEdit !== true) continue;
      const { id, version: revision, entityType, fieldKey, label, fieldType, required } = field;
      result.push(Object.freeze({ id, version: revision, entityType, fieldKey, label, fieldType, required }));
    }
  }
  if (new Set(result.map(f => f.id)).size !== result.length
    || new Set(result.map(f => f.entityType + ':' + f.fieldKey)).size !== result.length) invalid();
  return Object.freeze(result);
}

export function selectedImportFields(definitions, mapping) {
  const fields = definitions.filter(f => Object.hasOwn(mapping[f.entityType] ?? {}, f.fieldKey));
  if (fields.length !== Object.values(mapping).flatMap(Object.keys).length) changed();
  return fields.map(({ id, version }) => ({ id, version })).sort((a, b) => a.id.localeCompare(b.id));
}

export async function verifyImportFields(client, input) {
  const fresh = await readImportFields(client);
  if (input?.mappedFieldVersions
    && JSON.stringify(selectedImportFields(fresh, input.customFieldMapping)) !== JSON.stringify(input.mappedFieldVersions)) changed();
  return fresh;
}

export function importCustomInput(mapping, revisions) {
  if (mapping === undefined && revisions === undefined) return {};
  if (!closed(mapping, [], entities)) invalid();
  const result = {};
  for (const [entity, fields] of Object.entries(mapping)) {
    if (!fields || !closed(fields, [], Object.keys(fields)) || Object.keys(fields).length > 50) invalid();
    for (const [key, header] of Object.entries(fields)) {
      if (!keyPattern.test(key) || typeof header !== 'string' || !header || header.length > 100) invalid();
    }
    result[entity] = Object.freeze({ ...fields });
  }
  const count = Object.values(result).flatMap(Object.values).length;
  if (!count || !Array.isArray(revisions) || count !== revisions.length || count > 50
    || revisions.some(f => !closed(f, ['id', 'version']) || !clientAssetId(f.id) || !version(f.version))) invalid();
  const sorted = revisions.map(f => Object.freeze({ id: f.id.toLowerCase(), version: f.version })).sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(sorted.map(f => f.id)).size !== sorted.length) invalid();
  return { customFieldMapping: Object.freeze(result), mappedFieldVersions: Object.freeze(sorted) };
}

export function projectMappedReview(row, input) {
  if (!input.customFieldMapping) return {};
  const fields = [];
  for (const entity of entities) {
    for (const fieldKey of Object.keys(input.customFieldMapping[entity] ?? {})) {
      const matches = row[entity].customFieldReview.filter(field => field?.fieldKey === fieldKey);
      if (matches.length !== 1) invalid();
      const field = matches[0];
      if (!closed(field, ['fieldKey','label','fieldType','required','canEdit','status','value'])
        || field.canEdit !== true || typeof field.required !== 'boolean') invalid();
      const { label, fieldType, status, value } = field;
      if (status === 'valid') {
        if (!Object.hasOwn(row[entity].customFields, fieldKey) || row[entity].customFields[fieldKey] !== value) invalid();
      } else if (value !== null || Object.hasOwn(row[entity].customFields, fieldKey)) invalid();
      fields.push({ entity, fieldKey, label, fieldType, status, value });
    }
  }
  return snapshotMappedReview(fields, input, row.rowNumber);
}

export function snapshotMappedReview(values, input, rowNumber) {
  if (!input.customFieldMapping && values === undefined) return {};
  const expected = new Set(Object.entries(input.customFieldMapping ?? {}).flatMap(([e, fields]) => Object.keys(fields).map(k => e + ':' + k)));
  if (!Array.isArray(values) || values.length !== expected.size) invalid();
  const result = values.map(f => {
    if (!closed(f, ['entity','fieldKey','label','fieldType','status','value']) || !expected.delete(f.entity + ':' + f.fieldKey)
      || !fieldTypes.includes(f.fieldType) || typeof f.label !== 'string' || !f.label.length || f.label.length > 80
      || !['valid','empty','invalid','missing_required'].includes(f.status)) invalid();
    const column = input.customFieldMapping[f.entity][f.fieldKey];
    const source = input.rows[rowNumber - 1][column]?.trim() ?? '';
    if (f.status === 'valid') {
      if (!source) invalid();
      if (f.fieldType === 'number') {
        if (!Number.isFinite(f.value) || f.value !== Number(source)) invalid();
      } else if (f.fieldType === 'boolean') {
        if (typeof f.value !== 'boolean' || source !== String(f.value)) invalid();
      } else if (f.value !== source) invalid();
    } else if (f.value !== null || (f.status === 'invalid' ? !source : Boolean(source))) invalid();
    return Object.freeze({ ...f });
  });
  return { customFields: Object.freeze(result) };
}
