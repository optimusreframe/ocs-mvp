import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { createTemplateSourceProfileWorker } from '../documents/template-source-profile-worker.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, appendFile } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import { Pool } from 'pg';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { syntheticPdfForm, syntheticMappings, syntheticContext } from './pdf-template-form-fixture.js';
import { createTemplateSourceBindingRepository } from '../documents/template-source-bindings.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { runPdfTemplateFormOperation } from '../documents/pdf-template-form-isolated.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { assertOcsTestDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
const actorId='00000000-0000-4000-8000-000000000018';
async function setup(t,{av='clean',sourceBytes,profile='accepted'}={}){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['admin-a'],draftId=randomUUID();
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2121 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draftId,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-template-source-bind-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const storage=createLocalPrivateStorageAdapter({root}),repository=createTemplateSourceAssetRepository({pool,privateStorageAdapter:storage});
 const bytes=sourceBytes??(await syntheticPdfForm()).bytes;const asset=await repository.register(actor,{draftId,templateVersion:1,key:randomUUID(),bytes});
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;
 await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',[h.agency,login,actorId]);
 async function tx(fn,rolePool=scanner,agency=h.agency){const db=await rolePool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,actorId]);const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
 if(av!=='pending')await tx(async db=>{const l=(await db.query('SELECT * FROM app_lease_template_source_scan($1,$2,30)',[h.agency,asset.id])).rows[0];await db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,1,$4,$5)',[h.agency,asset.id,l.lease_token,asset.sha256,av]);});
 const lease=()=>tx(async db=>(await db.query('SELECT * FROM app_lease_template_source_profile($1,$2,30)',[h.agency,asset.id])).rows[0]);
 const finish=(l,inventory,outcome='accepted',over={})=>tx(async db=>(await db.query('SELECT * FROM app_finish_template_source_profile($1,$2,$3,$4,$5,$6,$7)',[h.agency,asset.id,over.token??l.lease_token,over.version??asset.version,over.sha??asset.sha256,outcome,inventory])).rows[0]);
 const rows=async(table)=>(await admin.query('SELECT * FROM '+table+' WHERE agency_id=$1 AND '+(table==='document_template_source_assets'?'id':'asset_id')+'=$2',[h.agency,asset.id])).rows;
 const inspect=()=>runPdfTemplateFormOperation('inspect',{bytes,source:{id:asset.id,version:asset.version,sha256:asset.sha256}});
 if(av==='clean'&&profile!=='pending'){
  const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:storage,agencyId:h.agency,assetId:asset.id,...(profile==='rejected'?{inspect:async()=>{throw Object.assign(Error('Synthetic unsupported profile'),{code:'PDF_TEMPLATE_UNSUPPORTED'});}}:{})});
  assert.equal((await worker.processOne()).status,profile);
 }
 const ref={draftId,templateVersion:1,assetId:asset.id,sourceTemplateVersion:asset.templateVersion,sourceVersion:asset.version,sha256:asset.sha256,rendererProfile:asset.rendererProfile,inspectorVersion:'acroform-inspector-v1'};
 const review=(input=ref,who=actor)=>repository.readInventory(who,input);
 const load=(reference,who=actor)=>repository.loadForRendering(who,reference);

 return{h,actor,asset,bytes,root,storage,repository,tx,lease,finish,rows,login,inspect,ref,review,load,bindings:createTemplateSourceBindingRepository({pool,privateStorageAdapter:storage})};
}
test('source binding commits versioned immutable configuration and loads exact real PDF plus mappings',async t=>{
 const f=await setup(t),reviewed=await f.review(),key=randomUUID(),command={key,reference:reviewed.reference,mappings:syntheticMappings()};
 const result=await f.bindings.bind(f.actor,command);assert.equal(result.state,'committed');assert.equal(result.binding.templateVersion,2);assert.equal(result.binding.reference.templateVersion,2);assert.equal(result.binding.reference.sourceTemplateVersion,1);
 const ref={draftId:f.asset.draftId,templateVersion:2,bindingId:result.binding.id,bindingSha256:result.binding.bindingSha256};
 const loaded=await f.bindings.load(f.actor,ref);assert.deepEqual(loaded.bytes,Buffer.from(f.bytes));assert.deepEqual(loaded.binding.fieldMappings,syntheticMappings());
 const output=await runPdfTemplateFormOperation('fill',{bytes:loaded.bytes,source:loaded.inventory.source,mappings:loaded.binding.fieldMappings,context:syntheticContext()});const pdf=await PDFDocument.load(output.bytes);assert.equal(pdf.getForm().getTextField('Claim Number').getText(),syntheticContext().claim.number);loaded.bytes.fill(0);output.bytes.fill(0);
 assert.deepEqual(await f.bindings.bind(f.actor,command),result);assert.deepEqual(await f.bindings.lookup(f.actor,{key,draftId:f.asset.draftId,templateVersion:1}),{state:'committed',bindingId:result.binding.id,templateVersion:2,bindingSha256:result.binding.bindingSha256});
});

