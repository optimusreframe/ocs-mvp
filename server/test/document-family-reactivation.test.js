import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{admin}from'./staff-shared-view-api-fixture.js';import{consentFixture}from'./document-family-consent-fixture.js';
import{createDocumentFamilyReservationRepository}from'../documents/document-family-reservations.js';import{createDocumentFamilyObjectJournal}from'../documents/document-family-object-journal.js';import{createDocumentFamilyObjectEffectRunner}from'../documents/document-family-object-effect.js';
import{clockFor,runtime}from'../documents/document-family-effect-preparation-test-fixture.js';import{createSignedTenantStorageBinding}from'./fixtures/signed-tenant-storage-binding.js';
async function setup(t){
 const f=await consentFixture(t,{physicalObject:true}),terms=await f.repo.preview(f.requester,f.selectors),requestId=randomUUID();await f.repo.request(f.requester,{...f.selectors,requestId,termsFingerprint:terms.termsFingerprint});const consent=await f.repo.decide(f.reviewer,{documentId:f.document,requestId,decisionId:randomUUID(),result:'approve'});
 const reservations=createDocumentFamilyReservationRepository({pool:f.workers,agencyId:f.agency,current:()=>true}),reservationId=randomUUID(),consumeEventId=randomUUID();await reservations.reserve({documentId:f.document,consentRequestId:requestId,reservationId,termsFingerprint:terms.termsFingerprint});const l=await reservations.lease({reservationId,eventId:randomUUID(),leaseToken:randomUUID(),leaseSeconds:30});await reservations.consume({reservationId,eventId:consumeEventId,leaseToken:l.lastEvent.leaseToken,leaseFence:l.lastEvent.leaseFence});
 const journal=createDocumentFamilyObjectJournal({pool:f.workers,agencyId:f.agency,current:()=>true}),intentId=randomUUID(),object=f.input.evidence.proposal.objects[0];await journal.prepare({intentId,reservationId,consumeEventId,storageKey:object.storageKey});
 const io={remove:0,receipt:0},receipts=new Map();let deleted=false;
 const adapter=Object.freeze({...f.adapter,async inspect(...args){return deleted?null:f.adapter.inspect(...args);},async getRemovalReceipt(s){io.receipt++;return receipts.get(s.intentId)??null;},async removeIfUnchanged(s){io.remove++;assert.deepEqual(s,{intentId,storageKey:object.storageKey,objectVersion:object.objectVersion,contentSha256:object.contentSha256,byteSize:object.byteSize});deleted=true;const receipt={...s,deleted:true,receiptId:'synthetic-'+randomUUID(),deletedAt:'2026-11-18T00:00:00.123Z'};receipts.set(s.intentId,receipt);return{status:'deleted',receipt};}});
 const clock=clockFor(f.agency),config={pool:f.workers,agencyId:f.agency,storageAdapter:adapter,tenantStorageBinding:createSignedTenantStorageBinding({agencyId:f.agency,resourceId:f.resourceId}),clock,current:()=>true,runtimeCurrent:async()=>true,totalTimeoutMs:5000},runner=createDocumentFamilyObjectEffectRunner(config);t.after(()=>{runner.dispose();clock.dispose();});
 const command={intentId,reservationId,consumeEventId,termsFingerprint:terms.termsFingerprint,startEventId:randomUUID(),ambiguousEventId:randomUUID(),receiptEventId:randomUUID(),runtimeLease:runtime(f.agency)};
 return{...f,terms,consent,reservations,journal,io,receipts,adapter,config,runner,command};
}
test('Native HTTP restore refuses an archived clean family once an object attempt was committed',async t=>{
 const f=await setup(t);await f.journal.start({intentId:f.command.intentId,eventId:f.command.startEventId});
 const out=await f.h.request('PATCH','/v1/claims/'+f.claimId+'/documents/'+f.document,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"2-1"'},payload:{status:'available_internal'}});
 assert.equal(out.r.statusCode,409,out.r.body);
 assert.equal((await admin.query('SELECT status FROM documents WHERE agency_id=$1 AND id=$2',[f.agency,f.document])).rows[0].status,'archived');assert.equal(f.io.remove,0);
});
const restore=f=>f.h.request('PATCH','/v1/claims/'+f.claimId+'/documents/'+f.document,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"2-1"'},payload:{status:'available_internal'}});
const start=f=>f.journal.start({intentId:f.command.intentId,eventId:f.command.startEventId});
const update=(db,f,sql="status='available_internal'")=>db.query('UPDATE documents SET '+sql+' WHERE agency_id=$1 AND id=$2',[f.agency,f.document]);
const guarded=e=>e.code==='55000'&&e.constraint==='document_family_reactivation_fence';
test('Native prepared intent permits restore; changed source then refuses start without a dispatch',async t=>{
 const f=await setup(t);assert.equal((await restore(f)).r.statusCode,200);await assert.rejects(start(f));assert.equal((await f.journal.read({intentId:f.command.intentId})).state,'prepared');assert.equal(f.io.remove,0);
});
test('Native SQL cannot reactivate status or publish an attempted family, even after consent revocation',async t=>{
 const f=await setup(t);await start(f);await assert.rejects(update(admin,f),guarded);await assert.rejects(update(admin,f,"visibility='customer'"),e=>guarded(e)||e.code==='23514');await f.repo.revoke(f.requester,{documentId:f.document,requestId:f.consent.id,revocationId:randomUUID()});await assert.rejects(update(admin,f),guarded);assert.equal((await restore(f)).r.statusCode,409);
});
test('Native ambiguous and receipt-observed attempts retain the barrier and immutable lineage',async t=>{
 const f=await setup(t);await start(f);await f.journal.ambiguous({intentId:f.command.intentId,eventId:f.command.ambiguousEventId});assert.equal((await restore(f)).r.statusCode,409);const i=await f.journal.read({intentId:f.command.intentId});await f.journal.receipt({intentId:i.id,eventId:f.command.receiptEventId,receipt:{intentId:i.id,storageKey:i.storageKey,objectVersion:i.objectVersion,contentSha256:i.contentSha256,byteSize:i.byteSize,deleted:true,receiptId:'synthetic-reactivation',deletedAt:'2026-11-18T00:00:00.123456Z'}});await assert.rejects(update(admin,f),guarded);assert.equal((await f.journal.read({intentId:i.id})).state,'receipt_observed');assert.equal(f.io.remove,0);
});
test('Native archived parent denies current and historical download plus replacement intake after start',async t=>{
 const f=await setup(t);await start(f);const base='/v1/claims/'+f.claimId+'/documents/'+f.document;
 const artifact=(await admin.query('SELECT id FROM document_versions WHERE agency_id=$1 AND document_id=$2 LIMIT 1',[f.agency,f.document])).rows[0].id;
 for(const suffix of['/content','/versions/'+artifact+'/content']){const out=await f.h.request('GET',base+suffix,{who:'admin-a'});assert.equal(out.r.statusCode,404,out.r.body);}
 const content=Buffer.from('%PDF-1.7\nsynthetic replacement');for(const suffix of['/content','/versions']){const out=await f.h.request('POST',base+suffix,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"2-1"','content-type':'application/octet-stream','x-ocs-file-media-type':'application/pdf','x-ocs-file-name':'synthetic.pdf'},payload:content});assert.equal(out.r.statusCode,409,out.r.body);}
 const metadata=await f.h.request('GET',base+'/versions',{who:'admin-a'});assert.equal(metadata.r.statusCode,200,metadata.r.body);assert.equal(f.io.remove,0);
});
async function beginWorker(f){const db=await f.workers.connect();await db.query('BEGIN');await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id','00000000-0000-4000-8000-000000000019',true)",[f.agency]);return db;}
async function waitLock(pid){for(let n=0;n<100;n++){const r=await admin.query("SELECT wait_event_type='Lock' waiting FROM pg_stat_activity WHERE pid=$1",[pid]);if(r.rows[0]?.waiting)return;await new Promise(r=>setTimeout(r,10));}assert.fail('Expected native row lock wait');}
for(const outcome of['COMMIT','ROLLBACK'])test('Native start first, '+outcome+': restore waits then observes the committed facts',async t=>{
 const f=await setup(t),worker=await beginWorker(f),writer=await admin.connect();let pending;
 try{await worker.query('SELECT app_start_document_family_object($1,$2,$3)',[f.agency,f.command.intentId,f.command.startEventId]);const pid=(await writer.query('SELECT pg_backend_pid()pid')).rows[0].pid;pending=update(writer,f).then(()=>({ok:true}),error=>({error}));await waitLock(pid);await worker.query(outcome);const r=await pending;if(outcome==='COMMIT')assert.ok(guarded(r.error));else assert.equal(r.ok,true);assert.equal(f.io.remove,0);}
 finally{await worker.query('ROLLBACK');worker.release();writer.release();}
});
test('Native restore first: start waits and cannot commit against the changed archived source',async t=>{
 const f=await setup(t),writer=await admin.connect(),worker=await beginWorker(f);
 try{await writer.query('BEGIN');await update(writer,f);const pid=(await worker.query('SELECT pg_backend_pid()pid')).rows[0].pid;const pending=worker.query('SELECT app_start_document_family_object($1,$2,$3)',[f.agency,f.command.intentId,f.command.startEventId]).then(()=>({ok:true}),error=>({error}));await waitLock(pid);await writer.query('COMMIT');assert.equal((await pending).error.code,'40001');assert.equal(f.io.remove,0);}
 finally{await worker.query('ROLLBACK');await writer.query('ROLLBACK');worker.release();writer.release();}
});
test('Native guard is private and another document remains independently restorable',async t=>{
 const f=await setup(t);await start(f);for(const role of['ocs_app','ocs_scanner','ocs_document_blob_retention_worker'])assert.equal((await admin.query("SELECT has_function_privilege($1,'guard_document_family_reactivation()','EXECUTE')ok",[role])).rows[0].ok,false);
 const other=randomUUID();await admin.query("INSERT INTO documents(id,agency_id,claim_id,file_name,media_type,classification,scan_status,status,created_by)VALUES($1,$2,$3,'synthetic metadata.pdf','application/pdf','internal','not_uploaded','archived',$4)",[other,f.agency,f.claimId,f.requester.id]);await admin.query("UPDATE documents SET status='metadata_only' WHERE agency_id=$1 AND id=$2",[f.agency,other]);await assert.rejects(update(admin,f),guarded);
});

test('Native stronger isolation cannot hide a later attempt from a stale reactivation snapshot',async t=>{
 const f=await setup(t),db=await admin.connect();try{await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');await db.query('SELECT id FROM documents WHERE agency_id=$1 AND id=$2',[f.agency,f.document]);await start(f);await assert.rejects(update(db,f),guarded);}finally{await db.query('ROLLBACK');db.release();}
});
test('Native client policy restore shares the same journal barrier and safe HTTP error',async t=>{
 const f=await setup(t);await start(f);const client=(await admin.query('SELECT client_id FROM claims WHERE agency_id=$1 AND id=$2',[f.agency,f.claimId])).rows[0].client_id;
 // Synthetic route projection only; historical attempt remains bound to the same family id.
 await admin.query("UPDATE documents SET client_id=$3,document_type='policy_source' WHERE agency_id=$1 AND id=$2",[f.agency,f.document,client]);
 const out=await f.h.request('PATCH','/v1/clients/'+client+'/policy-documents/'+f.document,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"2-1"'},payload:{status:'available_internal'}});assert.equal(out.r.statusCode,409,out.r.body);assert.ok(!out.r.body.includes(f.command.intentId));assert.ok(!out.r.body.includes(f.command.reservationId));
});
