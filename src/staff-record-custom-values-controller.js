import {normalizeCustomFieldValue} from '../packages/ocs-domain/src/custom-fields.js';
import {customValuesScope,customValuesVersion,customValuesKey,snapshotCustomValues} from './staff-record-custom-values.js';
export function createRecordCustomValuesController({client,entityType,entityId,version,current,canWrite,onStateChange=()=>{},onDenied=()=>{},onChanged=()=>{},onReload=()=>{}},{nonce=()=>globalThis.crypto.randomUUID()}={}){
 const scope=customValuesScope(entityType,entityId),expected=customValuesVersion(version);let alive=true,page=null,busy=false,pending=null,message='',raw=new Map();const disposals=new Set();
 const valid=()=>alive&&current(),notify=()=>{if(valid())onStateChange()},clear=()=>{page=null;raw.clear()};
 const failure=error=>{if([401,403,404].includes(error.status)){onDenied(error);return;}if([400,409,412,422].includes(error.status)){pending=null;clear();message=error.status===412?'stale':'readRequired';}else message=pending?'unconfirmed':'readError';};
 const fieldRaw=field=>raw.has(field.fieldKey)?raw.get(field.fieldKey):field.value===null?'':String(field.value);
 const parse=(field,value)=>{if(field.fieldType==='number')return value.trim()===''?null:Number(value);if(field.fieldType==='boolean'){if(value==='')return null;if(value==='true')return true;if(value==='false')return false;throw Error('invalid');}return value===''?null:value;};
 const api={
  current:valid,onDispose(fn){disposals.add(fn);return()=>disposals.delete(fn)},
  get blocked(){return valid()&&Boolean(pending)},
  get state(){return valid()?{entityType:scope.entityType,page,busy,pending:Boolean(pending),message,canWrite:Boolean(canWrite())}:{entityType:scope.entityType,page:null,busy:false,pending:false,message:'',canWrite:false}},
  valueFor:fieldRaw,
  draft(key,value){if(!valid()||busy||pending||!canWrite()||typeof value!=='string'||!page?.items.some(f=>f.fieldKey===key&&f.canEdit))return;raw.set(key,value)},
  async load(){if(!valid()||busy||pending)return false;busy=true;clear();message='loading';notify();try{const result=await client.readCustomFieldValues(scope.entityType,scope.entityId);if(!valid())return false;if(result.version!==expected){message='stale';return false;}page=result;message='';return true;}catch(error){if(valid())failure(error);return false;}finally{busy=false;notify();}},
  async save(){if(!valid()||busy||pending||!page||!canWrite())return false;let values,key;try{const pairs=[];for(const field of page.items){if(!field.canEdit)continue;const value=normalizeCustomFieldValue(field,parse(field,fieldRaw(field)));if(!Object.is(value,field.value))pairs.push([field.fieldKey,value]);}if(!pairs.length){message='unchanged';notify();return false;}values=snapshotCustomValues(Object.fromEntries(pairs));key=customValuesKey(nonce());}catch{message='invalid';notify();return false;}pending=Object.freeze({values,key,version:page.version});return api.retry();},
  async retry(){if(!valid()||busy||!pending||!canWrite())return false;const original=pending;busy=true;message='saving';notify();try{const receipt=await client.updateCustomFieldValues(scope.entityType,scope.entityId,original.version,original.values,original.key);if(!valid()||pending!==original)return false;pending=null;clear();message='saved';notify();onChanged(receipt);return true;}catch(error){if(valid())failure(error);return false;}finally{busy=false;notify();}},
  reloadClient(){if(!valid()||busy)return;pending=null;clear();message='';notify();onReload();},
  dispose(){alive=false;pending=null;clear();for(const fn of disposals)fn();disposals.clear();}
 };
 return Object.freeze(api);
}