test('mapping validates actual accepted fields, required targets and allowlisted variables before persistence',async t=>{
 const f=await setup(t),review=await f.review();
 for(const map of [[],[{pdfField:'Not in PDF',sourceField:'claim.number'}],syntheticMappings().slice(1),[...syntheticMappings(),syntheticMappings()[0]],[{pdfField:'Client Name',sourceField:'client.secret'}]])await assert.rejects(f.bindings.bind(f.actor,{key:randomUUID(),reference:review.reference,mappings:map}),e=>['SOURCE_BINDING_MAPPING'].includes(e.code));
 const bad=syntheticMappings();bad[0].value='forbidden arbitrary value';await assert.rejects(f.bindings.bind(f.actor,{key:randomUUID(),reference:review.reference,mappings:bad}),e=>e.code==='SOURCE_BINDING_INPUT');
 assert.equal(Number((await admin.query('SELECT count(*) n FROM template_source_bindings WHERE agency_id=$1',[f.h.agency])).rows[0].n),0);assert.equal((await admin.query('SELECT version FROM agency_document_template_drafts WHERE agency_id=$1',[f.h.agency])).rows[0].version,1);
});

test('owned nonce outcome and cancellation fence are minimal, read-only or exactly-once and stop a late bind',async t=>{
 const f=await setup(t),ref={key:randomUUID(),draftId:f.asset.draftId,templateVersion:1},review=await f.review();assert.deepEqual(await f.bindings.lookup(f.actor,ref),{state:'unknown'});
 assert.deepEqual(await f.bindings.cancel(f.actor,ref),{state:'cancelled'});assert.deepEqual(await f.bindings.cancel(f.actor,ref),{state:'cancelled'});
 await assert.rejects(f.bindings.bind(f.actor,{key:ref.key,reference:review.reference,mappings:syntheticMappings()}),e=>e.code==='SOURCE_BINDING_CANCELLED');await assert.rejects(f.bindings.lookup(f.actor,{...ref,templateVersion:2}),e=>e.code==='SOURCE_BINDING_CONFLICT');
 assert.equal(Number((await admin.query("SELECT count(*) n FROM audit_events WHERE agency_id=$1 AND event_type='agency.document_template_source.binding_cancelled'",[f.h.agency])).rows[0].n),1);
 const other=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,other.role,['documents.read','documents.write','documents.templates.manage']]);assert.deepEqual(await f.bindings.lookup(other,ref),{state:'unknown'});
});

test('same nonce exact replay does not reload unavailable source, mutate version or accept a changed mapping',async t=>{
 const f=await setup(t),reference=(await f.review()).reference,command={key:randomUUID(),reference,mappings:syntheticMappings()},first=await f.bindings.bind(f.actor,command);
 const file=path.join(f.root,(await f.rows('document_template_source_assets'))[0].storage_key);await rm(file);assert.deepEqual(await f.bindings.bind(f.actor,command),first);
 const changed=syntheticMappings();changed[0].sourceField='agency.name';await assert.rejects(f.bindings.bind(f.actor,{...command,mappings:changed}),e=>e.code==='SOURCE_BINDING_CONFLICT');
 const target={draftId:f.asset.draftId,templateVersion:2,bindingId:first.binding.id,bindingSha256:first.binding.bindingSha256};await assert.rejects(f.bindings.load(f.actor,target),e=>e.code==='SOURCE_BINDING_UNAVAILABLE');
 assert.equal((await admin.query('SELECT version FROM agency_document_template_drafts WHERE agency_id=$1',[f.h.agency])).rows[0].version,2);assert.equal((await f.bindings.cancel(f.actor,{key:command.key,draftId:f.asset.draftId,templateVersion:1})).state,'committed');
});

