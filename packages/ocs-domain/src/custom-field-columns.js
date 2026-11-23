import {fail} from './errors.js';
export const CUSTOM_FIELD_COLUMN_LIMIT=10;
const key=/^[a-z][a-z0-9_]{1,47}$/;
export const isCustomFieldColumn=value=>typeof value==='string'&&value.startsWith('custom:')&&key.test(value.slice(7));
export function validateCustomFieldKeys(input){
 const invalid=()=>{throw fail('VALIDATION_ERROR','Custom column selection is invalid.',422)};
 if(!Array.isArray(input)||input.length>CUSTOM_FIELD_COLUMN_LIMIT||Reflect.ownKeys(input).length!==input.length+1)invalid();
 const keys=Array.from({length:input.length},(_,i)=>Object.getOwnPropertyDescriptor(input,String(i))?.value);
 if(!keys.every(k=>typeof k==='string'&&key.test(k))||new Set(keys).size!==keys.length)invalid();return Object.freeze(keys);
}
