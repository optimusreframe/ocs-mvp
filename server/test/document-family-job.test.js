import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {createDocumentFamilyJobService,createDocumentFamilyJobRepository,documentFamilyJobCommandId} from '../documents/document-family-job.js';
import {createDocumentFamilyObjectJournal} from '../documents/document-family-object-journal.js';
import {createDocumentFamilyReceiptCompletionService} from '../documents/document-family-receipt-completion.js';
import {createDocumentFamilyObjectEffectRunner} from '../documents/document-family-object-effect.js';
import {familyJobFixture as setup} from './document-family-job-fixture.js';
const native=f=>f.repo.read({reservationId:f.request.reservationId});
const step=(f,overrides={},job=f.job)=>job.step({...f.request,...overrides});
async function manual(f){const c=(await native(f)).coverage,object=f.input.evidence.proposal.objects[0],intentId=randomUUID();await f.journal.prepare({reservationId:f.request.reservationId,consumeEventId:c.consumeEventId,intentId,storageKey:object.storageKey});return intentId;}
function proxy(pool,hook){return{async connect(){const db=await pool.connect();return{async query(sql,args){const v=await db.query(sql,args);await hook(sql,args,v);return v;},release(d){db.release(d);}};}};}
test('Native durable job enqueue, explicit lease/consume, paged two-object CAS and known receipt coverage',async t=>{
 const f=await setup(t,{consumed:false});assert.equal((await f.job.read({reservationId:f.request.reservationId})).state,'reserved');assert.equal((await step(f)).status,'awaiting_consumption');assert.equal(f.io.remove,0);await f.consume();assert.equal((await native(f)).reservation.consentCurrent,null);
 const out=await step(f);assert.equal(out.status,'known_receipts_complete');assert.equal(out.processed,2);assert.equal(f.io.remove,2);assert.equal(out.job.totalKnownObjectCount,2);assert.equal(out.job.reservationState,'consumed');assert.equal(out.job.physicalDeletionVerified,false);assert.ok(!JSON.stringify(out).includes('quarantine'));assert.ok(!JSON.stringify(out).includes('objectVersion'));assert.ok(Object.isFrozen(out.job.counts));assert.equal((await f.job.list({limit:1,afterId:null})).items.length,0);
 const n=f.io.receipt;assert.equal((await step(f)).status,'known_receipts_complete');assert.equal(f.io.receipt,n);assert.equal(f.io.remove,2);
});
test('Native bounded steps survive restart with deterministic identities and no second CAS',async t=>{
 const f=await setup(t),one=await step(f,{maxObjects:1});assert.equal(one.status,'execution_pending');assert.equal(one.nextAfterOrdinal,1);assert.equal(f.io.remove,1);const old=(await native(f)).coverage.entries[0].intentId,restarted=f.make();const out=await step(f,{maxObjects:1,afterOrdinal:one.nextAfterOrdinal},restarted);assert.equal(out.status,'known_receipts_complete');assert.equal(f.io.remove,2);assert.equal((await native(f)).coverage.entries[0].intentId,old);assert.equal((await native(f)).completion.id,out.job.completionId);
});
test('Native existing prepared intent is adopted and a preexisting manual completion is read without provider IO',async t=>{
 const f=await setup(t),intent=await manual(f);const result=await step(f);assert.equal(result.status,'known_receipts_complete');assert.equal((await native(f)).coverage.entries[0].intentId,intent);
 const g=await setup(t),runner=createDocumentFamilyObjectEffectRunner(g.config),complete=createDocumentFamilyReceiptCompletionService({...g.config,objectRunner:runner});t.after(()=>{runner.dispose();complete.dispose();});const c=(await native(g)).coverage;
 for(const item of c.entries){const object=g.input.evidence.proposal.objects[item.ordinal-1],intentId=randomUUID();await g.journal.prepare({reservationId:c.reservationId,consumeEventId:c.consumeEventId,intentId,storageKey:object.storageKey});await runner.execute({reservationId:c.reservationId,consumeEventId:c.consumeEventId,intentId,termsFingerprint:c.termsFingerprint,startEventId:randomUUID(),ambiguousEventId:randomUUID(),receiptEventId:randomUUID(),runtimeLease:g.request.runtimeLease});}
 const completionId=randomUUID();await complete.complete({reservationId:c.reservationId,consumeEventId:c.consumeEventId,completionId,runtimeLease:g.request.runtimeLease});const n=g.io.receipt;assert.equal((await step(g)).job.completionId,completionId);assert.equal(g.io.receipt,n);assert.equal(g.io.remove,2);
});
test('Native committed start with lost ACK is only reconciled after restart; missing receipt cannot remint authority',async t=>{
 const f=await setup(t);let armed=false;const broken=f.make({pool:proxy(f.workers,async sql=>{if(sql.includes('app_claim_document_family_object_attempt'))armed=true;if(sql==='COMMIT'&&armed){armed=false;throw Error('synthetic committed start ACK lost');}})});await step(f,{maxObjects:1},broken);assert.equal(f.io.remove,0);assert.equal((await native(f)).coverage.counts.attempt_started,1);
 await step(f,{maxObjects:1},f.make());assert.equal(f.io.remove,0);const raw=await native(f),i=(await f.journal.journal({reservationId:raw.coverage.reservationId,consumeEventId:raw.coverage.consumeEventId})).items[0];
 f.receipts.set(i.id,{intentId:i.id,storageKey:i.storageKey,objectVersion:i.objectVersion,contentSha256:i.contentSha256,byteSize:i.byteSize,deleted:true,receiptId:'synthetic-late',deletedAt:'2026-11-18T00:00:00.123456Z'});await f.consentRepo.revoke(f.requester,{documentId:f.document,requestId:f.consentRequestId,revocationId:randomUUID()});
 const out=await step(f,{mode:'reconcile'},f.make());assert.equal(out.job.counts.receipt_observed,1);assert.equal(f.io.remove,0);
});
test('Native prepare COMMIT ACK loss recovers existing intent, without another prepare or new identity',async t=>{
 const f=await setup(t);let armed=false;const broken=f.make({pool:proxy(f.workers,async sql=>{if(sql.includes('app_prepare_document_family_object'))armed=true;if(sql==='COMMIT'&&armed){armed=false;throw Error('synthetic prepare ACK lost');}})});await assert.rejects(step(f,{},broken),e=>e.code==='DOCUMENT_FAMILY_JOB_UNAVAILABLE');const before=(await native(f)).coverage.entries[0].intentId;assert.ok(before);assert.equal(f.io.remove,0);assert.equal((await step(f,{},f.make())).status,'known_receipts_complete');assert.equal((await native(f)).coverage.entries[0].intentId,before);assert.equal(f.io.remove,2);
});
test('Native two coordinator instances preserve one CAS per object and one completion',async t=>{
 const f=await setup(t),out=await Promise.allSettled([step(f),step(f,{},f.make())]);assert.ok(out.some(x=>x.status==='fulfilled'));await step(f,{},f.make());assert.equal(f.io.remove,2);assert.equal((await native(f)).completion.coverage.totalKnownObjectCount,2);const n=(await admin.query('SELECT count(*)::int n FROM document_family_receipt_completions WHERE agency_id=$1',[f.agency])).rows[0].n;assert.equal(n,1);
});
test('Native reconcile never prepares or dispatches and unknown outcomes retain consumed and permit cursor progress',async t=>{
 const f=await setup(t);assert.equal((await step(f,{mode:'reconcile'})).processed,0);assert.equal((await native(f)).coverage.counts.missing_intent,2);f.uncertain();const first=await step(f,{maxObjects:1});assert.equal(first.status,'reconciliation_required');assert.equal(first.nextAfterOrdinal,1);await step(f,{maxObjects:1,afterOrdinal:1});assert.equal(f.io.remove,2);await step(f,{mode:'reconcile'});await step(f);assert.equal(f.io.remove,2);assert.equal((await native(f)).reservation.state,'consumed');assert.equal((await native(f)).completion,null);
});
test('Native empty approved object set yields vacuous known coverage without storage activity',async t=>{
 const f=await setup(t,{objects:false});assert.equal((await step(f)).status,'known_receipts_complete');assert.equal(f.io.remove+f.io.receipt+f.io.inspect,0);
});
test('Native job discovery pages pending reservations with bounded tenant cursor and worker-only ACL',async t=>{
 const f=await setup(t,{consumed:false}),page=await f.job.list({limit:1,afterId:null});assert.equal(page.items.length,1);assert.equal(page.items[0].reservationId,f.request.reservationId);assert.equal(page.nextAfterId,null);assert.equal((await f.job.list({limit:1,afterId:f.request.reservationId})).items.length,0);assert.equal(await f.job.read({reservationId:randomUUID()}),null);
 const g=await setup(t);assert.equal(await f.job.read({reservationId:g.request.reservationId}),null);for(const sig of['app_read_document_family_job(uuid,uuid)','app_list_document_family_jobs(uuid,integer,uuid)'])for(const role of['ocs_app','ocs_scanner','ocs_backup_retention_guard'])assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE')ok",[role,sig])).rows[0].ok,false);
});
test('Native capture, abort, current/runtime retirement reject before any effect and keep errors minimized',async t=>{
 const f=await setup(t);let getters=0;const raw=Object.defineProperty({...f.request},'reservationId',{enumerable:true,get(){getters++;return f.request.reservationId;}});await assert.rejects(f.job.step(raw),e=>e.code==='DOCUMENT_FAMILY_JOB_INVALID');await assert.rejects(step(f,{runtimeLease:{...f.request.runtimeLease,agencyId:randomUUID()}}),e=>e.code==='DOCUMENT_FAMILY_JOB_INVALID');const c=new AbortController();c.abort();await assert.rejects(step(f,{signal:c.signal}));f.retireRuntime();await assert.rejects(step(f),e=>e.code==='DOCUMENT_FAMILY_JOB_CONTEXT_CHANGED');f.retire();await assert.rejects(f.job.read({reservationId:f.request.reservationId}));assert.equal(getters,0);assert.equal(f.io.remove,0);
});

