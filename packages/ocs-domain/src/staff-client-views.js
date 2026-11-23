import {CUSTOM_FIELD_COLUMN_LIMIT,isCustomFieldColumn,validateCustomFieldKeys} from './custom-field-columns.js';
import {fail} from './errors.js';

export const STAFF_CLIENT_VIEW_SORTS=Object.freeze(['name_asc','name_desc','newest']);
export const STAFF_CLIENT_VIEW_COLUMNS=Object.freeze(['displayName','email','phone','status','createdAt']);
export const STAFF_CLIENT_CUSTOM_COLUMN_LIMIT=CUSTOM_FIELD_COLUMN_LIMIT;
export const isStaffClientCustomColumn=isCustomFieldColumn;
const control=/[\u0000-\u001f\u007f]/;
const invalid=()=>fail('VALIDATION_ERROR','Client view configuration is invalid.',422);
function exact(value,keys){
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))||Reflect.ownKeys(value).length!==keys.length||!keys.every(key=>Object.hasOwn(value,key)&&Object.getOwnPropertyDescriptor(value,key)?.value!==undefined))invalid();
}
export function validateStaffClientViewConfiguration(input){
 exact(input,['schemaVersion','q','status','sort','columns']);
 if(![1,2].includes(input.schemaVersion)||typeof input.q!=='string'||input.q.length>100||control.test(input.q)||!['all','active','archived'].includes(input.status)||!STAFF_CLIENT_VIEW_SORTS.includes(input.sort)||!Array.isArray(input.columns)||input.columns.length<1||input.columns.length>(input.schemaVersion===1?5:15)||Reflect.ownKeys(input.columns).length!==input.columns.length+1)invalid();
 const columns=Array.from({length:input.columns.length},(_,index)=>Object.getOwnPropertyDescriptor(input.columns,String(index))?.value);
 if(!columns.every(column=>STAFF_CLIENT_VIEW_COLUMNS.includes(column)||input.schemaVersion===2&&isStaffClientCustomColumn(column))||columns.filter(isStaffClientCustomColumn).length>STAFF_CLIENT_CUSTOM_COLUMN_LIMIT||new Set(columns).size!==columns.length)invalid();
 return Object.freeze({schemaVersion:input.schemaVersion,q:input.q.trim(),status:input.status,sort:input.sort,columns:Object.freeze(columns)});
}
export function validateStaffClientView(input){
 exact(input,['name','configuration']);if(typeof input.name!=='string'||!input.name.trim()||input.name.length>80||control.test(input.name))invalid();
 return Object.freeze({name:input.name.trim(),configuration:validateStaffClientViewConfiguration(input.configuration)});
}
// Tokens select presentation only. The current Client endpoint still decides
// row scope and whether contact fields are returned or redacted.
export function staffClientViewQuery(configuration){const c=validateStaffClientViewConfiguration(configuration);return Object.freeze({q:c.q,status:c.status,sort:c.sort});}

export function validateStaffClientCustomFieldKeys(input){try{return validateCustomFieldKeys(input)}catch{invalid()}}
export function staffClientViewCustomKeys(configuration){const c=validateStaffClientViewConfiguration(configuration);return validateStaffClientCustomFieldKeys(c.columns.filter(isStaffClientCustomColumn).map(k=>k.slice(7)));}
