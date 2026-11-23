import{test}from'node:test';
import assert from'node:assert/strict';
import{randomUUID}from'node:crypto';
import{readdir}from'node:fs/promises';
import{fixture,admin,pool}from'./staff-shared-view-api-fixture.js';
import{createStaffClaimsWorkspace}from'../../src/staff-claims-workspace.js';
async function setup(t,{role='admin-a'}={}){
 const h=await fixture(t,{seedViews:false}),actor=h.actors[role];h.setActor(actor);
 if(role!=='admin-a')await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role=$2",[h.agency,actor.role]);
 const client=randomUUID(),property=randomUUID(),workflow=randomUUID(),claim=randomUUID();
 await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'T2110 Synthetic Client','active',$3)",[client,h.agency,actor.id]);
 await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'100 Synthetic Way','Orlando','FL','32801','active')",[property,h.agency,client]);
 await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflow,h.agency]);
 await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'water','2026-11-15','FL','intake','open',$6,1,$7)",[claim,h.agency,client,property,'T2110-'+claim,workflow,actor.id]);
 const origin=await h.app.listen({host:'127.0.0.1',port:0}),wire=[];let fault=null;
 const sdk=await createStaffClaimsWorkspace({agencyId:h.agency,fetchImpl:async(path,init={})=>{wire.push({path,init});const artifact=path.includes('/document-template-artifacts/')&&init.method==='POST';if(artifact&&fault==='before'){fault=null;throw Error('T2112 synthetic before upstream')}const response=await fetch(new URL(path,origin),init);if(artifact&&fault==='after'){fault=null;assert.equal(response.status,201);await response.arrayBuffer();throw Error('T2112 synthetic ACK lost after real commit')}return response}}).documentTemplates();
 const draft=await sdk.create({name:'T2110 Synthetic source',documentType:'estimate',content:'Synthetic {{claim.number}} {{claim.lossType}}',fieldMappings:[]},randomUUID());
 const url=`/v1/claims/${claim}/document-template-artifacts/${draft.id}`;
 const generate=(payload={},key=randomUUID(),version=1)=>h.app.inject({method:'POST',url,headers:{'if-match':`"${version}"`,'idempotency-key':key},payload});
 const facts=async()=>{const r={};for(const table of['documents','document_template_artifact_sources','claim_template_artifact_receipts','claim_template_artifact_cancellations','audit_events','idempotency_records'])r[table]=(await admin.query('SELECT to_jsonb(t) row FROM '+table+' t WHERE agency_id=$1'+(table==='audit_events'?" AND event_type<>'authorization.denied'":'')+' ORDER BY to_jsonb(t)::text',[h.agency])).rows;return r};
 return{h,claim,client,draft,sdk,wire,generate,facts,setFault:v=>fault=v};
}
test('reviewed Claim version is required to match before a private document, source, audit or snapshot is created',async t=>{
 const f=await setup(t);await admin.query("UPDATE claims SET version=2,loss_type='wind' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.claim]);const before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true});
 const stale=await f.generate({claimVersion:1});assert.equal(stale.statusCode,412,stale.body);assert.deepEqual(await f.facts(),before);assert.deepEqual(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),files);
 const fresh=await f.generate({claimVersion:2});assert.equal(fresh.statusCode,201,fresh.body);assert.equal(fresh.json().templateSource.claimVersion,2);assert.equal(fresh.json().status,'quarantined');assert.equal(fresh.json().visibility,'internal');
});
test('template and Claim versions are independent fences and exact committed replay retains the original provenance',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);
 await admin.query('UPDATE claims SET version=2 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim]);const before=await f.facts();
 const replay=await f.generate({claimVersion:1},key);assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,created.json().id);assert.equal(replay.json().templateSource.claimVersion,1);assert.deepEqual(await f.facts(),before);
 assert.equal((await f.generate({claimVersion:2},key)).statusCode,409);assert.equal((await f.generate({claimVersion:2},randomUUID(),2)).statusCode,412);assert.deepEqual(await f.facts(),before);
});
test('manual Claim version input is a bounded integer and cannot override an Assistant approval snapshot',async t=>{
 const f=await setup(t),before=await f.facts();for(const claimVersion of[0,-1,1.5,'invalid',null,2147483648]){const r=await f.generate({claimVersion});assert.equal(r.statusCode,400,JSON.stringify({claimVersion,body:r.body}))}
 const mixed=await f.generate({approvalId:randomUUID(),claimVersion:1});assert.equal(mixed.statusCode,400,mixed.body);assert.deepEqual(await f.facts(),before);
});
test('legacy request stays compatible and SDK transmits and verifies the optional reviewed Claim version',async t=>{
 const f=await setup(t),legacy=await f.generate();assert.equal(legacy.statusCode,201,legacy.body);assert.equal(legacy.json().templateSource.claimVersion,1);
 const generated=await f.sdk.generateClaimDocument({claimId:f.claim,draftId:f.draft.id,version:1,claimVersion:1,idempotencyKey:randomUUID()});assert.equal(generated.templateSource.claimVersion,1);assert.deepEqual(JSON.parse(f.wire.at(-1).init.body),{claimVersion:1});
});
test('Claim snapshot share lock serializes concurrent source edits while recording the version actually rendered',async t=>{
 const f=await setup(t),held=f.h.hold('FOR SHARE OF c,cl,a'),pending=f.generate({claimVersion:1});await Promise.race([held.ready,pending.then(r=>{throw Error('Claim snapshot query not reached: '+r.statusCode+' '+r.body)})]);
 const connection=await admin.connect();let editing;try{const pid=connection.processID;editing=connection.query('UPDATE claims SET version=2 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim]);let blocked=false;
 for(let n=0;n<200;n++){if((await admin.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0]?.wait_event_type==='Lock'){blocked=true;break}await new Promise(r=>setTimeout(r,5))}assert(blocked,'Claim edit must wait on the snapshot share lock');
 }finally{held.release();await editing;connection.release()}
 const r=await pending;assert.equal(r.statusCode,201,r.body);assert.equal(r.json().templateSource.claimVersion,1);assert.equal((await f.generate({claimVersion:1})).statusCode,412);
});

test('current Claim scope is enforced before revealing a reviewed-version conflict',async t=>{
 const f=await setup(t),before=await f.facts();await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);f.h.setActor(f.h.actors['adjuster-a']);
 const r=await f.generate({claimVersion:2});assert.equal(r.statusCode,404,r.body);assert.deepEqual(await f.facts(),before);
});