test('compare-and-swap allows one of concurrent different-nonce bindings and history cannot be rewritten',async t=>{
 const f=await setup(t),reference=(await f.review()).reference,results=await Promise.allSettled([1,2].map(()=>f.bindings.bind(f.actor,{key:randomUUID(),reference,mappings:syntheticMappings()})));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'SOURCE_BINDING_STALE');
 for(const table of ['template_source_bindings','template_source_binding_intents'])await assert.rejects(admin.query('DELETE FROM '+table+' WHERE agency_id=$1',[f.h.agency]),e=>e.code==='23514');
 await assert.rejects(admin.query("UPDATE agency_document_template_drafts SET render_mode='text-v1',source_binding_id=NULL WHERE agency_id=$1",[f.h.agency]),e=>e.code==='42501');
 await assert.rejects(admin.query("UPDATE agency_document_template_drafts SET field_mappings='[]' WHERE agency_id=$1",[f.h.agency]),e=>e.code==='23514');
});

test('current capabilities and scoped references gate bind/load/outcome; missing evidence and bytes cannot bind',async t=>{
 for(const missing of ['documents.read','documents.write','documents.templates.manage']){
  const f=await setup(t),actor=f.h.actors['adjuster-a'],reference=(await f.review()).reference;await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['documents.read','documents.write','documents.templates.manage'].filter(c=>c!==missing)]);
  const command={key:randomUUID(),reference,mappings:syntheticMappings()};await assert.rejects(f.bindings.bind(actor,command),e=>e.code==='SOURCE_BINDING_DENIED');await assert.rejects(f.bindings.lookup(actor,{key:command.key,draftId:f.asset.draftId,templateVersion:1}),e=>e.code==='SOURCE_BINDING_DENIED');
 }
 const f=await setup(t),reference=(await f.review()).reference;
 for(const over of [{inventorySha256:'a'.repeat(64)},{sourceVersion:2}])await assert.rejects(f.bindings.bind(f.actor,{key:randomUUID(),reference:{...reference,...over},mappings:syntheticMappings()}),e=>e.code==='SOURCE_BINDING_STALE');
 const other=await setup(t);await assert.rejects(other.bindings.bind(other.actor,{key:randomUUID(),reference,mappings:syntheticMappings()}),e=>e.code==='SOURCE_BINDING_NOT_FOUND');
 await appendFile(path.join(f.root,(await f.rows('document_template_source_assets'))[0].storage_key),'Synthetic damage');await assert.rejects(f.bindings.bind(f.actor,{key:randomUUID(),reference,mappings:syntheticMappings()}),e=>e.code==='SOURCE_BINDING_UNAVAILABLE');
 const pending=await setup(t,{profile:'pending'});await assert.rejects(pending.bindings.bind(pending.actor,{key:randomUUID(),reference:{...pending.ref,inventorySha256:'a'.repeat(64)},mappings:syntheticMappings()}),e=>e.code==='SOURCE_BINDING_NOT_CLEAN');
});

test('binding load pins current pointer, version and binding hash, while rebind creates a new immutable version',async t=>{
 const f=await setup(t),first=await f.bindings.bind(f.actor,{key:randomUUID(),reference:(await f.review()).reference,mappings:syntheticMappings()}),target={draftId:f.asset.draftId,templateVersion:2,bindingId:first.binding.id,bindingSha256:first.binding.bindingSha256};
 for(const over of [{bindingSha256:'a'.repeat(64)},{bindingId:randomUUID()},{templateVersion:3}])await assert.rejects(f.bindings.load(f.actor,{...target,...over}),e=>e.code==='SOURCE_BINDING_STALE');
 const review=await f.repository.readInventory(f.actor,{...f.ref,templateVersion:2});const next=await f.bindings.bind(f.actor,{key:randomUUID(),reference:review.reference,mappings:syntheticMappings()});assert.equal(next.binding.templateVersion,3);assert.notEqual(next.binding.id,first.binding.id);assert.equal(next.binding.reference.sourceTemplateVersion,1);await assert.rejects(f.bindings.load(f.actor,target),e=>e.code==='SOURCE_BINDING_STALE');
});

