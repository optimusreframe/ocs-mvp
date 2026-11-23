import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {admin,pool} from './staff-shared-view-api-fixture.js';
const hash=v=>createHash('sha256').update(v).digest('hex');
async function setup(t){
 const f=await claimCommandFixture(t),actor=f.h.actors['adjuster-a'];
 const caps=['claims.read','documents.read','documents.write'];
 const setCaps=async v=>{await admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency,v]);f.h.setActor(actor);};await setCaps(caps);
 const body={fileName:'T2193 PRIVATE synthetic.pdf',mediaType:'application/pdf',documentType:'estimate',classification:'internal'};
 const route=(claim=f.claimId)=>`/v1/claims/${claim}/document-creation-intent`;
 const outcome=(key,cancel=false,claim=f.claimId)=>f.http(cancel?'POST':'GET',route(claim)+(cancel?'/cancel':''),{key,...(cancel?{body:{}}:{})});
 const send=(key,input=body,claim=f.claimId)=>f.http('POST',`/v1/claims/${claim}/documents`,{key,body:input});
 const facts=async()=>{const o={};for(const table of ['documents','claim_document_metadata_creation_receipts','claim_document_metadata_creation_cancellations','audit_events','idempotency_records'])o[table]=(await admin.query('SELECT to_jsonb(t) row FROM '+table+' t WHERE agency_id=$1'+(table==='audit_events'?" AND event_type<>'authorization.denied'":'')+' ORDER BY to_jsonb(t)::text',[f.h.agency])).rows;return o;};
 return {f,actor,caps,setCaps,body,route,outcome,send,facts};
}
test('Unknown Claim document metadata creation outcome is closed and read-only',async t=>{
 const h=await setup(t),key=randomUUID(),r=await h.outcome(key);assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(r.body,{claimId:h.f.claimId,state:'unknown',documentId:null});assert.equal(r.cache,'private, no-store');
});
test('Future cancellation is durable and audited once, blocks all late metadata bodies and matches UUID case',async t=>{
 const h=await setup(t),key=randomUUID(),before=await h.facts();assert.equal((await h.outcome(key)).body.state,'unknown');assert.deepEqual(await h.facts(),before);
 const expected={claimId:h.f.claimId,state:'cancelled',documentId:null};for(let i=0;i<2;i++)assert.deepEqual((await h.outcome(key,true)).body,expected);
 assert.deepEqual((await h.outcome(key,false,h.f.claimId.toUpperCase())).body,expected);assert.equal((await h.outcome(key,false,h.f.otherClaimId)).status,404);
 for(const body of[h.body,{...h.body,fileName:'Other synthetic.pdf'}])assert.equal((await h.send(key,body)).status,409);
 const facts=await h.facts();assert.equal(facts.documents.length+facts.claim_document_metadata_creation_receipts.length+facts.idempotency_records.length,0);assert.equal(facts.claim_document_metadata_creation_cancellations.length,1);
 assert.equal(facts.audit_events.length,1);assert.deepEqual(facts.audit_events[0].row.changes,{});assert.equal(facts.audit_events[0].row.event_type,'document.metadata_creation_intent_cancelled');assert.ok(!JSON.stringify(facts).includes('PRIVATE'));
 const row=facts.claim_document_metadata_creation_cancellations[0].row;assert.equal(row.key_hash,hash(key));assert.deepEqual(Object.keys(row).sort(),['id','agency_id','actor_id','claim_id','key_hash','created_at'].sort());
});
test('Known commit resolves read-only after purge and write withdrawal; cancel cannot undo it or fence an erased document',async t=>{
 const h=await setup(t),key=randomUUID(),made=await h.send(key);assert.equal(made.status,201);
 await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.f.h.agency]);const before=await h.facts();
 await h.setCaps(['claims.read','documents.read']);const known={claimId:h.f.claimId,state:'created',documentId:made.body.id};const read=await h.outcome(key);assert.deepEqual(read.body,known);assert.equal(read.cache,'private, no-store');assert.equal((await h.outcome(key,true)).status,403);assert.deepEqual(await h.facts(),before);
 await h.setCaps(h.caps);assert.deepEqual((await h.outcome(key,true)).body,known);assert.deepEqual(await h.facts(),before);assert.equal((await h.outcome(key,false,h.f.otherClaimId)).status,404);
 const current=await h.f.http('GET',`/v1/claims/${h.f.claimId}/documents/${made.body.id}`);assert.equal(current.status,200);assert.equal(current.body.id,made.body.id);
 await admin.query('DELETE FROM documents WHERE agency_id=$1 AND id=$2',[h.f.h.agency,made.body.id]);for(const cancel of[false,true])assert.equal((await h.outcome(key,cancel)).status,404);assert.equal((await h.send(key)).status,404);assert.equal((await h.facts()).claim_document_metadata_creation_cancellations.length,0);
});
test('Legacy expired raw snapshot GET never promotes; explicit cancel preserves known commit without a fence',async t=>{
 const h=await setup(t),key=randomUUID(),made=await h.send(key);assert.equal(made.status,201);
 await admin.query('DELETE FROM claim_document_metadata_creation_receipts WHERE agency_id=$1',[h.f.h.agency]);await admin.query("UPDATE idempotency_records SET idempotency_key=$2,created_at=now()-interval '2 days',expires_at=now()-interval '1 second' WHERE agency_id=$1 AND operation='document.metadata.create'",[h.f.h.agency,key]);
 const before=await h.facts(),expected={claimId:h.f.claimId,state:'created',documentId:made.body.id};assert.deepEqual((await h.outcome(key)).body,expected);assert.deepEqual(await h.facts(),before);
 assert.deepEqual((await h.outcome(key,true)).body,expected);assert.equal((await h.facts()).claim_document_metadata_creation_receipts.length,1);await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.f.h.agency]);assert.deepEqual((await h.outcome(key)).body,expected);assert.equal((await h.send(key)).body.id,made.body.id);assert.equal((await h.facts()).audit_events.length,1);
});
test('Outcome and cancellation obey current document classification, Mortgage, Claim and deleted Client boundaries',async t=>{
 const h=await setup(t),key=randomUUID(),made=await h.send(key);assert.equal(made.status,201);await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[h.f.h.agency]);
 for(const patch of["classification='restricted'","classification='internal',document_type='mortgage_statement'"]){await admin.query('UPDATE documents SET '+patch+' WHERE id=$1',[made.body.id]);for(const cancel of[false,true])assert.equal((await h.outcome(key,cancel)).status,404);}
 await admin.query("UPDATE documents SET document_type='estimate' WHERE id=$1",[made.body.id]);await h.setCaps(['claims.read','documents.write']);assert.equal((await h.outcome(key)).status,403);await h.setCaps(h.caps);
 await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=NULL WHERE id=$1',[h.f.claimId,h.f.h.actors['admin-a'].id]);for(const cancel of[false,true])assert.equal((await h.outcome(key,cancel)).status,404);
 await admin.query('UPDATE claims SET created_by=$2 WHERE id=$1',[h.f.claimId,h.actor.id]);assert.equal((await h.outcome(key)).body.state,'created');await admin.query("UPDATE clients SET status='deleted' WHERE id=$1",[h.f.clientId]);assert.equal((await h.outcome(key)).status,404);assert.equal((await h.outcome(key,true)).status,404);assert.equal((await h.facts()).claim_document_metadata_creation_cancellations.length,0);
});
test('Malformed keys, queries, cancellation payload and foreign Claim never consume a nonce',async t=>{
 const h=await setup(t),before=await h.facts();for(const key of['short','x'.repeat(129)])assert.equal((await h.outcome(key)).status,400);
 const origin='http://127.0.0.1:'+h.f.h.app.server.address().port;assert.equal((await fetch(origin+h.route())).status,400);
 assert.equal((await h.f.http('GET',h.route()+'?fileName=PRIVATE')).status,400);assert.equal((await h.f.http('POST',h.route()+'/cancel',{body:{fileName:'PRIVATE'}})).status,400);
 assert.equal((await h.outcome(randomUUID(),false,randomUUID())).status,404);assert.equal((await h.outcome(randomUUID(),true,randomUUID())).status,404);assert.deepEqual(await h.facts(),before);
});
for(const winner of ['writer','fence'])test('Actual PostgreSQL '+winner+' wins shared nonce lock and the competitor observes the durable result',async t=>{
 const h=await setup(t),key=randomUUID(),hold=h.f.h.hold(winner==='writer'?'INSERT INTO claim_document_metadata_creation_receipts(':'INSERT INTO claim_document_metadata_creation_cancellations('),first=winner==='writer'?h.send(key):h.outcome(key,true);let second;
 try{await hold.ready;second=winner==='writer'?h.outcome(key,true):h.send(key);let waiting=false;for(let i=0;i<150&&!waiting;i++){waiting=(await admin.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[h.f.h.pid])).rows[0]?.wait_event_type==='Lock';if(!waiting)await new Promise(r=>setTimeout(r,10));}assert.ok(waiting,'competing transaction waits on shared nonce');}finally{hold.release();}
 const a=await first,b=await second;assert.equal(a.status,winner==='writer'?201:200,JSON.stringify(a));assert.equal(b.status,winner==='writer'?200:409,JSON.stringify(b));const facts=await h.facts();assert.equal(facts.documents.length,winner==='writer'?1:0);assert.equal(facts.claim_document_metadata_creation_receipts.length,winner==='writer'?1:0);assert.equal(facts.claim_document_metadata_creation_cancellations.length,winner==='writer'?0:1);assert.equal(facts.audit_events.length,1);if(winner==='writer')assert.equal(b.body.documentId,a.body.id);
});
test('Fence has actor/tenant forced RLS, no app mutation and independent nonce identities',async t=>{
 const h=await setup(t),key=randomUUID();assert.equal((await h.outcome(key,true)).status,200);h.f.h.setActor(h.f.h.actors['admin-a']);assert.equal((await h.outcome(key)).body.state,'unknown');assert.equal((await h.send(key)).status,201);const other=await setup(t);assert.equal((await other.outcome(key)).body.state,'unknown');
 const db=await pool.connect();try{for(const[agency,actor,n]of[[h.f.h.agency,h.actor.id,1],[h.f.h.agency,h.f.h.actors['admin-a'].id,0],[other.f.h.agency,h.actor.id,0]]){await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,actor]);assert.equal((await db.query('SELECT count(*)::int n FROM claim_document_metadata_creation_cancellations WHERE agency_id=$1',[h.f.h.agency])).rows[0].n,n);await db.query('ROLLBACK');}
 for(const sql of['UPDATE claim_document_metadata_creation_cancellations SET claim_id=claim_id','DELETE FROM claim_document_metadata_creation_cancellations']){await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[h.f.h.agency,h.actor.id]);await assert.rejects(db.query(sql),{code:'42501'});await db.query('ROLLBACK');}
 await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[h.f.h.agency,h.actor.id]);await assert.rejects(db.query('INSERT INTO claim_document_metadata_creation_cancellations(id,agency_id,actor_id,claim_id,key_hash) VALUES($1,$2,$3,$4,$5)',[randomUUID(),h.f.h.agency,h.f.h.actors['assistant-a'].id,h.f.claimId,hash(randomUUID())]),{code:'42501'});await db.query('ROLLBACK');}finally{db.release();}
});
test('Cancellation audit failure rolls back fence atomically; SQL audit shape refuses payload',async t=>{
 const h=await setup(t),key=randomUUID(),name='t2193_'+randomUUID().replaceAll('-','');await admin.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.agency_id='${h.f.h.agency}'::uuid AND NEW.event_type='document.metadata_creation_intent_cancelled' THEN RAISE EXCEPTION 'Synthetic cancellation audit failure'; END IF; RETURN NEW; END $$`);await admin.query(`CREATE TRIGGER ${name} BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION ${name}()`);
 try{const before=await h.facts();assert.equal((await h.outcome(key,true)).status,500);assert.deepEqual(await h.facts(),before);}finally{await admin.query(`DROP TRIGGER ${name} ON audit_events`);await admin.query(`DROP FUNCTION ${name}()`);}
 assert.equal((await h.send(key)).status,201);assert.deepEqual((await admin.query("SELECT public.ocs_audit_changes_are_safe('document.metadata_creation_intent_cancelled','{}'::jsonb) empty,public.ocs_audit_changes_are_safe('document.metadata_creation_intent_cancelled','{\"fileName\":\"PRIVATE\"}'::jsonb) payload")).rows[0],{empty:true,payload:false});
});

// Denial audits are distinct from business effects and must remain minimized.
test('Denied outcome request emits only reviewed authorization metadata',async t=>{const h=await setup(t);await h.setCaps(['claims.read']);assert.equal((await h.outcome(randomUUID())).status,403);let rows=[];for(let i=0;i<100&&rows.length===0;i++){rows=(await admin.query("SELECT changes FROM audit_events WHERE agency_id=$1 AND event_type='authorization.denied'",[h.f.h.agency])).rows;if(!rows.length)await new Promise(r=>setTimeout(r,10));}assert.equal(rows.length,1);assert.deepEqual(rows[0].changes,{method:'GET',route:'/v1/claims/:claimId/document-creation-intent',statusCode:403});assert.equal((await h.facts()).claim_document_metadata_creation_cancellations.length,0);});
test('Document grants are rechecked after authentication; claims.read remains independent from scoped document authority',async t=>{
 for(const missing of ['documents.write','documents.read','claims.read']){
 const h=await setup(t),key=randomUUID(),hold=h.f.h.hold('SELECT pg_advisory_xact_lock'),pending=h.outcome(key,true);
 try{await hold.ready;await h.setCaps(h.caps.filter(c=>c!==missing));}finally{hold.release();}
 const result=await pending;assert.equal(result.status,missing==='claims.read'?200:403,JSON.stringify(result));const facts=await h.facts();assert.equal(facts.claim_document_metadata_creation_cancellations.length,missing==='claims.read'?1:0);assert.equal(facts.claim_document_metadata_creation_receipts.length+facts.documents.length,0);if(missing==='claims.read'){assert.equal((await h.outcome(key)).body.state,'cancelled');assert.equal((await h.send(key)).status,409);}
 }
});
