/** Private conditional-deletion runner. No production composition or family/metadata terminal is registered here. */
import {withPooledTransaction} from '../db/pooled-transaction.js';
import {createDocumentFamilyEffectFence} from './document-family-effect-fence.js';
import {createDocumentFamilyObjectJournal,verifyDocumentFamilyObjectIntent,normalizeDocumentFamilyObjectReceipt} from './document-family-object-journal.js';
import {assertDocumentBlobRemovalWorkerStorageAdapter,removeDocumentBlobIfUnchanged,readDocumentBlobRemovalReceipt} from './document-blob-storage-lifecycle.js';
import {assertDocumentFamilyRetentionClock} from './document-family-retention-clock.js';
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
const runnerInstances=new WeakMap();
export function assertDocumentFamilyObjectEffectRunner(runner,{agencyId,resourceId}={}){const v=runnerInstances.get(runner);if(!v||v.agencyId!==agencyId||v.resourceId!==resourceId)throw TypeError('A matching private family object runner is required.');return runner;}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,worker='00000000-0000-4000-8000-000000000019';
const errors=new WeakSet(),fail=code=>{const e=Object.assign(Error('Document family object effect is unavailable.'),{code:'DOCUMENT_FAMILY_OBJECT_EFFECT_'+code});errors.add(e);return e;},bad=()=>{throw fail('INVALID');},freeze=v=>snapshot(v).inventory;
function capture(raw,kind,agencyId){
 const keys=kind==='execute'?['intentId','startEventId','ambiguousEventId','receiptEventId','reservationId','consumeEventId','termsFingerprint','runtimeLease']:['intentId','receiptEventId','runtimeLease'];
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();const own=Reflect.ownKeys(raw),r={};if(keys.some(k=>!own.includes(k))||own.some(k=>![...keys,'signal'].includes(k)))bad();
 for(const k of own){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();if(k==='signal'){if(d.value!==undefined&&!(d.value instanceof AbortSignal))bad();r.signal=d.value;}else r[k]=copy(d.value);}
 for(const k of keys.filter(k=>k.endsWith('Id')))if(typeof r[k]!=='string'||!uuid.test(r[k]))bad();
 if(kind==='execute'&&(typeof r.termsFingerprint!=='string'||! /^[a-f0-9]{64}$/.test(r.termsFingerprint)||new Set([r.startEventId,r.ambiguousEventId,r.receiptEventId]).size!==3))bad();
 const l=r.runtimeLease;if(!l||Object.keys(l).sort().join(',')!=='agencyId,deploymentGeneration,deploymentId,generation,leaseDurationMs,leaseId,workerKind,workerRuntimeId'||l.agencyId!==agencyId||l.workerKind!=='document-blob-retention')bad();
 for(const k of['agencyId','deploymentId','workerRuntimeId','leaseId'])if(typeof l[k]!=='string'||!uuid.test(l[k]))bad();
 for(const k of['deploymentGeneration','generation'])if(!Number.isSafeInteger(l[k])||l[k]<1)bad();if(!Number.isSafeInteger(l.leaseDurationMs)||l.leaseDurationMs<300||l.leaseDurationMs>300000)bad();
 r.runtimeLease=freeze(l);return r;
}
export function createDocumentFamilyObjectEffectRunner({pool,agencyId,storageAdapter,tenantStorageBinding,clock,current,runtimeCurrent,totalTimeoutMs}={}){
 if(!pool||typeof pool.connect!=='function'||typeof agencyId!=='string'||!uuid.test(agencyId)||typeof current!=='function'||typeof runtimeCurrent!=='function'||!Number.isSafeInteger(totalTimeoutMs)||totalTimeoutMs<100||totalTimeoutMs>30000)bad();
 assertDocumentBlobRemovalWorkerStorageAdapter(storageAdapter,{tenantStorageBinding,agencyId});assertDocumentFamilyRetentionClock(clock);
 const journal=createDocumentFamilyObjectJournal({pool,agencyId,current}),pending=new Set();let disposed=false;
 const check=signal=>{let live=false;try{live=current()===true;}catch{}if(disposed||!live)throw fail('CONTEXT_CHANGED');if(signal?.aborted)throw fail('ABORTED');};
 const outcome=(r,status,reason,extra={})=>freeze({kind:'ocs-document-family-object-effect-observation-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,productionEvidence:false,intentId:r.intentId,status,reason,...extra});
 const resource=i=>{if(i.storageResourceId!==storageAdapter.resourceId)throw fail('BINDING_MISMATCH');};
 async function run(kind,raw){
  let r;try{r=capture(raw,kind,agencyId);}catch{bad();}check(r.signal);
  const controller=new AbortController();pending.add(controller);let timedOut=false,claimAttempted=false,claimed=false,dispatched=false,workEntered=false;
  const forward=()=>controller.abort();r.signal?.addEventListener('abort',forward,{once:true});if(r.signal?.aborted)forward();
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},totalTimeoutMs);let fence;
  async function bounded(fn,signal=controller.signal){
   check(signal);let stop;const interrupted=new Promise((_,reject)=>{stop=()=>reject(fail(timedOut?'TIMEOUT':'ABORTED'));signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();});
   try{const out=await Promise.race([Promise.resolve().then(()=>{check(signal);return fn();}),interrupted]);check(signal);return out;}finally{signal.removeEventListener('abort',stop);}
  }
  const probe=async signal=>{if(await bounded(()=>runtimeCurrent(r.runtimeLease,{signal}),signal)!==true)throw fail('CONTEXT_CHANGED');check(signal);};
  try{
   await probe(controller.signal);
   const initial=await journal.read({intentId:r.intentId,signal:controller.signal});check(controller.signal);if(!initial)return outcome(r,'not_found','intent_missing');resource(initial);
   const expected=freeze({intentId:initial.id,storageKey:initial.storageKey,objectVersion:initial.objectVersion,contentSha256:initial.contentSha256,byteSize:initial.byteSize});
   if(kind==='reconcile'){
    if(initial.state==='prepared')return outcome(r,'not_started','attempt_not_recorded');
    const adapter=Object.freeze({...storageAdapter,async getRemovalReceipt(selector,{signal}={}){await probe(signal);const value=await storageAdapter.getRemovalReceipt(selector,{signal});check(signal);await probe(signal);return value===null?null:copy(value);}});
    const receipt=await bounded(()=>readDocumentBlobRemovalReceipt(adapter,expected,{signal:controller.signal}));await probe(controller.signal);
    if(!receipt)return outcome(r,'reconcile_required','receipt_unavailable');
    const normalized=normalizeDocumentFamilyObjectReceipt(receipt);
    if(initial.state==='receipt_observed'){
     if(snapshot(initial.lastEvent.receipt).fingerprint!==snapshot(normalized).fingerprint)throw fail('RECEIPT_CONFLICT');
     return outcome(r,'receipt_reported','provider_receipt_observed',{receiptId:normalized.receiptId});
    }
    const saved=await journal.receipt({intentId:r.intentId,eventId:r.receiptEventId,receipt:normalized,signal:controller.signal});check(controller.signal);
    return outcome(r,'receipt_reported','provider_receipt_reconciled',{receiptId:saved.commandEvent.receipt.receiptId});
   }
   if(initial.reservationId!==r.reservationId||initial.consumeEventId!==r.consumeEventId)throw fail('INVALID');
   // A portable start record or replay cannot produce a local execution capability.
   claimAttempted=true;
   const claim=await withPooledTransaction(pool,async db=>{
    check(controller.signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,worker]);await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');check(controller.signal);
    const raw=(await db.query('SELECT app_claim_document_family_object_attempt($1,$2,$3,$4,$5,$6) value',[agencyId,r.intentId,r.startEventId,r.reservationId,r.consumeEventId,r.termsFingerprint])).rows?.[0]?.value;check(controller.signal);if(raw===null)return null;
    const v=copy(raw);if(Object.keys(v).sort().join(',')!=='created,kind,record'||v.kind!=='ocs-document-family-object-claim-v1'||typeof v.created!=='boolean')bad();
    const i=verifyDocumentFamilyObjectIntent(v.record,{agencyId,intentId:r.intentId,eventId:r.startEventId});
    if(!i||i.commandEvent?.kind!=='attempt_started'||['reservationId','consumeEventId','storageResourceId','storageKey','objectVersion','contentSha256','byteSize'].some(k=>i[k]!==initial[k])||v.created&&(i.state!=='attempt_started'||i.lastEvent.id!==r.startEventId))bad();
    return{created:v.created,record:i};
   });
   check(controller.signal);if(!claim)return outcome(r,'not_found','intent_missing');if(!claim.created)return outcome(r,'reconcile_required','attempt_already_recorded');claimed=true;
   const capability={used:false};let casSpent=false,guardTime=null;
   const adapter=Object.freeze({...storageAdapter,
    async inspect(selector,{signal}={}){await probe(signal);const value=await storageAdapter.inspect(selector,{signal});check(signal);await probe(signal);return copy(value);},
    async getRemovalReceipt(selector,{signal}={}){await probe(signal);const value=await storageAdapter.getRemovalReceipt(selector,{signal});check(signal);await probe(signal);return value===null?null:copy(value);},
    async removeIfUnchanged(selector,{signal}={}){
     if(!capability.used||casSpent||!guardTime)throw fail('CAPABILITY_SPENT');await probe(signal);await guardTime();check(signal);
     // No await between the final local check and the one provider dispatch.
     casSpent=true;dispatched=true;const value=await storageAdapter.removeIfUnchanged(selector,{signal});return copy(value);
    },
   });
   fence=createDocumentFamilyEffectFence({pool,agencyId,storageAdapter:adapter,tenantStorageBinding,clock,current:()=>!disposed&&current()===true,totalTimeoutMs});
   const result=await fence.run({reservationId:r.reservationId,consumeEventId:r.consumeEventId,termsFingerprint:r.termsFingerprint,runtimeLease:r.runtimeLease,signal:controller.signal},
    {objectAttempt:{intentId:r.intentId,startEventId:r.startEventId,ambiguousEventId:r.ambiguousEventId,receiptEventId:r.receiptEventId},work:async({db,intent,observeTime,external,signal})=>{
     if(capability.used)throw fail('CAPABILITY_SPENT');capability.used=true;workEntered=true;guardTime=observeTime;
     let observed=null;
     try{const removed=await external(()=>removeDocumentBlobIfUnchanged(adapter,expected,{signal}));if(removed.status==='deleted')observed=normalizeDocumentFamilyObjectReceipt(removed.receipt);}catch{/* Dispatched IO may have committed; preserve an ambiguous fact, never retry removal. */}
     const eventId=observed?r.receiptEventId:r.ambiguousEventId;
     const sql=observed?'SELECT app_receipt_document_family_object($1,$2,$3,$4::jsonb) value':'SELECT app_ambiguous_document_family_object($1,$2,$3) value';
     const args=observed?[agencyId,intent.id,eventId,JSON.stringify(observed)]:[agencyId,intent.id,eventId];
     // Factual outcomes are recorded even after local abort; no new physical effect is dispatched here.
     const raw=(await db.query(sql,args)).rows?.[0]?.value,row=verifyDocumentFamilyObjectIntent(raw,{agencyId,intentId:intent.id,eventId});
     if(!row||row.commandEvent?.kind!==(observed?'receipt_observed':'ambiguous'))bad();
     return outcome(r,observed?'receipt_reported':'reconcile_required',observed?'conditional_receipt_observed':'storage_outcome_ambiguous',observed?{receiptId:observed.receiptId}:{});
    }});
   check(controller.signal);return result;
  }catch(e){
   if(kind==='execute'&&claimAttempted)return outcome(r,'reconcile_required',claimed?(workEntered?'effect_outcome_unknown':'pre_effect_refused'):'claim_outcome_unknown',{conditionalDeleteDispatched:dispatched});
   if(errors.has(e))throw e;throw fail('UNAVAILABLE');
  }finally{clearTimeout(timer);r.signal?.removeEventListener('abort',forward);pending.delete(controller);fence?.dispose();}
 }
 const runner=Object.freeze({execute:raw=>run('execute',raw),reconcile:raw=>run('reconcile',raw),dispose(){disposed=true;for(const c of pending)c.abort();}});runnerInstances.set(runner,{agencyId,resourceId:storageAdapter.resourceId});return runner;
}
