import {CUSTOM_FIELD_COLUMN_LIMIT,isCustomFieldColumn,validateCustomFieldKeys} from './custom-field-columns.js';
import { fail } from './errors.js';

// Configuration only: these tokens never authorize rows or fields. Applying a
// view must call the current claims endpoint with the current verified actor.
export const STAFF_CLAIM_VIEW_SORTS = Object.freeze(['updated_desc', 'loss_date_desc', 'loss_date_asc', 'client_asc']);
export const STAFF_CLAIM_VIEW_COLUMNS = Object.freeze(['claimNumber', 'clientName', 'lossType', 'lossDate', 'region', 'stage', 'status']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const control = /[\u0000-\u001f\u007f]/;
const invalid = () => fail('VALIDATION_ERROR', 'Claim view configuration is invalid.', 422);
function exactObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key))
    || !keys.every(key => Object.getOwnPropertyDescriptor(value, key)?.value !== undefined)) invalid();
}

/** Closed, versioned representation; excludes pagination cursors and results. */
export function validateStaffClaimViewConfiguration(input) {
  exactObject(input, ['schemaVersion', 'q', 'status', 'clientId', 'sort', 'columns']);
  if (![1,2].includes(input.schemaVersion) || typeof input.q !== 'string' || input.q.length > 100 || control.test(input.q)
    || !['', 'open', 'closed'].includes(input.status)
    || !(input.clientId === null || typeof input.clientId === 'string' && uuid.test(input.clientId))
    || !STAFF_CLAIM_VIEW_SORTS.includes(input.sort)
    || !Array.isArray(input.columns) || input.columns.length < 1 || input.columns.length > (input.schemaVersion===1?STAFF_CLAIM_VIEW_COLUMNS.length:STAFF_CLAIM_VIEW_COLUMNS.length+CUSTOM_FIELD_COLUMN_LIMIT)
    || Reflect.ownKeys(input.columns).length !== input.columns.length+1
) invalid();
  const columns=Array.from({length:input.columns.length},(_,i)=>Object.getOwnPropertyDescriptor(input.columns,String(i))?.value);
  if(!columns.every(column=>STAFF_CLAIM_VIEW_COLUMNS.includes(column)||input.schemaVersion===2&&isCustomFieldColumn(column))||columns.filter(isCustomFieldColumn).length>CUSTOM_FIELD_COLUMN_LIMIT||new Set(columns).size!==columns.length)invalid();
  return Object.freeze({ schemaVersion: input.schemaVersion, q: input.q.trim(), status: input.status,
    clientId: input.clientId === null ? null : input.clientId.toLowerCase(), sort: input.sort,
    columns: Object.freeze(columns) });
}

export function validateStaffClaimView(input) {
  exactObject(input, ['name', 'configuration']);
  if (typeof input.name !== 'string' || input.name.length > 80 || !input.name.trim() || control.test(input.name)) invalid();
  return Object.freeze({ name: input.name.trim(), configuration: validateStaffClaimViewConfiguration(input.configuration) });
}

/** No cursor, limit, tenant, owner or capability may be restored from a view. */
export function staffClaimViewQuery(configuration) {
  const view = validateStaffClaimViewConfiguration(configuration);
  return Object.freeze({ q: view.q, status: view.status, sort: view.sort,
    ...(view.clientId === null ? {} : { clientId: view.clientId }) });
}

export function staffClaimViewCustomKeys(configuration){const c=validateStaffClaimViewConfiguration(configuration);return validateCustomFieldKeys(c.columns.filter(isCustomFieldColumn).map(k=>k.slice(7)));}