test('Native completion COMMIT ACK loss is recovered by job read without rechecking provider or recording twice',async t=>{
 const f=await setup(t);let armed=false;const broken=f.make({pool:proxy(f.workers,async sql=>{if(sql.includes('app_record_document_family_receipt_completion'))armed=true;if(sql==='COMMIT'&&armed){armed=false;throw Error('synthetic completion ACK lost');}})});await assert.rejects(step(f,{},broken),e=>e.code==='DOCUMENT_FAMILY_JOB_UNAVAILABLE');assert.equal((await native(f)).completion.coverage.complete,true);const n=f.io.receipt;assert.equal((await step(f,{},f.make())).status,'known_receipts_complete');assert.equal(f.io.receipt,n);assert.equal(f.io.remove,2);
});
test('Native discovery overfetch exposes a stable next cursor and excludes cancelled/completed observations',async t=>{
 const f=await setup(t,{consumed:false});
 // Structurally valid synthetic historical observations exercise paging only; reserve RPC
 // would not authorize simultaneous active reservations for this document.
 const ids=[randomUUID(),randomUUID()];for(const id of ids)await admin.query('INSERT INTO document_family_effect_reservations SELECT agency_id,$2,document_id,consent_request_id,consent_decision_id,plan_id,terms_fingerprint,worker_actor_id,recorded_at FROM document_family_effect_reservations WHERE agency_id=$1 AND id=$3',[f.agency,id,f.request.reservationId]);
 const all=[];let afterId=null;do{const page=await f.job.list({limit:1,afterId});all.push(...page.items.map(x=>x.reservationId));afterId=page.nextAfterId;}while(afterId!==null);assert.deepEqual(all,[...ids,f.request.reservationId].sort());for(const reservationId of ids)assert.equal((await step(f,{reservationId})).status,'awaiting_consumption');assert.equal(f.io.remove,0);
});
test('Native outer budget stops a runtime probe ignoring abort; a late answer cannot start database work',async t=>{
 const f=await setup(t);let release,queries=0;const job=f.make({totalTimeoutMs:100,runtimeCurrent:()=>new Promise(r=>{release=r;}),pool:proxy(f.workers,async()=>{queries++;})});await assert.rejects(step(f,{},job),e=>e.code==='DOCUMENT_FAMILY_JOB_TIMEOUT');release(true);await new Promise(r=>setImmediate(r));assert.equal(queries,0);assert.equal(f.io.remove,0);
});

test('Native explicit cancellation only retires an unconsumed job and removes it from discovery',async t=>{
 const f=await setup(t,{consumed:false});await f.job.cancel({reservationId:f.request.reservationId,eventId:randomUUID()});assert.equal((await f.job.read({reservationId:f.request.reservationId})).state,'cancelled');assert.equal((await f.job.list({limit:1,afterId:null})).items.length,0);const g=await setup(t);await assert.rejects(g.job.cancel({reservationId:g.request.reservationId,eventId:randomUUID()}),e=>e.code==='DOCUMENT_FAMILY_RESERVATION_BUSY_OR_TERMINAL');assert.equal((await native(g)).reservation.state,'consumed');assert.equal(g.io.remove,0);
});