test('lost binding commit acknowledgement recovers committed receipt exactly once; callback failure rolls back all rows',async t=>{
 for(const mode of ['commit','before']){
  const f=await setup(t),reference=(await f.review()).reference,command={key:randomUUID(),reference,mappings:syntheticMappings()};let fired=false;
  const controlled={async connect(){const db=await pool.connect();return{async query(...args){const result=await db.query(...args);if(!fired&&(mode==='commit'&&args[0]==='COMMIT'||mode==='before'&&args[0].startsWith('SELECT app_bind_template_source'))){fired=true;throw Error('Synthetic transaction fault');}return result;},release:flag=>db.release(flag)};}};
  const repo=createTemplateSourceBindingRepository({pool:controlled,privateStorageAdapter:f.storage});await assert.rejects(repo.bind(f.actor,command),e=>e.code===(mode==='commit'?'SOURCE_BINDING_COMMIT_UNCERTAIN':'SOURCE_BINDING_FAILED'));
  const result=await f.bindings.lookup(f.actor,{key:command.key,draftId:f.asset.draftId,templateVersion:1});assert.equal(result.state,mode==='commit'?'committed':'unknown');
  const replay=await f.bindings.bind(f.actor,command);assert.equal(replay.state,'committed');assert.equal(Number((await admin.query("SELECT count(*) n FROM audit_events WHERE agency_id=$1 AND event_type='agency.document_template_source.bound'",[f.h.agency])).rows[0].n),1);
 }
});

test('cancel waits on an in-flight binding nonce and cannot overwrite its committed outcome',async t=>{
 const f=await setup(t),command={key:randomUUID(),reference:(await f.review()).reference,mappings:syntheticMappings()};let entered,release;const ready=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const repo=createTemplateSourceBindingRepository({pool,privateStorageAdapter:{...f.storage,async read(input){const bytes=await f.storage.read(input);entered();await wait;return bytes;}}});
 const writing=repo.bind(f.actor,command);await ready;const cancellation=f.bindings.cancel(f.actor,{key:command.key,draftId:f.asset.draftId,templateVersion:1});let blocked=false;
 try{for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT app_template_binding_outcome%'")).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}assert(blocked);}finally{release();}
 const committed=await writing;assert.equal((await cancellation).bindingId,committed.binding.id);
});

test('raw SQL mapping guard and table privileges prevent unreviewed app/scanner writes',async t=>{
 const f=await setup(t),reference=(await f.review()).reference;
 for(const role of ['ocs_app','ocs_scanner'])for(const table of ['template_source_bindings','template_source_binding_intents'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await admin.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,table,privilege])).rows[0].allowed,false);
 const db=await pool.connect();try{
  await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,f.actor.id]);
  const result=(await db.query("SELECT app_bind_template_source($1,$2,repeat('a',64),$3,$4) outcome",[f.actor.membershipId,f.actor.role,JSON.stringify(reference),'[]'])).rows[0].outcome;assert.equal(result.state,'invalid_mapping');await db.query('ROLLBACK');
 }finally{db.release();}
});

