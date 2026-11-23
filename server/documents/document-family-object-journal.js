/** Durable worker reports only. No CAS, retry permission, trusted clock, family terminal or physical deletion proof. */
import { withPooledTransaction } from '../db/pooled-transaction.js';
import { copyDocumentFamilyDispositionInput as copy } from './document-family-disposition-plan.js';
import { createDocumentFamilyInventorySnapshot as snapshot } from './document-family-retention-inventory.js';
const worker='00000000-0000-4000-8000-000000000019',uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,sha=/^[a-f0-9]{64}$/;
const failures=new WeakSet(),failure=code=>{const e=Object.assign(Error('Document family object journal is unavailable.'),{code:'DOCUMENT_FAMILY_OBJECT_JOURNAL_'+code});failures.add(e);return e;},bad=()=>{throw failure('INVALID');};
const freeze=v=>snapshot(v).inventory,equal=(a,b)=>snapshot(a).fingerprint===snapshot(b).fingerprint;
const id=v=>{if(typeof v!=='string'||!uuid.test(v))bad();return v.toLowerCase();};
function exact(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))bad();}
function utc(value,normalize=false){
 if(typeof value!=='string')bad();const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(value);if(!m||m[1].startsWith('0000'))bad();
 const fraction=(m[2]??'').padEnd(6,'0'),canonical=m[1]+'.'+fraction+'Z',millis=Date.parse(canonical);
 if(!Number.isFinite(millis)||new Date(millis).toISOString()!==canonical.slice(0,23)+'Z'||!normalize&&canonical!==value)bad();
 return normalize?canonical:BigInt(millis)*1000n+BigInt(fraction.slice(3));
}
function receipt(value,expected,{normalize=false}={}){
 exact(value,['intentId','storageKey','objectVersion','contentSha256','byteSize','deleted','receiptId','deletedAt']);
 if(id(value.intentId)!==value.intentId||typeof value.storageKey!=='string'||value.storageKey.length<1||value.storageKey.length>1024||typeof value.objectVersion!=='string'||! /^[A-Za-z0-9._~:/+=-]{1,512}$/.test(value.objectVersion)
 ||typeof value.contentSha256!=='string'||!sha.test(value.contentSha256)||!Number.isSafeInteger(value.byteSize)||value.byteSize<1||value.byteSize>52428800||value.deleted!==true||typeof value.receiptId!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(value.receiptId))bad();
 const date=utc(value.deletedAt,normalize);
 if(expected&&['intentId','storageKey','objectVersion','contentSha256','byteSize'].some(k=>value[k]!==expected[k]))bad();
 return normalize?{...value,deletedAt:date}:value;
}
function event(value,intent){
 if(value===null)return null;exact(value,['id','kind','ordinal','receipt','recordedAt']);if(id(value.id)!==value.id)bad();utc(value.recordedAt);
 if(!['attempt_started','ambiguous','receipt_observed'].includes(value.kind)||!Number.isSafeInteger(value.ordinal)||value.kind==='attempt_started'&&value.ordinal!==1||value.kind==='ambiguous'&&value.ordinal!==2||value.kind==='receipt_observed'&&![2,3].includes(value.ordinal))bad();
 if(value.kind==='receipt_observed')receipt(value.receipt,{intentId:intent.id,storageKey:intent.storageKey,objectVersion:intent.objectVersion,contentSha256:intent.contentSha256,byteSize:intent.byteSize});else if(value.receipt!==null)bad();return value;
}
export function verifyDocumentFamilyObjectIntent(raw,{agencyId,intentId,eventId=null}={}){
 if(raw===null)return null;let v;try{v=copy(raw);}catch{bad();}
 exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','storageReceiptTrust','id','agencyId','reservationId','consumeEventId','storageResourceId','storageKey','objectVersion','contentSha256','byteSize','workerActorId','recordedAt','state','lastEvent','commandEvent']);
 if(v.kind!=='ocs-document-family-object-intent-v1'||v.private!==true||['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified'].some(k=>v[k]!==false)||v.storageReceiptTrust!=='worker_reported'||v.agencyId!==agencyId||v.id!==intentId||v.workerActorId!==worker)bad();
 for(const k of['id','agencyId','reservationId','consumeEventId','workerActorId'])if(id(v[k])!==v[k])bad();
 if(typeof v.storageResourceId!=='string'||v.storageResourceId.length<1||v.storageResourceId.length>512)bad();
 // Reuse identity validation without turning a validated DTO into a storage receipt.
 receipt({intentId:v.id,storageKey:v.storageKey,objectVersion:v.objectVersion,contentSha256:v.contentSha256,byteSize:v.byteSize,deleted:true,receiptId:'identity-validation',deletedAt:v.recordedAt});
 const at=utc(v.recordedAt),last=event(v.lastEvent,v),command=event(v.commandEvent,v);
 if(v.state!==(last?.kind??'prepared')||last&&utc(last.recordedAt)<at||eventId===null&&command!==null||command&&command.id!==eventId)bad();
 if(command&&(!last||utc(command.recordedAt)<at||utc(command.recordedAt)>utc(last.recordedAt)||command.ordinal>last.ordinal||(command.ordinal===last.ordinal)!==(command.id===last.id)||command.ordinal===last.ordinal&&!equal(command,last)||command.kind==='receipt_observed'&&command.id!==last.id))bad();
 return freeze(v);
}
function journal(raw,agencyId,reservationId,consumeEventId){
 if(raw===null)return null;const v=copy(raw);exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','agencyId','reservationId','consumeEventId','items']);
 if(v.kind!=='ocs-document-family-object-journal-v1'||v.private!==true||['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified'].some(k=>v[k]!==false)||v.agencyId!==agencyId||v.reservationId!==reservationId||v.consumeEventId!==consumeEventId||!Array.isArray(v.items)||v.items.length>10001)bad();
 const ids=new Set(),keys=new Set();let prior='';for(const row of v.items){const item=verifyDocumentFamilyObjectIntent(row,{agencyId,intentId:row.id});if(item.reservationId!==reservationId||item.consumeEventId!==consumeEventId||ids.has(item.id)||keys.has(item.storageKey)||item.storageKey<prior)bad();ids.add(item.id);keys.add(item.storageKey);prior=item.storageKey;}return freeze(v);
}
function capture(raw,kind){
 const keys=kind==='prepare'?['intentId','reservationId','consumeEventId','storageKey']:kind==='read'?['intentId']:kind==='journal'?['reservationId','consumeEventId']:kind==='receipt'?['intentId','eventId','receipt']:['intentId','eventId'];
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();const own=Reflect.ownKeys(raw),out={};if(keys.some(k=>!own.includes(k))||own.some(k=>![...keys,'signal',...(kind==='read'?['eventId']:[])].includes(k)))bad();
 for(const k of own){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();if(k==='signal'){if(d.value!==undefined&&!(d.value instanceof AbortSignal))bad();out.signal=d.value;}else if(k.endsWith('Id'))out[k]=k==='eventId'&&kind==='read'&&d.value===null?null:id(d.value);else{try{out[k]=copy(d.value);}catch{bad();}}}
 if(kind==='prepare'&&(typeof out.storageKey!=='string'||out.storageKey.length<1||out.storageKey.length>1024))bad();
 if(kind==='read'&&!Object.hasOwn(out,'eventId'))out.eventId=null;
 if(kind==='receipt'){out.receipt=receipt(out.receipt,undefined,{normalize:true});if(out.receipt.intentId!==out.intentId)bad();}
 return out;
}
export function createDocumentFamilyObjectJournal({pool,agencyId,current}={}){
 if(!pool||typeof pool.connect!=='function'||typeof current!=='function')bad();agencyId=id(agencyId);
 const check=signal=>{let active=false;try{active=current()===true;}catch{}if(!active)throw failure('CONTEXT_CHANGED');if(signal?.aborted)throw failure('ABORTED');};
 async function run(kind,raw){let r;try{r=capture(raw,kind);}catch{bad();}check(r.signal);try{
  const value=await withPooledTransaction(pool,async db=>{
   check(r.signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,worker]);await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');check(r.signal);
   const fn=kind==='journal'?'app_read_document_family_object_journal':'app_'+(kind==='read'?'read':kind)+'_document_family_object';
   const args=kind==='prepare'?[agencyId,r.reservationId,r.consumeEventId,r.intentId,r.storageKey]:kind==='journal'?[agencyId,r.reservationId,r.consumeEventId]:kind==='receipt'?[agencyId,r.intentId,r.eventId,JSON.stringify(r.receipt)]:[agencyId,r.intentId,r.eventId];
   const raw=(await db.query('SELECT '+fn+'('+args.map((_,i)=>'$'+(i+1)+(kind==='receipt'&&i===3?'::jsonb':'')).join(',')+') value',args)).rows?.[0]?.value;check(r.signal);
   const value=kind==='journal'?journal(raw,agencyId,r.reservationId,r.consumeEventId):verifyDocumentFamilyObjectIntent(raw,{agencyId,intentId:r.intentId,eventId:['prepare'].includes(kind)?null:r.eventId});
   if(value&&kind==='prepare'&&(value.reservationId!==r.reservationId||value.consumeEventId!==r.consumeEventId||value.storageKey!==r.storageKey))bad();
   if(value&&['start','ambiguous','receipt'].includes(kind)){const e=value.commandEvent;if(!e||e.id!==r.eventId||e.kind!==(kind==='start'?'attempt_started':kind==='receipt'?'receipt_observed':'ambiguous')||kind==='receipt'&&!equal(e.receipt,r.receipt))bad();}
   check(r.signal);return value;
  });check(r.signal);return value;
 }catch(e){check(r.signal);if(failures.has(e))throw e;throw failure({'42501':'FORBIDDEN','22023':'INVALID','22P02':'INVALID','23505':'CONFLICT','40001':'CONTEXT_CHANGED','55000':'BUSY_OR_TERMINAL','54000':'TOO_LARGE'}[e?.code]??'UNAVAILABLE');}}
 return Object.freeze(Object.fromEntries(['prepare','read','journal','start','ambiguous','receipt'].map(k=>[k,raw=>run(k,raw)])));
}

/** Normalizes an observed receipt only; this pure validator confers no deletion authority. */
export function normalizeDocumentFamilyObjectReceipt(raw){let value;try{value=copy(raw);}catch{bad();}return freeze(receipt(value,undefined,{normalize:true}));}
