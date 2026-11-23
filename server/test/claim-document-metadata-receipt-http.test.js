import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { claimCommandFixture } from './claim-command-write-fixture.js';
import { admin, pool } from './staff-shared-view-api-fixture.js';
const hash = value => createHash('sha256').update(value).digest('hex');
async function setup(t) {
 const f = await claimCommandFixture(t);
 const body = {fileName:'Synthetic PRIVATE.pdf',mediaType:'application/pdf',documentType:'policy_declaration',classification:'internal',byteSize:32};
 const send = (key,input=body,claimId=f.claimId) => f.http('POST',`/v1/claims/${claimId}/documents`,{key,body:input});
 const purge = async key => {await admin.query("UPDATE idempotency_records SET created_at=now()-interval '2 days',expires_at=now()-interval '1 second' WHERE agency_id=$1 AND operation='document.metadata.create' AND idempotency_key=$2",[f.h.agency,hash(key)]);await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.metadata.create' AND expires_at<=now()",[f.h.agency]);};
 const facts = async () => ({documents:(await admin.query('SELECT id,file_name,status,content_version FROM documents WHERE agency_id=$1 ORDER BY id',[f.h.agency])).rows,audits:(await admin.query("SELECT event_type,object_id,changes FROM audit_events WHERE agency_id=$1 AND event_type='document.metadata_registered' ORDER BY occurred_at,id",[f.h.agency])).rows});
 return {f,body,send,purge,facts};
}
for (const purge of [false,true]) test('Claim document metadata spent nonce survives '+(purge?'purged':'expired')+' response without another document or audit',async t=>{
 const h=await setup(t),key=randomUUID(),first=await h.send(key);assert.equal(first.status,201,JSON.stringify(first));
 if(purge)await h.purge(key);else await admin.query("UPDATE idempotency_records SET created_at=now()-interval '2 days',expires_at=now()-interval '1 second' WHERE agency_id=$1 AND operation='document.metadata.create'",[h.f.h.agency]);
 const replay=await h.send(key);assert.equal(replay.status,201);assert.equal(replay.body.id,first.body.id);assert.equal(replay.cache,'private, no-store');const facts=await h.facts();assert.equal(facts.documents.length,1);assert.equal(facts.audits.length,1);
});
test('Lost metadata acknowledgement recovers current projection after purge, rejects changed request and never resurrects erased document',async t=>{
 const h=await setup(t),key=randomUUID();const first=await h.send(key);assert.equal(first.status,201); // Simulate consumer discarding the committed response.
 await h.purge(key);assert.equal((await h.send(key,{...h.body,fileName:'Other synthetic.pdf'})).status,409);
 assert.equal((await h.send(key,h.body,h.f.otherClaimId)).status,404);
 await admin.query("UPDATE documents SET file_name='Synthetic current.pdf',content_version=content_version+1,updated_at=now() WHERE id=$1",[first.body.id]);
 const replay=await h.send(key);assert.equal(replay.status,201);assert.equal(replay.body.id,first.body.id);assert.equal(replay.body.fileName,'Synthetic current.pdf');assert.equal(replay.body.version,2);
 await admin.query('DELETE FROM documents WHERE id=$1',[first.body.id]);assert.equal((await h.send(key)).status,404);const facts=await h.facts();assert.equal(facts.documents.length,0);assert.equal(facts.audits.length,1);
 assert.equal((await admin.query('SELECT count(*)::int n FROM claim_document_metadata_creation_receipts WHERE agency_id=$1',[h.f.h.agency])).rows[0].n,1);
});
test('Presented expired legacy raw nonce promotes after authorized exact replay, without filename or payload in receipt',async t=>{
 const h=await setup(t),key=randomUUID(),first=await h.send(key);assert.equal(first.status,201);
 await admin.query('DELETE FROM claim_document_metadata_creation_receipts WHERE agency_id=$1',[h.f.h.agency]);
 await admin.query("UPDATE idempotency_records SET idempotency_key=$2,created_at=now()-interval '2 days',expires_at=now()-interval '1 second' WHERE agency_id=$1 AND operation='document.metadata.create'",[h.f.h.agency,key]);
 assert.equal((await h.send(key,{...h.body,classification:'restricted'})).status,409);
 assert.equal((await h.send(key)).body.id,first.body.id);await h.purge(key); // Raw legacy key was migrated to hash during successful replay.
 const receipt=(await admin.query('SELECT * FROM claim_document_metadata_creation_receipts WHERE agency_id=$1',[h.f.h.agency])).rows[0];
 assert.deepEqual(Object.keys(receipt).sort(),['actor_id','agency_id','claim_id','created_at','document_id','key_hash','request_hash']);assert.equal(receipt.key_hash,hash(key));assert.ok(!JSON.stringify(receipt).includes('PRIVATE'));
 assert.equal((await h.send(key)).body.id,first.body.id);assert.equal((await h.facts()).audits.length,1);
});
async function grant(h,caps=['clients.read','claims.read','documents.read','documents.write']) {
 await admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.f.h.agency,caps]);h.f.h.setActor(h.f.h.actors['adjuster-a']);
}
test('Receipt replay respects current capabilities, Claim scope, hidden classification and Mortgage policy',async t=>{
 const h=await setup(t);await grant(h);const key=randomUUID(),first=await h.send(key);assert.equal(first.status,201);await h.purge(key);
 await grant(h,['claims.read','documents.read']);assert.equal((await h.send(key)).status,403);await grant(h);
 await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=NULL WHERE id=$1',[h.f.claimId,h.f.h.actors['admin-a'].id]);assert.equal((await h.send(key)).status,404);
 await admin.query('UPDATE claims SET created_by=$2 WHERE id=$1',[h.f.claimId,h.f.h.actors['adjuster-a'].id]);assert.equal((await h.send(key)).body.id,first.body.id);
 await admin.query("UPDATE documents SET classification='restricted' WHERE id=$1",[first.body.id]);assert.equal((await h.send(key)).status,404);
 await admin.query("UPDATE documents SET classification='internal',document_type='policy_source' WHERE id=$1",[first.body.id]);assert.equal((await h.send(key)).status,404);
 const facts=await h.facts();assert.equal(facts.documents.length,1);assert.equal(facts.audits.length,1);
});
test('Concurrent metadata creation serializes to one document, receipt and audit',async t=>{
 const h=await setup(t),key=randomUUID(),hold=h.f.h.hold('INSERT INTO documents('),first=h.send(key);let second;
 try {await hold.ready;second=h.send(key);let waiting=false;for(let i=0;i<150&&!waiting;i++){waiting=(await admin.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[h.f.h.pid])).rows[0]?.wait_event_type==='Lock';if(!waiting)await new Promise(r=>setTimeout(r,10));}assert.ok(waiting,'second request waits for transaction nonce lock');}finally{hold.release();}
 const a=await first,b=await second;assert.equal(a.status,201);assert.equal(b.status,201);assert.equal(a.body.id,b.body.id);const facts=await h.facts();assert.equal(facts.documents.length,1);assert.equal(facts.audits.length,1);
});
test('Validation and receipt insertion failure roll back document and audit atomically; retry can succeed',async t=>{
 const h=await setup(t),key=randomUUID();assert.equal((await h.send(key,{...h.body,policyholderId:randomUUID()})).status,404);assert.deepEqual(await h.facts(),{documents:[],audits:[]});
 const name='receipt_failure_'+randomUUID().replaceAll('-','');
 await admin.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.agency_id='${h.f.h.agency}'::uuid THEN RAISE EXCEPTION 'Synthetic receipt insertion failure'; END IF; RETURN NEW; END $$`);
 await admin.query(`CREATE TRIGGER ${name} BEFORE INSERT ON claim_document_metadata_creation_receipts FOR EACH ROW EXECUTE FUNCTION ${name}()`);
 try{assert.equal((await h.send(key)).status,500);assert.deepEqual(await h.facts(),{documents:[],audits:[]});assert.equal((await admin.query('SELECT count(*)::int n FROM idempotency_records WHERE agency_id=$1',[h.f.h.agency])).rows[0].n,0);}finally{await admin.query(`DROP TRIGGER ${name} ON claim_document_metadata_creation_receipts`);await admin.query(`DROP FUNCTION ${name}()`);}
 assert.equal((await h.send(key)).status,201);assert.equal((await h.facts()).audits.length,1);
});
test('Receipt isolates actors and tenants with forced RLS and append-only app privileges',async t=>{
 const h=await setup(t),key=randomUUID(),first=await h.send(key);await grant(h);const second=await h.send(key);assert.equal(second.status,201);assert.notEqual(second.body.id,first.body.id);const other=await setup(t),third=await other.send(key);assert.equal(third.status,201);assert.notEqual(third.body.id,first.body.id);
 const db=await pool.connect();try{
 for(const[agency,actor,n]of[[h.f.h.agency,h.f.h.actors['admin-a'].id,1],[h.f.h.agency,h.f.h.actors['adjuster-a'].id,1],[h.f.h.agency,h.f.h.actors['assistant-a'].id,0],[other.f.h.agency,h.f.h.actors['admin-a'].id,0]]){await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,actor]);assert.equal((await db.query('SELECT count(*)::int n FROM claim_document_metadata_creation_receipts WHERE agency_id=$1',[h.f.h.agency])).rows[0].n,n);await db.query('ROLLBACK');}
 for(const sql of['UPDATE claim_document_metadata_creation_receipts SET document_id=document_id','DELETE FROM claim_document_metadata_creation_receipts']){await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[h.f.h.agency,h.f.h.actors['admin-a'].id]);await assert.rejects(db.query(sql),e=>e.code==='42501');await db.query('ROLLBACK');}
 }finally{db.release();}
 assert.deepEqual((await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_document_metadata_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
});