test('source-bound templates refuse legacy preview/generate/Claim text fallback and allow archival',async t=>{
 const f=await setup(t),bound=await f.bindings.bind(f.actor,{key:randomUUID(),reference:(await f.review()).reference,mappings:syntheticMappings()}),base='/v1/agency/document-template-drafts/'+f.asset.draftId;
 for(const suffix of ['/preview','/generate-demo-pdf']){const result=await f.h.request('POST',base+suffix,{who:'admin-a',headers:{'if-match':'"2"'},payload:{}});assert.equal(result.r.statusCode,409,result.r.body);}
 const patch=await f.h.request('PATCH',base,{who:'admin-a',headers:{'if-match':'"2"','idempotency-key':randomUUID()},payload:{content:'Synthetic attempted downgrade'}});assert.equal(patch.r.statusCode,409,patch.r.body);
 const client=randomUUID(),property=randomUUID(),workflow=randomUUID(),claim=randomUUID();
 await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'T2121 Synthetic Client','active',$3)",[client,f.h.agency,f.actor.id]);await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'100 Synthetic Way','Orlando','FL','32801','active')",[property,f.h.agency,client]);await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflow,f.h.agency]);await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'water','2026-11-15','FL','intake','open',$6,1,$7)",[claim,f.h.agency,client,property,'T2121-'+claim,workflow,f.actor.id]);
 const generated=await f.h.request('POST',`/v1/claims/${claim}/document-template-artifacts/${f.asset.draftId}`,{who:'admin-a',headers:{'if-match':'"2"','idempotency-key':randomUUID()},payload:{claimVersion:1}});assert.equal(generated.r.statusCode,409,generated.r.body);assert.equal(Number((await admin.query('SELECT count(*) n FROM documents WHERE agency_id=$1',[f.h.agency])).rows[0].n),0);
 const archived=await f.h.request('PATCH',base,{who:'admin-a',headers:{'if-match':'"2"','idempotency-key':randomUUID()},payload:{status:'archived'}});assert.equal(archived.r.statusCode,200,archived.r.body);assert.equal(archived.body.version,3);await assert.rejects(f.bindings.load(f.actor,{draftId:f.asset.draftId,templateVersion:2,bindingId:bound.binding.id,bindingSha256:bound.binding.bindingSha256}),e=>e.code==='SOURCE_BINDING_STALE');
});

test('bound loader revokes each current capability and never trusts claimed cached access',async t=>{
 for(const missing of ['documents.read','documents.write','documents.templates.manage']){
  const f=await setup(t),bound=(await f.bindings.bind(f.actor,{key:randomUUID(),reference:(await f.review()).reference,mappings:syntheticMappings()})).binding,a=f.h.actors['adjuster-a'],ref={draftId:f.asset.draftId,templateVersion:2,bindingId:bound.id,bindingSha256:bound.bindingSha256};
  await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,a.role,['documents.read','documents.write','documents.templates.manage']]);(await f.bindings.load(a,ref)).bytes.fill(0);
  await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,a.role,['documents.read','documents.write','documents.templates.manage'].filter(c=>c!==missing)]);await assert.rejects(f.bindings.load({...a,capabilities:['documents.read','documents.write','documents.templates.manage']},ref),e=>e.code==='SOURCE_BINDING_DENIED');
 }
});

test('binding write holds current authority through publication and revocation waits for its commit',async t=>{
 const f=await setup(t),actor=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['documents.read','documents.write','documents.templates.manage']]);const command={key:randomUUID(),reference:(await f.review(f.ref,actor)).reference,mappings:syntheticMappings()};let entered,release;const ready=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const repo=createTemplateSourceBindingRepository({pool,privateStorageAdapter:{...f.storage,async read(input){const bytes=await f.storage.read(input);entered();await wait;return bytes;}}});const writing=repo.bind(actor,command);await ready;
 const sql="UPDATE agency_role_capabilities SET capabilities=ARRAY[]::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",revoke=admin.query(sql,[f.h.agency]);let blocked=false;
 try{for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query=$1",[sql])).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}assert(blocked);}finally{release();}
 assert.equal((await writing).state,'committed');await revoke;await assert.rejects(repo.lookup(actor,{key:command.key,draftId:f.asset.draftId,templateVersion:1}),e=>e.code==='SOURCE_BINDING_DENIED');
});

test('bound loader clears private buffer on uncertain read transaction without changing committed binding',async t=>{
 const f=await setup(t),binding=(await f.bindings.bind(f.actor,{key:randomUUID(),reference:(await f.review()).reference,mappings:syntheticMappings()})).binding;let captured;
 const controlled={async connect(){const db=await pool.connect();return{async query(...args){const result=await db.query(...args);if(args[0]==='COMMIT')throw Error('Synthetic bound-loader lost read acknowledgement');return result;},release:flag=>db.release(flag)};}};
 const repo=createTemplateSourceBindingRepository({pool:controlled,privateStorageAdapter:{...f.storage,async read(input){captured=await f.storage.read(input);return captured;}}});await assert.rejects(repo.load(f.actor,{draftId:f.asset.draftId,templateVersion:2,bindingId:binding.id,bindingSha256:binding.bindingSha256}),e=>e.code==='SOURCE_BINDING_COMMIT_UNCERTAIN');assert(captured.every(v=>v===0));
});