test('manual artifact exact replay survives snapshot purge with one Document, source, private file and audit',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);
 await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 const before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),replay=await f.generate({claimVersion:1},key);
 assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,created.json().id);assert.deepEqual(await f.facts(),before);assert.deepEqual(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),files);
});
test('manual artifact exact replay survives snapshot expiry without a second private artifact',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({},key);assert.equal(created.statusCode,201,created.body);
 await admin.query("UPDATE idempotency_records SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 const before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),replay=await f.generate({},key);
 assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,created.json().id);assert.deepEqual(await f.facts(),before);assert.deepEqual(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),files);
});

test('durable replay returns current scanner lifecycle and immutable source even after Claim/template advance',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);
 await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 await admin.query('UPDATE claims SET version=2 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim]);await f.sdk.update(f.draft.id,1,{name:'T2111 New template',status:'archived'},randomUUID());
 await admin.query("UPDATE documents SET status='available_internal',scan_status='clean',content_version=2 WHERE agency_id=$1 AND id=$2",[f.h.agency,created.json().id]);
 const before=await f.facts(),r=await f.generate({claimVersion:1},key);assert.equal(r.statusCode,201,r.body);assert.equal(r.json().id,created.json().id);assert.equal(r.json().status,'available_internal');assert.equal(r.json().scanStatus,'clean');assert.equal(r.json().version,2);assert.deepEqual(r.json().templateSource,created.json().templateSource);assert.deepEqual(await f.facts(),before);
 assert.equal((await f.generate({claimVersion:2},key)).statusCode,409);assert.equal((await f.generate({claimVersion:1},key,2)).statusCode,409);
});
test('durable replay reauthorizes documents.read and current Claim scope without changing the spent nonce',async t=>{
 const f=await setup(t,{role:'adjuster-a'}),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);
 await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);const before=await f.facts();
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);assert.equal((await f.generate({claimVersion:1},key)).statusCode,403);
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);
 await admin.query('UPDATE claims SET created_by=$3 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim,f.h.actors['admin-a'].id]);assert.equal((await f.generate({claimVersion:1},key)).statusCode,404);const denials=await observeArtifactDenials(f,2);assert.deepEqual(denials.map(v=>v.changes.statusCode).sort(),[403,404]);assert.deepEqual(await f.facts(),before);
});
test('erased provenance or erased Document cannot cause a second artifact after snapshot purge',async t=>{
 for(const erase of['document_template_artifact_sources','documents']){
 const f=await setup(t),key=randomUUID(),created=await f.generate({},key);assert.equal(created.statusCode,201,created.body);
 await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 if(erase==='documents')await admin.query('DELETE FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,created.json().id]);
 await admin.query('DELETE FROM '+erase+' WHERE agency_id=$1 AND '+(erase==='documents'?'id':'document_id')+'=$2',[f.h.agency,created.json().id]);
 const before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),r=await f.generate({},key);assert.equal(r.statusCode,404,r.body);assert.deepEqual(await f.facts(),before);assert.deepEqual(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),files);
 }
});
test('same manual nonce concurrent requests seal one receipt, artifact and audit; other targets do not inherit it',async t=>{
 const f=await setup(t),key=randomUUID(),responses=await Promise.all([f.generate({claimVersion:1},key),f.generate({claimVersion:1},key)]);assert(responses.every(r=>r.statusCode===201));assert.equal(responses[0].json().id,responses[1].json().id);
 const facts=await f.facts();assert.equal(facts.documents.length,1);assert.equal(facts.document_template_artifact_sources.length,1);assert.equal(facts.claim_template_artifact_receipts.length,1);assert.equal(facts.audit_events.filter(r=>r.row.event_type==='document.template_artifact.generated').length,1);
 const r=await f.h.app.inject({method:'POST',url:`/v1/claims/${f.claim}/document-template-artifacts/${randomUUID()}`,headers:{'if-match':'"1"','idempotency-key':key},payload:{claimVersion:1}});assert.equal(r.statusCode,404,r.body);assert.deepEqual(await f.facts(),facts);
});
test('legacy snapshot promotion requires exact authorized replay and does not repeat document effects',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({},key);assert.equal(created.statusCode,201,created.body);
 // Disposable fixture models a pre-migration response snapshot; this is never production repair.
 await admin.query('DELETE FROM claim_template_artifact_receipts WHERE agency_id=$1',[f.h.agency]);await admin.query("UPDATE idempotency_records SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 const before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true});assert.equal((await f.generate({claimVersion:1},key)).statusCode,409);assert.deepEqual(await f.facts(),before);
 const r=await f.generate({},key);assert.equal(r.statusCode,201,r.body);assert.equal(r.json().id,created.json().id);const after=await f.facts();assert.equal(after.claim_template_artifact_receipts.length,1);delete before.claim_template_artifact_receipts;delete after.claim_template_artifact_receipts;assert.deepEqual(after,before);assert.deepEqual(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),files);
});
test('receipt forced RLS isolates actor and agency, and app cannot update/delete spent nonces',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({},key);assert.equal(created.statusCode,201,created.body);const db=await pool.connect();
 try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,f.h.actors['admin-a'].id]);assert.equal((await db.query('SELECT * FROM claim_template_artifact_receipts')).rowCount,1);
 for(const values of[[f.h.agency,f.h.actors['adjuster-a'].id],[randomUUID(),f.h.actors['admin-a'].id]]){await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",values);assert.equal((await db.query('SELECT * FROM claim_template_artifact_receipts')).rowCount,0)}
 await db.query('ROLLBACK');assert.deepEqual((await admin.query("SELECT has_table_privilege('ocs_app','claim_template_artifact_receipts','SELECT') r,has_table_privilege('ocs_app','claim_template_artifact_receipts','INSERT') i,has_table_privilege('ocs_app','claim_template_artifact_receipts','UPDATE') u,has_table_privilege('ocs_app','claim_template_artifact_receipts','DELETE') d")).rows[0],{r:true,i:true,u:false,d:false});
 for(const verb of['UPDATE claim_template_artifact_receipts SET expected_template_version=2','DELETE FROM claim_template_artifact_receipts'])await assert.rejects(db.query(verb),e=>e.code==='42501');
 }finally{await db.query('ROLLBACK');db.release()}
 const row=(await f.facts()).claim_template_artifact_receipts[0].row;assert.deepEqual(Object.keys(row).sort(),['agency_id','actor_id','key_hash','request_hash','claim_id','template_id','expected_template_version','expected_claim_version','document_id','created_at'].sort());assert.equal(row.expected_claim_version,null);assert.equal(row.expected_template_version,1);assert.notEqual(row.key_hash,key);
});

