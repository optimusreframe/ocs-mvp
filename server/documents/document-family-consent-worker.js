/** Private worker observation only. Never a consumable authorization, trusted clock, lease or effect receipt. */
import {withPooledTransaction} from '../db/pooled-transaction.js';
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {verifyDocumentFamilyConsentRecord} from './document-family-consent.js';
const worker='00000000-0000-4000-8000-000000000019',uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const failure=code=>Object.assign(Error('The worker consent observation is unavailable.'),{code:'DOCUMENT_FAMILY_WORKER_CONSENT_'+code});
const bad=()=>{throw failure('INVALID')};
function request(raw){
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();const keys=Reflect.ownKeys(raw);if(keys.some(k=>!['documentId','requestId','signal'].includes(k))||!['documentId','requestId'].every(k=>keys.includes(k)))bad();
 const r={};for(const k of keys){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();if(k==='signal'){if(d.value!==undefined&&!(d.value instanceof AbortSignal))bad();r[k]=d.value;}else{if(typeof d.value!=='string'||!uuid.test(d.value))bad();r[k]=d.value.toLowerCase();}}return Object.freeze(r);
}
export function createDocumentFamilyConsentWorkerReader({pool,agencyId,current=()=>true}={}){
 if(!pool||typeof pool.connect!=='function'||typeof agencyId!=='string'||!uuid.test(agencyId)||typeof current!=='function')throw TypeError('A tenant-bound private worker reader is required.');agencyId=agencyId.toLowerCase();
 function check(signal){let live=false;try{live=current()===true;}catch{}if(!live)throw failure('CONTEXT_CHANGED');if(signal?.aborted)throw failure('ABORTED');}
 return Object.freeze({async read(raw){const r=request(raw),signal=r.signal;check(signal);try{
  const out=await withPooledTransaction(pool,async db=>{
   check(signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");
   await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,worker]);await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');check(signal);
   const raw=(await db.query('SELECT app_lock_document_family_consent_for_worker($1,$2,$3) value',[agencyId,r.documentId,r.requestId])).rows?.[0]?.value;check(signal);
   let value;try{value=verifyDocumentFamilyConsentRecord(copy(raw),{agencyId},{documentId:r.documentId,requestId:r.requestId},'read');}catch{throw failure('INVALID');}check(signal);return value;
  });check(signal);return out;
 }catch(e){check(signal);if(e?.code?.startsWith('DOCUMENT_FAMILY_WORKER_CONSENT_'))throw e;throw failure(e?.code==='42501'?'FORBIDDEN':e?.code==='54000'?'TOO_LARGE':e?.code==='22023'?'INVALID':'UNAVAILABLE');}}});
}
