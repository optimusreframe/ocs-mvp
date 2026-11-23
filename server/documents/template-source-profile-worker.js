import { withPooledTransaction } from '../db/pooled-transaction.js';
import { SCANNER_ACTOR_ID } from './scan-worker.js';
import { assertPrivateStorageAdapter, readPrivateStorageObjectVerified } from './private-storage.js';
import { runPdfTemplateFormOperation } from './pdf-template-form-isolated.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const closed=(v,keys)=>v&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
const invalid=()=>{throw Object.assign(Error('Invalid source profile inventory.'),{code:'SOURCE_PROFILE_INVALID'});};
function snapshot(value,lease){
 if(!closed(value,['profile','source','pages','fields'])||!closed(value.source,['id','version','sha256'])
 ||value.profile!==lease.renderer_profile||value.source.id!==lease.asset_id||value.source.version!==lease.source_version||value.source.sha256!==lease.content_sha256
 ||!Number.isSafeInteger(value.pages)||value.pages<1||value.pages>20||!Array.isArray(value.fields)||value.fields.length<1||value.fields.length>100
 ||Reflect.ownKeys(value.fields).length!==value.fields.length+1)invalid();
 const fields=[],names=new Set();let widgets=0;
 for(let i=0;i<value.fields.length;i++){
  if(!Object.hasOwn(Object.getOwnPropertyDescriptor(value.fields,String(i))??{},'value'))invalid();
  const f=value.fields[i];
  if(!closed(f,['name','type','required','maxLength','widgets'])||typeof f.name!=='string'||f.name!==f.name.trim()||!f.name.length||f.name.length>120||/[\u0000-\u001f\u007f]/.test(f.name)
  ||names.has(f.name.toLocaleLowerCase('en-US'))||f.type!=='text'||typeof f.required!=='boolean'
  ||f.maxLength!==null&&(!Number.isSafeInteger(f.maxLength)||f.maxLength<1||f.maxLength>2147483647)
  ||!Number.isSafeInteger(f.widgets)||f.widgets<1||(widgets+=f.widgets)>100)invalid();
  names.add(f.name.toLocaleLowerCase('en-US'));fields.push({name:f.name,type:'text',required:f.required,maxLength:f.maxLength,widgets:f.widgets});
 }
 const result={profile:value.profile,source:{id:lease.asset_id,version:lease.source_version,sha256:lease.content_sha256},pages:value.pages,fields};
 if(Buffer.byteLength(JSON.stringify(result))>65536)invalid();return result;
}
// Trusted construction candidate only. No request can supply `inspect` or an inventory.
export function createTemplateSourceProfileWorker({pool,privateStorageAdapter,agencyId,assetId=null,inspect=(input,options)=>runPdfTemplateFormOperation('inspect',input,options),inspectTimeoutMs=5500}){
 if(!pool||typeof pool.connect!=='function'||!uuid.test(agencyId??'')||(assetId!==null&&!uuid.test(assetId))||typeof inspect!=='function'||!Number.isSafeInteger(inspectTimeoutMs)||inspectTimeoutMs<100||inspectTimeoutMs>10000)throw TypeError('Source profile worker configuration is invalid.');
 const storage=assertPrivateStorageAdapter(privateStorageAdapter);
 async function tx(operation,signal){return withPooledTransaction(pool,async db=>{
  await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId.toLowerCase(),SCANNER_ACTOR_ID]);
  const result=await operation(db);if(signal?.aborted)throw Object.assign(Error('Source profile interrupted.'),{code:'SOURCE_PROFILE_INTERRUPTED'});return result;
 });}
 function boundedInspect(input,signal){
  const controller=new AbortController();return new Promise((resolve,reject)=>{
   let settled=false;
   const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?reject(error):resolve(value);};
   const abort=()=>{controller.abort();finish(Object.assign(Error('Source profile interrupted.'),{code:'SOURCE_PROFILE_INTERRUPTED'}));};
   const timer=setTimeout(()=>{controller.abort();finish(Object.assign(Error('Source profile deadline.'),{code:'SOURCE_PROFILE_TIMEOUT'}));},inspectTimeoutMs);
   signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted){abort();return;}
   Promise.resolve().then(()=>inspect(input,{signal:controller.signal,timeoutMs:Math.min(5000,inspectTimeoutMs)})).then(value=>finish(null,value),error=>finish(error));
  });
 }
 async function processOne({signal}={}){
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw TypeError('Source profile signal is invalid.');
  if(signal?.aborted)return{status:'interrupted'};
  const lease=await tx(async db=>(await db.query('SELECT * FROM app_lease_template_source_profile($1,$2,$3)',[agencyId,assetId,60])).rows[0],signal).catch(error=>{if(error.code==='SOURCE_PROFILE_INTERRUPTED')return null;throw error;});
  if(signal?.aborted)return{status:'interrupted'};if(!lease)return{status:'idle'};
  let outcome='unavailable',inventory=null,bytes;
  const reference={adapter:storage,storageKey:lease.storage_key,expectedSha256:lease.content_sha256,expectedSize:lease.byte_size};
  try{
   bytes=await readPrivateStorageObjectVerified(reference);
   inventory=snapshot(await boundedInspect({bytes,source:{id:lease.asset_id,version:lease.source_version,sha256:lease.content_sha256}},signal),lease);
   const after=await readPrivateStorageObjectVerified(reference);after.fill(0);outcome='accepted';
  }catch(error){
   inventory=null;
   if(['PDF_TEMPLATE_INVALID','PDF_TEMPLATE_UNSUPPORTED','PDF_TEMPLATE_LIMIT','SOURCE_PROFILE_INVALID'].includes(error?.code))outcome='rejected';
  }finally{bytes?.fill(0);}
  if(signal?.aborted)return{status:'interrupted'};
  try{
   const result=await tx(async db=>(await db.query('SELECT * FROM app_finish_template_source_profile($1,$2,$3,$4,$5,$6,$7)',[agencyId,lease.asset_id,lease.lease_token,lease.source_version,lease.content_sha256,outcome,inventory])).rows[0],signal);
   return{status:result.status,...(result.retry_after_seconds===null?{}:{retryAfterSeconds:result.retry_after_seconds})};
  }catch(error){if(error.code==='SOURCE_PROFILE_INTERRUPTED')return{status:'interrupted'};throw error;}
 }
 return Object.freeze({processOne});
}
