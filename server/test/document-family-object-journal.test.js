import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{admin}from'./staff-shared-view-api-fixture.js';import{consentFixture}from'./document-family-consent-fixture.js';
import{createDocumentFamilyReservationRepository}from'../documents/document-family-reservations.js';import{createDocumentFamilyObjectJournal}from'../documents/document-family-object-journal.js';
async function setup(t,{stage='consumed'}={}){
 const f=await consentFixture(t,{physicalObject:true}),terms=await f.repo.preview(f.requester,f.selectors),requestId=randomUUID();await f.repo.request(f.requester,{...f.selectors,requestId,termsFingerprint:terms.termsFingerprint});const consent=await f.repo.decide(f.reviewer,{documentId:f.document,requestId,decisionId:randomUUID(),result:'approve'});
 const reservations=createDocumentFamilyReservationRepository({pool:f.workers,agencyId:f.agency,current:()=>true}),reservationId=randomUUID(),consumeEventId=randomUUID();await reservations.reserve({documentId:f.document,consentRequestId:requestId,reservationId,termsFingerprint:terms.termsFingerprint});
 if(stage!=='reserved'){const l=await reservations.lease({reservationId,eventId:randomUUID(),leaseToken:randomUUID(),leaseSeconds:30});if(stage==='consumed')await reservations.consume({reservationId,eventId:consumeEventId,leaseToken:l.lastEvent.leaseToken,leaseFence:l.lastEvent.leaseFence});if(stage==='cancelled')await reservations.cancel({reservationId,eventId:randomUUID()});}
 const journal=createDocumentFamilyObjectJournal({pool:f.workers,agencyId:f.agency,current:()=>true}),storageKey=f.input.evidence.proposal.objects[0].storageKey;
 const command={intentId:randomUUID(),reservationId,consumeEventId,storageKey};return{...f,terms,consent,reservations,journal,command};
}
const code=c=>e=>e.code==='DOCUMENT_FAMILY_OBJECT_JOURNAL_'+c;
const receipt=(i,changes={})=>({intentId:i.id,storageKey:i.storageKey,objectVersion:i.objectVersion,contentSha256:i.contentSha256,byteSize:i.byteSize,deleted:true,receiptId:'synthetic-'+randomUUID(),deletedAt:'2026-11-18T00:00:00.123456Z',...changes});
const start=(f,i,eventId=randomUUID())=>f.journal.start({intentId:i.id,eventId});const ambiguous=(f,i,eventId=randomUUID())=>f.journal.ambiguous({intentId:i.id,eventId});
async function counts(f){return(await admin.query("SELECT(SELECT count(*)::int FROM document_family_object_removal_intents WHERE agency_id=$1)intents,(SELECT count(*)::int FROM document_family_object_removal_events WHERE agency_id=$1)events,(SELECT count(*)::int FROM audit_events WHERE agency_id=$1 AND event_type LIKE 'document.family_object_removal.%')audits",[f.agency])).rows[0];}
test('Native durable object identity comes from approved proposal, then start/ambiguous/receipt remain worker reports without effect authority',async t=>{
 const f=await setup(t),i=await f.journal.prepare(f.command);assert.equal(i.objectVersion,'synthetic-v1');assert.equal(i.storageResourceId,f.resourceId);assert.equal(i.state,'prepared');assert.equal(i.consumeEventId,f.command.consumeEventId);
 await start(f,i);await ambiguous(f,i);const out=await f.journal.receipt({intentId:i.id,eventId:randomUUID(),receipt:receipt(i)});assert.equal(out.state,'receipt_observed');assert.equal(out.lastEvent.ordinal,3);
 for(const x of[i,out])for(const k of['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified'])assert.equal(x[k],false,k);
 assert.deepEqual(await counts(f),{intents:1,events:3,audits:4});assert.equal((await f.repo.read(f.requester,{documentId:f.document,requestId:f.consent.id})).authorizationCurrent,true);assert.equal(f.io.remove+f.io.receipt,0);
 const j=await f.journal.journal({reservationId:f.command.reservationId,consumeEventId:f.command.consumeEventId});assert.equal(j.items.length,1);assert.equal(j.items[0].state,'receipt_observed');assert.equal((await f.reservations.read({reservationId:f.command.reservationId})).state,'consumed');
});
test('Native exact prepare converges once; rival intent identity for the same object and changed bodies fail loudly',async t=>{
 const f=await setup(t),rows=await Promise.all([f.journal.prepare(f.command),f.journal.prepare(f.command)]);assert.deepEqual(rows[0],rows[1]);assert.deepEqual(await counts(f),{intents:1,events:0,audits:1});
 await assert.rejects(f.journal.prepare({...f.command,intentId:randomUUID()}),code('CONFLICT'));await assert.rejects(f.journal.prepare({...f.command,consumeEventId:randomUUID()}),code('CONFLICT'));await assert.rejects(f.journal.prepare({...f.command,storageKey:f.command.storageKey+'x'}),code('CONFLICT'));
});
test('Native only exact consumed/current sources and an approved known object can prepare or start',async t=>{
 for(const stage of['reserved','leased','cancelled']){const f=await setup(t,{stage});await assert.rejects(f.journal.prepare(f.command),code('CONTEXT_CHANGED'));assert.deepEqual(await counts(f),{intents:0,events:0,audits:0});}
 const f=await setup(t);await assert.rejects(f.journal.prepare({...f.command,consumeEventId:randomUUID()}),code('CONTEXT_CHANGED'));await assert.rejects(f.journal.prepare({...f.command,storageKey:f.command.storageKey+'x'}),code('CONTEXT_CHANGED'));
 const i=await f.journal.prepare(f.command);await f.repo.revoke(f.requester,{documentId:f.document,requestId:f.consent.id,revocationId:randomUUID()});await assert.rejects(start(f,i),code('CONTEXT_CHANGED'));assert.deepEqual(await f.journal.prepare(f.command),i);
});
test('Native start is single-use under concurrent commands; ambiguous never grants a retry and receipt cannot precede an attempt',async t=>{
 const f=await setup(t),i=await f.journal.prepare(f.command);await assert.rejects(f.journal.receipt({intentId:i.id,eventId:randomUUID(),receipt:receipt(i)}),code('BUSY_OR_TERMINAL'));await assert.rejects(ambiguous(f,i),code('BUSY_OR_TERMINAL'));
 const results=await Promise.allSettled([start(f,i),start(f,i)]);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.ok(code('BUSY_OR_TERMINAL')(results.find(x=>x.status==='rejected').reason));
 await ambiguous(f,i);await assert.rejects(start(f,i),code('BUSY_OR_TERMINAL'));await assert.rejects(ambiguous(f,i),code('BUSY_OR_TERMINAL'));assert.deepEqual(await counts(f),{intents:1,events:2,audits:3});
});
test('Native historical replay preserves original command separately from receipt state, with no duplicate facts',async t=>{
 const f=await setup(t),i=await f.journal.prepare(f.command),eventId=randomUUID(),started=await start(f,i,eventId),unknown=randomUUID();await ambiguous(f,i,unknown);const receiptEvent=randomUUID(),reported=receipt(i),done=await f.journal.receipt({intentId:i.id,eventId:receiptEvent,receipt:reported});
 const replay=await start(f,i,eventId);assert.equal(replay.state,'receipt_observed');assert.deepEqual(replay.commandEvent,started.commandEvent);assert.deepEqual(replay.lastEvent,done.lastEvent);assert.deepEqual(await f.journal.receipt({intentId:i.id,eventId:receiptEvent,receipt:reported}),done);
 await assert.rejects(f.journal.receipt({intentId:i.id,eventId:receiptEvent,receipt:{...reported,receiptId:'different-valid-body'}}),code('CONFLICT'));await assert.rejects(ambiguous(f,i,eventId),code('CONFLICT'));assert.deepEqual(await counts(f),{intents:1,events:3,audits:4});
});
test('Native late ambiguous/receipt reports survive consent revocation and preserve metadata/exclusion, not permission to repeat',async t=>{
 const f=await setup(t),i=await f.journal.prepare(f.command);await start(f,i);await f.repo.revoke(f.requester,{documentId:f.document,requestId:f.consent.id,revocationId:randomUUID()});await ambiguous(f,i);const out=await f.journal.receipt({intentId:i.id,eventId:randomUUID(),receipt:receipt(i)});assert.equal(out.state,'receipt_observed');assert.equal(out.physicalDeletionVerified,false);
 await assert.rejects(start(f,i),code('BUSY_OR_TERMINAL'));assert.equal((await f.journal.read({intentId:i.id})).state,'receipt_observed');assert.equal((await f.reservations.read({reservationId:f.command.reservationId})).state,'consumed');
});
test('Native receipt selectors, canonical UTC and closed body are validated independently of caller DTO checks',async t=>{
 const f=await setup(t),i=await f.journal.prepare(f.command);await start(f,i);
 for(const change of[{intentId:randomUUID()},{storageKey:i.storageKey+'x'},{objectVersion:'v2'},{contentSha256:'b'.repeat(64)},{byteSize:38},{deleted:false},{receiptId:'../bad'},{deletedAt:'2026-02-30T00:00:00.000000Z'},{extra:'PRIVATE'}]){
  const db=await f.workers.connect();try{await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.agency,'00000000-0000-4000-8000-000000000019']);await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');await assert.rejects(db.query('SELECT app_receipt_document_family_object($1,$2,$3,$4::jsonb)',[f.agency,i.id,randomUUID(),JSON.stringify(receipt(i,change))]),e=>e.code==='22023');}finally{await db.query('ROLLBACK');db.release();}
 }
 assert.deepEqual(await counts(f),{intents:1,events:1,audits:2});
});
test('Native changed policy/hold/Admin and worker retirement cannot start while read facts remain private',async t=>{
 for(const mode of['policy','hold','role','worker']){const f=await setup(t),i=await f.journal.prepare(f.command);
  if(mode==='policy')await admin.query("UPDATE agency_retention_policy_drafts SET legal_basis='T2236 synthetic drift'WHERE agency_id=$1 AND id=$2",[f.agency,f.metadata.draftId]);
  if(mode==='role')await admin.query("UPDATE memberships SET role='assistant'WHERE agency_id=$1 AND id=$2",[f.agency,f.reviewer.membershipId]);
  if(mode==='worker')await admin.query("UPDATE document_blob_retention_worker_identities SET status='revoked'WHERE agency_id=$1",[f.agency]);
  if(mode==='hold'){const h=await f.h.request('POST','/v1/agency/retention-holds',{who:'admin-a',headers:{'idempotency-key':randomUUID()},payload:{dataClass:'document_metadata',reference:'T2236 synthetic hold'}});assert.equal(h.r.statusCode,201);}
  await assert.rejects(start(f,i));assert.deepEqual(await counts(f),{intents:1,events:0,audits:1});
 }
});
test('Native foreign/missing rows are null and worker RPC ACL never opens tables or helper functions to App/scanner',async t=>{
 const f=await setup(t),g=await setup(t),i=await g.journal.prepare(g.command);assert.equal(await f.journal.read({intentId:i.id}),null);assert.equal(await f.journal.journal({reservationId:g.command.reservationId,consumeEventId:g.command.consumeEventId}),null);assert.equal(await f.journal.prepare({...f.command,reservationId:g.command.reservationId}),null);
 for(const sig of['app_prepare_document_family_object(uuid,uuid,uuid,uuid,text)','app_read_document_family_object(uuid,uuid,uuid)','app_read_document_family_object_journal(uuid,uuid,uuid)','app_start_document_family_object(uuid,uuid,uuid)','app_ambiguous_document_family_object(uuid,uuid,uuid)','app_receipt_document_family_object(uuid,uuid,uuid,jsonb)'])for(const role of['ocs_app','ocs_scanner','ocs_backup_retention_guard'])assert.equal((await admin.query('SELECT has_function_privilege($1,$2,\'EXECUTE\')ok',[role,sig])).rows[0].ok,false);
 for(const table of['document_family_object_removal_intents','document_family_object_removal_events']){assert.equal((await admin.query('SELECT relforcerowsecurity ok FROM pg_class WHERE oid=$1::regclass',[table])).rows[0].ok,true);for(const role of['ocs_app','ocs_document_blob_retention_worker'])for(const priv of['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await admin.query('SELECT has_table_privilege($1,$2,$3)ok',[role,table,priv])).rows[0].ok,false);}
});
test('Native journal facts are immutable and emit one minimized audit per fact',async t=>{
 const f=await setup(t),i=await f.journal.prepare(f.command);await start(f,i);await ambiguous(f,i);await f.journal.receipt({intentId:i.id,eventId:randomUUID(),receipt:receipt(i)});
 for(const table of['document_family_object_removal_intents','document_family_object_removal_events'])for(const sql of['UPDATE '+table+' SET id=id','DELETE FROM '+table])await assert.rejects(admin.query(sql+' WHERE agency_id=$1',[f.agency]),e=>e.code==='42501');
 const rows=(await admin.query("SELECT event_type,changes,actor_id FROM audit_events WHERE agency_id=$1 AND event_type LIKE 'document.family_object_removal.%'ORDER BY event_type",[f.agency])).rows;assert.deepEqual(rows.map(x=>x.event_type),['document.family_object_removal.ambiguous','document.family_object_removal.attempt_started','document.family_object_removal.prepared','document.family_object_removal.receipt_observed']);assert.ok(rows.every(x=>JSON.stringify(x.changes)==='{}'&&x.actor_id==='00000000-0000-4000-8000-000000000019'));
});
test('Native COMMIT executed then ACK lost for all four mutations recovers by exact read without a second write',async t=>{
 const f=await setup(t),calls=[];const broken={async connect(){const db=await f.workers.connect();return{async query(sql,args){if(sql.startsWith('SELECT app_'))calls.push(sql);const out=await db.query(sql,args);if(sql==='COMMIT')throw Error('synthetic native committed ACK loss');return out;},release(discard){db.release(discard);}};}},journal=createDocumentFamilyObjectJournal({pool:broken,agencyId:f.agency,current:()=>true});
 await assert.rejects(journal.prepare(f.command),code('UNAVAILABLE'));let i=await f.journal.read({intentId:f.command.intentId});assert.equal(i.state,'prepared');
 for(const kind of['start','ambiguous','receipt']){const eventId=randomUUID(),c={intentId:i.id,eventId,...(kind==='receipt'?{receipt:receipt(i)}:{})};await assert.rejects(journal[kind](c),code('UNAVAILABLE'));i=await f.journal.read({intentId:i.id,eventId});assert.equal(i.commandEvent.id,eventId);}
 assert.equal(calls.length,4);assert.deepEqual(await counts(f),{intents:1,events:3,audits:4});assert.equal(f.io.remove+f.io.receipt,0);
});
test('Synthetic restore fixture retains a reported receipt through read/replay after revocation without new facts',async()=>{
 const{seedRestorableFamilyConsent,verifyRestoredFamilyConsent}=await import('../db/backup-family-consent-fixture.js'),db=await admin.connect();

 try{const expected=await seedRestorableFamilyConsent(db),out=await verifyRestoredFamilyConsent(db,expected);assert.equal(out.objectJournalIntents,1);assert.equal(out.objectJournalReplayExactWithoutNewFacts,true);assert.equal(out.physicalDeletionVerified,false);}finally{db.release();}
});