test('receipt failure rolls back Document, source, audit, snapshot and removes already written private bytes',async t=>{
 const f=await setup(t),key=randomUUID(),before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true});
 // Synthetic, agency-scoped constraint failure after private write, in this disposable database only.
 await admin.query(`ALTER TABLE claim_template_artifact_receipts ADD CONSTRAINT t2111_reject_receipt CHECK(agency_id<>'${f.h.agency}'::uuid) NOT VALID`);
 try{const r=await f.generate({claimVersion:1},key);assert.equal(r.statusCode,422,r.body);assert.deepEqual(await f.facts(),before);
 const after=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true});assert.deepEqual(after.filter(v=>v.endsWith('.quarantine')),files.filter(v=>v.endsWith('.quarantine')));
 }finally{await admin.query('ALTER TABLE claim_template_artifact_receipts DROP CONSTRAINT t2111_reject_receipt')}
 const r=await f.generate({claimVersion:1},key);assert.equal(r.statusCode,201,r.body);assert.equal((await f.facts()).claim_template_artifact_receipts.length,1);
});

const artifactIntentUrl=f=>`/v1/claims/${f.claim}/document-template-artifact-intents/${f.draft.id}`;
const artifactIntent=(f,key,{cancel=false,templateVersion=1,claimVersion=1}={})=>f.h.app.inject({method:cancel?'POST':'GET',url:artifactIntentUrl(f)+(cancel?'/cancel':`?templateVersion=${templateVersion}`+(claimVersion===null?'':`&claimVersion=${claimVersion}`)),headers:{'idempotency-key':key},...(cancel?{payload:{templateVersion,claimVersion}}:{})});
test('manual artifact unknown lookup is read-only; explicit fence blocks a late original creation',async t=>{
 const f=await setup(t),key=randomUUID(),before=await f.facts(),unknown=await artifactIntent(f,key);assert.equal(unknown.statusCode,200,unknown.body);assert.equal(unknown.json().state,'unknown');assert.equal(unknown.json().documentId,null);assert.deepEqual(await f.facts(),before);
 const fenced=await artifactIntent(f,key,{cancel:true});assert.equal(fenced.statusCode,200,fenced.body);assert.equal(fenced.json().state,'cancelled');assert.equal((await f.generate({claimVersion:1},key)).statusCode,409);assert.equal((await f.facts()).documents.length,0);
});
test('manual artifact committed outcome remains minimal after snapshot purge and cannot cancel the document',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);const before=await f.facts();
 const proof=await artifactIntent(f,key);assert.equal(proof.statusCode,200,proof.body);assert.deepEqual(proof.json(),{claimId:f.claim,draftId:f.draft.id,templateVersion:1,claimVersion:1,state:'committed',documentId:created.json().id});assert.equal(proof.headers['cache-control'],'private, no-store');assert.deepEqual((await artifactIntent(f,key,{cancel:true})).json(),proof.json());assert.deepEqual(await f.facts(),before);
});

