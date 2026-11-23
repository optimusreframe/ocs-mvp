/** Private durable job coordinator. The reservation and immutable journals are the job; no second queue or physical permission. */
import {createHash} from 'node:crypto';
import {withPooledTransaction} from '../db/pooled-transaction.js';
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
import {createDocumentFamilyReservationRepository,verifyDocumentFamilyReservation} from './document-family-reservations.js';
import {createDocumentFamilyObjectJournal} from './document-family-object-journal.js';
import {createDocumentFamilyObjectEffectRunner} from './document-family-object-effect.js';
import {createDocumentFamilyReceiptRepository,createDocumentFamilyReceiptCompletionService,verifyDocumentFamilyReceiptCoverage,verifyDocumentFamilyReceiptCompletion,documentFamilyReconciliationReceiptEventId} from './document-family-receipt-completion.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,sha=/^[a-f0-9]{64}$/;
const worker='00000000-0000-4000-8000-000000000019',errors=new WeakSet();
function failure(code){const e=Object.assign(Error('Document family job is unavailable.'),{code:'DOCUMENT_FAMILY_JOB_'+code});errors.add(e);return e;}
const bad=()=>{throw failure('INVALID');},freeze=v=>snapshot(v).inventory;
const id=v=>{if(typeof v!=='string'||!uuid.test(v))bad();return v;};
const integer=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)bad();return v;};
function exact(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))bad();}
function capture(raw,keys){
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();const own=Reflect.ownKeys(raw),r={};
 if(keys.some(k=>!own.includes(k))||own.some(k=>![...keys,'signal'].includes(k)))bad();
 for(const k of own){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();if(k==='signal'){if(d.value!==undefined&&!(d.value instanceof AbortSignal))bad();r.signal=d.value;}else{try{r[k]=copy(d.value);}catch{bad();}}}
 return r;
}
function runtime(v,agencyId){
 exact(v,['agencyId','deploymentId','workerKind','workerRuntimeId','deploymentGeneration','leaseId','generation','leaseDurationMs']);
 if(v.agencyId!==agencyId||v.workerKind!=='document-blob-retention')bad();for(const k of['agencyId','deploymentId','workerRuntimeId','leaseId'])id(v[k]);
 integer(v.deploymentGeneration,1,Number.MAX_SAFE_INTEGER);integer(v.generation,1,Number.MAX_SAFE_INTEGER);integer(v.leaseDurationMs,300,300000);return freeze(v);
}
function flags(v){if(v.private!==true||['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified'].some(k=>v[k]!==false))bad();}
export function documentFamilyJobCommandId(agencyId,reservationId,consumeEventId,identity,purpose){
 [agencyId,reservationId,consumeEventId].forEach(id);if(!['intent','start','ambiguous','receipt','completion'].includes(purpose))bad();
 if(purpose==='intent'){if(typeof identity!=='string'||!sha.test(identity))bad();}else id(identity);
 const b=createHash('sha256').update(JSON.stringify(['ocs-family-job-command-v1',agencyId,reservationId,consumeEventId,identity,purpose])).digest();
 b[6]=(b[6]&15)|128;b[8]=(b[8]&63)|128;const h=b.subarray(0,16).toString('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
export function verifyDocumentFamilyJob(raw,{agencyId,reservationId}){
 if(raw===null)return null;const v=copy(raw);exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','reservation','coverage','completion']);flags(v);if(v.kind!=='ocs-document-family-job-v1')bad();
 v.reservation=verifyDocumentFamilyReservation(v.reservation,{agencyId,reservationId});const r=v.reservation;if(!r||r.consentCurrent!==null)bad();
 if(r.state!=='consumed'){if(v.coverage!==null||v.completion!==null)bad();}else{
  const expected={agencyId,reservationId,consumeEventId:r.lastEvent.id};v.coverage=verifyDocumentFamilyReceiptCoverage(v.coverage,expected);
  if(v.coverage.documentId!==r.documentId||v.coverage.planId!==r.planId||v.coverage.termsFingerprint!==r.termsFingerprint)bad();
  if(v.completion!==null){v.completion=verifyDocumentFamilyReceiptCompletion(v.completion,expected,v.completion.id);if(v.completion.coverageFingerprint!==v.coverage.coverageFingerprint)bad();}
 }
 return freeze(v);
}
function summary(v){
 if(v===null)return null;const r=v.reservation,c=v.coverage;let state=r.state;
 if(c){state=c.unexpectedIntents||c.counts.identity_mismatch?'review_required':v.completion?'known_receipts_complete':c.complete?'coverage_pending':c.counts.attempt_started||c.counts.ambiguous?'reconciliation_required':'execution_pending';}
 return freeze({kind:'ocs-document-family-job-summary-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,productionEvidence:false,agencyId:r.agencyId,jobId:r.id,documentId:r.documentId,state,reservationState:r.state,scope:'approved_observed_objects',metadataDisposition:'preserve_existing_lineage',totalKnownObjectCount:c?.totalKnownObjectCount??null,counts:c?.counts??null,coverageFingerprint:c?.coverageFingerprint??null,completionId:v.completion?.id??null});
}
function checker(current){return signal=>{let active=false;try{active=current()===true;}catch{}if(!active)throw failure('CONTEXT_CHANGED');if(signal?.aborted)throw failure('ABORTED');};}
export function createDocumentFamilyJobRepository({pool,agencyId,current}={}){
 id(agencyId);if(!pool||typeof pool.connect!=='function'||typeof current!=='function')bad();const check=checker(current);
 async function run(kind,raw){
  let r;try{r=capture(raw,kind==='read'?['reservationId']:['limit','afterId']);if(kind==='read')id(r.reservationId);else{integer(r.limit,1,100);if(r.afterId!==null)id(r.afterId);}}catch{bad();}check(r.signal);
  try{return await withPooledTransaction(pool,async db=>{
   check(r.signal);await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await db.query("SET LOCAL lock_timeout='3000ms'");await db.query("SET LOCAL statement_timeout='10000ms'");await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,worker]);await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');check(r.signal);
   const args=kind==='read'?[agencyId,r.reservationId]:[agencyId,r.limit,r.afterId],fn=kind==='read'?'app_read_document_family_job':'app_list_document_family_jobs';const value=(await db.query('SELECT '+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') value',args)).rows?.[0]?.value;check(r.signal);
   if(kind==='read')return verifyDocumentFamilyJob(value,{agencyId,reservationId:r.reservationId});
   const v=copy(value);exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','items','nextAfterId']);flags(v);if(v.kind!=='ocs-document-family-job-page-v1'||!Array.isArray(v.items)||v.items.length>r.limit)bad();let last=r.afterId;
   for(const x of v.items){exact(x,['reservationId','documentId','reservationState']);id(x.reservationId);id(x.documentId);if(last!==null&&x.reservationId<=last||!['reserved','leased','consumed'].includes(x.reservationState))bad();last=x.reservationId;}
   if(v.nextAfterId!==null&&(v.items.length!==r.limit||v.nextAfterId!==last))bad();return freeze(v);
  }).then(value=>{check(r.signal);return value;});}catch(e){check(r.signal);if(errors.has(e))throw e;throw failure({'42501':'FORBIDDEN','22023':'INVALID','40001':'CONTEXT_CHANGED','23505':'CONFLICT','54000':'TOO_LARGE'}[e?.code]??'UNAVAILABLE');}
 }
 return Object.freeze({read:r=>run('read',r),list:r=>run('list',r)});
}
export function createDocumentFamilyJobService({pool,agencyId,current,runtimeCurrent,storageAdapter,tenantStorageBinding,clock,totalTimeoutMs,pageSize=100,withObjectLease=(lease,work)=>work(lease)}={}){
 id(agencyId);integer(totalTimeoutMs,100,30000);integer(pageSize,1,100);if(typeof current!=='function'||typeof runtimeCurrent!=='function'||typeof withObjectLease!=='function')bad();
 let disposed=false;const pending=new Set(),live=()=>!disposed&&current()===true,check=checker(live),config={pool,agencyId,current:live,runtimeCurrent,storageAdapter,tenantStorageBinding,clock,totalTimeoutMs};
 const jobs=createDocumentFamilyJobRepository(config),reservations=createDocumentFamilyReservationRepository(config),journal=createDocumentFamilyObjectJournal(config),progress=createDocumentFamilyReceiptRepository(config),runner=createDocumentFamilyObjectEffectRunner(config),completion=createDocumentFamilyReceiptCompletionService({...config,objectRunner:runner,pageSize});
 async function step(raw){
  let r;try{r=capture(raw,['reservationId','mode','maxObjects','afterOrdinal','runtimeLease']);id(r.reservationId);if(!['execute','reconcile'].includes(r.mode))bad();integer(r.maxObjects,1,100);integer(r.afterOrdinal,0,10001);r.runtimeLease=runtime(r.runtimeLease,agencyId);}catch{bad();}check(r.signal);
  const controller=new AbortController(),signal=controller.signal;pending.add(controller);let timedOut=false;
  const forward=()=>controller.abort();r.signal?.addEventListener('abort',forward,{once:true});if(r.signal?.aborted)forward();const timer=setTimeout(()=>{timedOut=true;controller.abort();},totalTimeoutMs);
  async function bounded(fn){check(signal);let stop;const interrupted=new Promise((_,reject)=>{stop=()=>reject(failure(timedOut?'TIMEOUT':'ABORTED'));signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();});try{const value=await Promise.race([Promise.resolve().then(()=>{check(signal);return fn();}),interrupted]);check(signal);return value;}finally{signal.removeEventListener('abort',stop);}}
  async function probe(){if(await bounded(()=>runtimeCurrent(r.runtimeLease,{signal}))!==true)throw failure('CONTEXT_CHANGED');check(signal);}
  const result=(status,job,processed=0,nextAfterOrdinal=null)=>freeze({kind:'ocs-document-family-job-step-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,productionEvidence:false,status,processed,nextAfterOrdinal,job:summary(job)});
  try{
   await probe();let job=await bounded(()=>jobs.read({reservationId:r.reservationId,signal}));if(!job)return result('not_found',null);
   if(job.completion)return result('known_receipts_complete',job);const reservation=job.reservation;if(reservation.state!=='consumed')return result('awaiting_consumption',job);
   const consumeEventId=reservation.lastEvent.id,scope={reservationId:r.reservationId,consumeEventId};let afterOrdinal=0,coverage=null,items=[];
   do{const page=await bounded(()=>progress.readPage({...scope,limit:pageSize,afterOrdinal,signal}));if(!page||coverage&&page.coverage.coverageFingerprint!==coverage.coverageFingerprint)throw failure('CONTEXT_CHANGED');coverage=page.coverage;items.push(...page.items);afterOrdinal=page.nextAfterOrdinal;}while(afterOrdinal!==null);
   if(coverage.documentId!==reservation.documentId||coverage.planId!==reservation.planId||coverage.termsFingerprint!==reservation.termsFingerprint)throw failure('CONTEXT_CHANGED');job=freeze({...job,coverage});
   if(coverage.storageResourceId!==storageAdapter.resourceId)throw failure('BINDING_MISMATCH');if(coverage.unexpectedIntents||coverage.counts.identity_mismatch)return result('review_required',job);
   if(r.afterOrdinal>coverage.totalKnownObjectCount)bad();let processed=0,lastOrdinal=r.afterOrdinal;
   for(const item of items){
    if(item.ordinal<=r.afterOrdinal)continue;if(processed>=r.maxObjects)break;lastOrdinal=item.ordinal;const entry=coverage.entries[item.ordinal-1];if(entry.state==='receipt_observed'||r.mode==='reconcile'&&['missing_intent','prepared'].includes(entry.state))continue;
    await probe();let intent=item.intent;
    if(!intent){intent=await bounded(()=>journal.prepare({...scope,intentId:documentFamilyJobCommandId(agencyId,r.reservationId,consumeEventId,item.objectFingerprint,'intent'),storageKey:item.object.storageKey,signal}));if(!intent)throw failure('CONTEXT_CHANGED');}
    if(intent.state==='prepared'){
     if(r.mode!=='execute')continue;
     await probe();await bounded(()=>withObjectLease(r.runtimeLease,lease=>runner.execute({...scope,intentId:intent.id,termsFingerprint:reservation.termsFingerprint,startEventId:documentFamilyJobCommandId(agencyId,r.reservationId,consumeEventId,intent.id,'start'),ambiguousEventId:documentFamilyJobCommandId(agencyId,r.reservationId,consumeEventId,intent.id,'ambiguous'),receiptEventId:documentFamilyJobCommandId(agencyId,r.reservationId,consumeEventId,intent.id,'receipt'),runtimeLease:lease,signal}),{signal}));
    }else{await probe();await bounded(()=>runner.reconcile({intentId:intent.id,receiptEventId:documentFamilyReconciliationReceiptEventId(agencyId,intent.id),runtimeLease:r.runtimeLease,signal}));}
    processed++;check(signal);
   }
   await probe();job=await bounded(()=>jobs.read({reservationId:r.reservationId,signal}));if(!job)throw failure('CONTEXT_CHANGED');
   if(job.coverage.complete&&!job.completion){await probe();await bounded(()=>completion.complete({...scope,completionId:documentFamilyJobCommandId(agencyId,r.reservationId,consumeEventId,consumeEventId,'completion'),runtimeLease:r.runtimeLease,signal}));job=await bounded(()=>jobs.read({reservationId:r.reservationId,signal}));}
   return result(summary(job).state,job,processed,lastOrdinal<coverage.totalKnownObjectCount?lastOrdinal:null);
  }catch(e){if(timedOut)throw failure('TIMEOUT');check(signal);if(errors.has(e))throw e;throw failure('UNAVAILABLE');}
  finally{clearTimeout(timer);r.signal?.removeEventListener('abort',forward);pending.delete(controller);}
 }
 return Object.freeze({enqueue:r=>reservations.reserve(r),lease:r=>reservations.lease(r),consume:r=>reservations.consume(r),cancel:r=>reservations.cancel(r),read:async r=>summary(await jobs.read(r)),list:r=>jobs.list(r),step,dispose(){disposed=true;for(const c of pending)c.abort();runner.dispose();completion.dispose();}});
}