test('artifact fence is idempotent, version-bound, minimal and preserves the original reviewed reference after source change',async t=>{
 const f=await setup(t),key=randomUUID(),fenced=await artifactIntent(f,key,{cancel:true});assert.equal(fenced.statusCode,200,fenced.body);
 await f.sdk.update(f.draft.id,1,{status:'archived'},randomUUID());await admin.query('UPDATE claims SET version=2 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim]);const before=await f.facts();
 assert.deepEqual((await artifactIntent(f,key)).json(),fenced.json());assert.deepEqual((await artifactIntent(f,key,{cancel:true})).json(),fenced.json());assert.equal((await artifactIntent(f,key,{templateVersion:2})).statusCode,409);assert.equal((await artifactIntent(f,key,{claimVersion:2,cancel:true})).statusCode,409);assert.deepEqual(await f.facts(),before);
 const row=before.claim_template_artifact_cancellations[0].row;assert.deepEqual(Object.keys(row).sort(),['id','agency_id','actor_id','key_hash','claim_id','template_id','expected_template_version','expected_claim_version','created_at'].sort());assert.equal(before.audit_events.filter(v=>v.row.event_type==='document.template_artifact.creation_intent_cancelled').length,1);assert.deepEqual(before.audit_events.find(v=>v.row.event_type==='document.template_artifact.creation_intent_cancelled').row.changes,{});
});
test('legacy artifact lookup is minimal and cannot fence before exact authorized replay promotes it',async t=>{
 const f=await setup(t),key=randomUUID(),r=await f.generate({},key);assert.equal(r.statusCode,201,r.body);await admin.query('DELETE FROM claim_template_artifact_receipts WHERE agency_id=$1',[f.h.agency]);await admin.query("UPDATE idempotency_records SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 const before=await f.facts(),legacy=await artifactIntent(f,key,{claimVersion:null});assert.equal(legacy.statusCode,200,legacy.body);assert.equal(legacy.json().state,'legacy');assert.equal(legacy.json().documentId,null);assert.equal((await artifactIntent(f,key,{cancel:true,claimVersion:null})).statusCode,409);assert.deepEqual(await f.facts(),before);
 assert.equal((await f.generate({},key)).json().id,r.json().id);assert.equal((await artifactIntent(f,key,{claimVersion:null})).json().state,'committed');assert.equal((await artifactIntent(f,key)).statusCode,409);
});
test('artifact outcomes enforce current capabilities and Claim scope without leaking a committed document',async t=>{
 const f=await setup(t,{role:'adjuster-a'}),key=randomUUID(),r=await f.generate({claimVersion:1},key);assert.equal(r.statusCode,201,r.body);
 for(const missing of['claims.read','documents.read','documents.write','documents.templates.manage']){await admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency,['claims.read','documents.read','documents.write','documents.templates.manage'].filter(v=>v!==missing)]);assert.equal((await artifactIntent(f,key)).statusCode,403);assert.equal((await artifactIntent(f,key,{cancel:true})).statusCode,403)}
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);await admin.query('UPDATE claims SET created_by=$3 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim,f.h.actors['admin-a'].id]);assert.equal((await artifactIntent(f,key)).statusCode,404);assert.equal((await artifactIntent(f,key,{cancel:true})).statusCode,404);assert.equal((await f.facts()).claim_template_artifact_cancellations.length,0);
});
test('missing committed artifact source returns a minimal terminal proof without a future fence',async t=>{
 const f=await setup(t),key=randomUUID(),r=await f.generate({claimVersion:1},key);assert.equal(r.statusCode,201,r.body);await admin.query('DELETE FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,r.json().id]);const before=await f.facts();for(const cancel of[false,true]){const proof=await artifactIntent(f,key,{cancel});assert.equal(proof.statusCode,200,proof.body);assert.deepEqual(proof.json(),{claimId:f.claim,draftId:f.draft.id,templateVersion:1,claimVersion:1,state:'committed_unavailable',documentId:null})}assert.equal((await f.generate({claimVersion:1},key)).statusCode,404);assert.deepEqual(await f.facts(),before);
});
async function observeNonceWait(){for(let n=0;n<200;n++){if(Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock%'")).rows[0].n)>0)return;await new Promise(r=>setTimeout(r,5))}throw Error('Expected concurrent nonce wait')}
test('creation winning the nonce lock causes concurrent fence to return committed without undoing its document',async t=>{
 const f=await setup(t),key=randomUUID(),held=f.h.hold('INSERT INTO claim_template_artifact_receipts'),creating=f.generate({claimVersion:1},key);await Promise.race([held.ready,creating.then(r=>{throw Error('Receipt query not reached '+r.body)})]);const fencing=artifactIntent(f,key,{cancel:true});try{await observeNonceWait()}finally{held.release()}
 const [made,fence]=await Promise.all([creating,fencing]);assert.equal(made.statusCode,201,made.body);assert.equal(fence.statusCode,200,fence.body);assert.equal(fence.json().state,'committed');assert.equal(fence.json().documentId,made.json().id);assert.equal((await f.facts()).claim_template_artifact_cancellations.length,0);
});
test('fence winning the nonce lock rejects a concurrent late original POST before any Document or file',async t=>{
 const f=await setup(t),key=randomUUID(),held=f.h.hold('INSERT INTO claim_template_artifact_cancellations'),fencing=artifactIntent(f,key,{cancel:true});await Promise.race([held.ready,fencing.then(r=>{throw Error('Fence query not reached '+r.body)})]);const creating=f.generate({claimVersion:1},key);try{await observeNonceWait()}finally{held.release()}
 const [fence,made]=await Promise.all([fencing,creating]);assert.equal(fence.statusCode,200,fence.body);assert.equal(fence.json().state,'cancelled');assert.equal(made.statusCode,409,made.body);const facts=await f.facts();assert.equal(facts.documents.length,0);assert.equal(facts.claim_template_artifact_receipts.length,0);assert.equal(facts.claim_template_artifact_cancellations.length,1);
});
test('fence audit failure rolls back the fence and does not spend the original creation key',async t=>{
 const f=await setup(t),key=randomUUID(),before=await f.facts();await admin.query(`ALTER TABLE audit_events ADD CONSTRAINT t2112_reject_fence CHECK(agency_id<>'${f.h.agency}'::uuid OR event_type<>'document.template_artifact.creation_intent_cancelled') NOT VALID`);
 try{const r=await artifactIntent(f,key,{cancel:true});assert.equal(r.statusCode,422,r.body);assert.deepEqual(await f.facts(),before)}finally{await admin.query('ALTER TABLE audit_events DROP CONSTRAINT t2112_reject_fence')}
 assert.equal((await f.generate({claimVersion:1},key)).statusCode,201);
});
test('real reviewed SDK resolves ACK loss after purge and adopts the same artifact after clean scanner transition',async t=>{
 const f=await setup(t),c={claimId:f.claim,draftId:f.draft.id,templateVersion:1,claimVersion:1,key:randomUUID()};f.setFault('after');await assert.rejects(f.sdk.generateReviewedClaimDocument(c),/ACK lost/);await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);
 const proof=await f.sdk.claimArtifactIntent(c);assert.equal(proof.state,'committed');const before=await f.facts(),replay=await f.sdk.generateReviewedClaimDocument(c);assert.equal(replay.id,proof.documentId);assert.deepEqual(await f.facts(),before);assert(Object.isFrozen(replay.templateSource));
 await admin.query("UPDATE documents SET status='available_internal',scan_status='clean',content_version=2 WHERE agency_id=$1 AND id=$2",[f.h.agency,proof.documentId]);const clean=await f.sdk.generateReviewedClaimDocument(c);assert.equal(clean.status,'available_internal');assert.equal(clean.scanStatus,'clean');assert.equal(clean.id,proof.documentId);assert.equal(clean.version,2);assert.equal((await f.sdk.cancelClaimArtifactIntent(c)).state,'committed');assert.equal((await f.facts()).claim_template_artifact_cancellations.length,0);
});
test('real reviewed SDK before-upstream failure stays unknown until explicit fence, never auto-replaying creation',async t=>{
 const f=await setup(t),c={claimId:f.claim,draftId:f.draft.id,templateVersion:1,claimVersion:1,key:randomUUID()};f.setFault('before');await assert.rejects(f.sdk.generateReviewedClaimDocument(c),/before upstream/);assert.equal((await f.sdk.claimArtifactIntent(c)).state,'unknown');assert.equal((await f.facts()).documents.length,0);assert.equal((await f.sdk.cancelClaimArtifactIntent(c)).state,'cancelled');await assert.rejects(f.sdk.generateReviewedClaimDocument(c),e=>e.status===409);assert.equal((await f.facts()).documents.length,0);
});

async function observeArtifactDenials(f,expected){for(let n=0;n<200;n++){const rows=(await admin.query("SELECT changes FROM audit_events WHERE agency_id=$1 AND event_type='authorization.denied' ORDER BY occurred_at",[f.h.agency])).rows;if(rows.length===expected)return rows;await new Promise(r=>setTimeout(r,5))}throw Error('Expected authorization denial audits '+expected)}
test('artifact future fences enforce actor-agency RLS and least privileges, including legacy NULL reference',async t=>{
 const f=await setup(t),key=randomUUID(),r=await artifactIntent(f,key,{cancel:true,claimVersion:null});assert.equal(r.statusCode,200,r.body);assert.equal((await f.generate({},key)).statusCode,409);const db=await pool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,f.h.actors['admin-a'].id]);assert.equal((await db.query('SELECT * FROM claim_template_artifact_cancellations')).rowCount,1);for(const values of[[f.h.agency,f.h.actors['adjuster-a'].id],[randomUUID(),f.h.actors['admin-a'].id]]){await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",values);assert.equal((await db.query('SELECT * FROM claim_template_artifact_cancellations')).rowCount,0)}await db.query('ROLLBACK');for(const sql of['UPDATE claim_template_artifact_cancellations SET expected_template_version=2','DELETE FROM claim_template_artifact_cancellations'])await assert.rejects(db.query(sql),e=>e.code==='42501')}finally{await db.query('ROLLBACK');db.release()}
 assert.deepEqual((await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_template_artifact_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
});
test('invalid artifact intent versions, nonce and extra payload are rejected before a fence exists',async t=>{
 const f=await setup(t),before=await f.facts(),url=artifactIntentUrl(f),key=randomUUID();for(const payload of[{templateVersion:0},{templateVersion:2147483648},{templateVersion:1,claimVersion:0},{templateVersion:1,claimVersion:''},{templateVersion:1,claimVersion:false},{templateVersion:1,claimVersion:'1'},{templateVersion:'1'},{templateVersion:1,content:'private'}]){const r=await f.h.app.inject({method:'POST',url:url+'/cancel',headers:{'idempotency-key':key},payload});assert.equal(r.statusCode,400,JSON.stringify({payload,body:r.body}))}for(const headers of[{}, {'idempotency-key':'short'}])assert.equal((await f.h.app.inject({method:'GET',url:url+'?templateVersion=1',headers})).statusCode,400);assert.deepEqual(await f.facts(),before);
});

test('erased Document receipt is terminal after snapshot purge but foreign actor and legacy cannot inherit proof',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);
 await admin.query('DELETE FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,created.json().id]);await admin.query('DELETE FROM documents WHERE agency_id=$1 AND id=$2',[f.h.agency,created.json().id]);
 const legacy=await artifactIntent(f,key);assert.equal(legacy.json().state,'committed_unavailable');await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);const before=await f.facts(),files=await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true});
 for(const cancel of[false,true]){const r=await artifactIntent(f,key,{cancel});assert.equal(r.statusCode,200,r.body);assert.deepEqual(r.json(),legacy.json());assert.equal(r.headers['cache-control'],'private, no-store')}
 assert.equal((await f.generate({claimVersion:1},key)).statusCode,404);assert.deepEqual(await f.facts(),before);assert.deepEqual(await readdir(process.env.OCS_LOCAL_DOCUMENT_ROOT,{recursive:true}),files);
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','documents.read','documents.write','documents.templates.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);await admin.query('UPDATE claims SET created_by=$3 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.claim,f.h.actors['adjuster-a'].id]);f.h.setActor(f.h.actors['adjuster-a']);const foreign=await artifactIntent(f,key);assert.equal(foreign.statusCode,200,foreign.body);assert.equal(foreign.json().state,'unknown');assert.equal(foreign.json().documentId,null);
});
test('unavailable outcome never converts classification denial or Document reparenting to success',async t=>{
 const f=await setup(t,{role:'adjuster-a'}),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);
 await admin.query('DELETE FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,created.json().id]);
 await admin.query("UPDATE documents SET classification='restricted' WHERE agency_id=$1 AND id=$2",[f.h.agency,created.json().id]);for(const cancel of[false,true])assert.equal((await artifactIntent(f,key,{cancel})).statusCode,404);
 await admin.query("UPDATE documents SET classification='internal',claim_id=$3 WHERE agency_id=$1 AND id=$2",[f.h.agency,created.json().id,(await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) SELECT $3,agency_id,client_id,property_id,'T2114 reparented',loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by FROM claims WHERE agency_id=$1 AND id=$2 RETURNING id",[f.h.agency,f.claim,randomUUID()])).rows[0].id]);for(const cancel of[false,true])assert.equal((await artifactIntent(f,key,{cancel})).statusCode,404);
 assert.equal((await f.facts()).claim_template_artifact_cancellations.length,0);await admin.query('UPDATE documents SET claim_id=$3 WHERE agency_id=$1 AND id=$2',[f.h.agency,created.json().id,f.claim]);await admin.query("UPDATE clients SET status='deleted' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.client]);for(const cancel of[false,true])assert.equal((await artifactIntent(f,key,{cancel})).statusCode,404);
});
test('missing legacy source has no terminal proof without own durable receipt',async t=>{
 const f=await setup(t),key=randomUUID(),created=await f.generate({claimVersion:1},key);assert.equal(created.statusCode,201,created.body);await admin.query('DELETE FROM claim_template_artifact_receipts WHERE agency_id=$1',[f.h.agency]);await admin.query('DELETE FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,created.json().id]);const before=await f.facts();for(const cancel of[false,true])assert.equal((await artifactIntent(f,key,{cancel})).statusCode,404);assert.deepEqual(await f.facts(),before);
});
