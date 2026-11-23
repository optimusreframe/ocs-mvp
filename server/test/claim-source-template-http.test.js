import { buildApp } from '../app.js';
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
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2122 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draftId,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-claim-source-render-'));t.after(()=>rm(root,{recursive:true,force:true}));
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
async function claimSetup(t,options={}){
 const f=await setup(t,options),binding=(await f.bindings.bind(f.actor,{key:randomUUID(),reference:(await f.review()).reference,mappings:options.mappings??syntheticMappings()})).binding;
 const client=randomUUID(),property=randomUUID(),workflow=randomUUID(),claim=randomUUID();
 await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'T2122 Synthetic Client','active',$3)",[client,f.h.agency,f.actor.id]);await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'100 Synthetic Way','Orlando','FL','32801','active')",[property,f.h.agency,client]);await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions) VALUES($1,$2,1,'published','intake','[{"key":"intake"}]','[]')`,[workflow,f.h.agency]);await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,claim_number,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by) VALUES($1,$2,$3,$4,$5,'water','2026-11-15','FL','intake','open',$6,1,$7)",[claim,f.h.agency,client,property,'T2122-'+claim,workflow,f.actor.id]);
 let actor=f.actor,fault=null,hold=null;const calls={reads:0,writes:0,removes:0};
 const observedPool={async connect(){const db=await pool.connect();let affected=false;return{async query(...args){const sql=args[0];if(typeof sql==='string'&&sql.startsWith('INSERT INTO documents('))affected=true;const result=await db.query(...args);if(affected&&fault&&(fault==='commit'&&sql==='COMMIT'||fault==='before'&&typeof sql==='string'&&sql.startsWith('INSERT INTO document_template_artifact_sources'))){fault=null;throw Error('Synthetic source artifact transaction fault');}return result;},release:flag=>db.release(flag)};}};
 const storage={...f.storage,async read(input){calls.reads++;const bytes=await f.storage.read(input);if(hold){const waiting=hold;hold=null;waiting.entered();await waiting.promise;}return bytes;},async write(input){calls.writes++;return f.storage.write(input);},async remove(input){calls.removes++;return f.storage.remove(input);}};
 const app=await buildApp({pool:observedPool,resolveActor:()=>actor,privateStorageAdapter:storage,globalRateLimitMax:10000});t.after(()=>app.close());const url=`/v1/claims/${claim}/document-template-artifacts/${f.asset.draftId}`,body={claimVersion:1,sourceBindingId:binding.id,sourceBindingSha256:binding.bindingSha256},key=randomUUID();
 const reviewSource=(payload=body)=>app.inject({method:'POST',url:url+'/source-review',headers:{'if-match':'"2"'},payload});
 const generate=(review,payload={})=>app.inject({method:'POST',url,headers:{'if-match':'"2"','idempotency-key':key},payload:{...body,sourceReviewSha256:review.sourceReviewSha256,...payload}});
 return{...f,binding,client,claim,app,url,body,key,reviewSource,generate,calls,setFault:value=>fault=value,setActor:value=>actor=value,holdRead(){let entered,release;const ready=new Promise(r=>entered=r),promise=new Promise(r=>release=r);hold={entered,promise};return{ready,release};}};
}
test('Claim source review is read-only and real AcroForm generation seals exact provenance in quarantine',async t=>{
 const f=await claimSetup(t),review=await f.reviewSource();assert.equal(review.statusCode,200,review.body);assert.equal(review.headers['cache-control'],'private, no-store');const reviewed=review.json();assert.equal(reviewed.pages,2);assert.equal(reviewed.mappedFields[0].value,'T2122 Synthetic Client');assert.equal(Number((await admin.query('SELECT count(*) n FROM documents WHERE agency_id=$1',[f.h.agency])).rows[0].n),0);
 const generated=await f.generate(reviewed);assert.equal(generated.statusCode,201,generated.body);const result=generated.json();assert.equal(result.status,'quarantined');assert.equal(result.scanStatus,'pending');assert.equal(result.templateSource.version,2);assert.equal(result.templateSource.claimVersion,1);
 const row=(await admin.query('SELECT * FROM documents WHERE agency_id=$1 AND id=$2',[f.h.agency,result.id])).rows[0],bytes=await f.storage.read({storageKey:row.storage_key,expectedSha256:row.content_sha256,expectedSize:Number(row.byte_size)}),pdf=await PDFDocument.load(bytes);assert.equal(pdf.getPageCount(),2);assert.equal(pdf.getForm().getTextField('Client Name').getText(),'T2122 Synthetic Client');assert.equal(pdf.getForm().getTextField('Claim Number').getText(),'T2122-'+f.claim);
 const provenance=(await admin.query('SELECT * FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,result.id])).rows[0];assert.equal(provenance.source_binding_id,f.binding.id);assert.equal(provenance.source_binding_sha256,f.binding.bindingSha256);assert.equal(provenance.source_review_sha256,reviewed.sourceReviewSha256);assert.deepEqual(provenance.template_snapshot.sourceBinding,f.binding);assert(!JSON.stringify(provenance.template_snapshot).includes('T2122 Synthetic Client'));
 assert.equal((await f.generate(reviewed)).json().id,result.id);
});

test('source review digest catches changed Client or agency values even without a Claim version change',async t=>{
 for(const kind of ['client','agency']){
  const mappings=syntheticMappings();if(kind==='agency')mappings[0].sourceField='agency.name';
  const f=await claimSetup(t,{mappings}),review=(await f.reviewSource()).json();
  if(kind==='client')await admin.query("UPDATE clients SET display_name='T2122 Changed Synthetic Client',version=version+1 WHERE agency_id=$1 AND id=$2",[f.h.agency,f.client]);
  else await admin.query("UPDATE agencies SET display_name='T2122 Changed Synthetic Agency' WHERE id=$1",[f.h.agency]);
  const result=await f.generate(review);assert.equal(result.statusCode,412,result.body);assert.equal(f.calls.writes,0);const next=await f.reviewSource();assert.equal(next.statusCode,200,next.body);assert.notEqual(next.json().sourceReviewSha256,review.sourceReviewSha256);assert.equal((await f.generate(next.json())).statusCode,201);
 }
});

test('source review and generation enforce each current capability and current Client field visibility',async t=>{
 for(const missing of ['claims.read','documents.read','documents.write','documents.templates.manage']){
  const f=await claimSetup(t),review=(await f.reviewSource()).json(),actor=f.h.actors['adjuster-a'];
  await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['claims.read','documents.read','documents.write','documents.templates.manage'].filter(v=>v!==missing)]);await admin.query("UPDATE agency_access_policies SET client_scope='agency_wide',claim_scope='agency_wide',client_contact_visibility='visible',version=version+1 WHERE agency_id=$1 AND role=$2",[f.h.agency,actor.role]);f.setActor(actor);
  assert.equal((await f.reviewSource()).statusCode,403);assert.equal((await f.generate(review)).statusCode,403);assert.equal(f.calls.writes,0);
 }
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),actor=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['claims.read','documents.read','documents.write','documents.templates.manage']]);await admin.query("UPDATE agency_access_policies SET client_scope='agency_wide',claim_scope='agency_wide',client_contact_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role=$2",[f.h.agency,actor.role]);f.setActor(actor);assert.equal((await f.reviewSource()).statusCode,422);assert.equal((await f.generate(review)).statusCode,422);assert.equal(f.calls.writes,0);
});

test('Claim CAS, binding hash, tenant scope and complete review references are required before private writes',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json();
 for(const change of [{sourceBindingSha256:'a'.repeat(64)},{claimVersion:2}]){const denied=await f.generate(review,change);assert.equal(denied.statusCode,412,denied.body);}
 for(const change of [{sourceReviewSha256:null},{sourceBindingId:null},{sourceBindingSha256:null},{sourceReviewSha256:'invalid'}])assert.equal((await f.generate(review,change)).statusCode,400);
 const noReview=await f.app.inject({method:'POST',url:f.url,headers:{'if-match':'"2"','idempotency-key':randomUUID()},payload:{claimVersion:1}});assert.equal(noReview.statusCode,409);
 const other=await setup(t);f.setActor(other.actor);assert.equal((await f.reviewSource()).statusCode,404);assert.equal(f.calls.writes,0);
});

test('source missing or changed after review fails closed without text fallback or generated rows',async t=>{
 for(const mode of ['missing','changed']){
  const f=await claimSetup(t),review=(await f.reviewSource()).json(),file=path.join(f.root,(await f.rows('document_template_source_assets'))[0].storage_key);
  if(mode==='missing')await rm(file);else await appendFile(file,'Synthetic tamper');const result=await f.generate(review);assert.equal(result.statusCode,409,result.body);assert.equal((await f.reviewSource()).statusCode,409);assert.equal(f.calls.writes,0);assert.equal(Number((await admin.query('SELECT count(*) n FROM documents WHERE agency_id=$1',[f.h.agency])).rows[0].n),0);
 }
});

test('unrepresentable or clipped Claim values are rejected by real isolated fill without any artifact',async t=>{
 for(const value of ['Synthetic 💥 unsupported value','W'.repeat(120)]){
  const f=await claimSetup(t);await admin.query('UPDATE clients SET display_name=$3,version=version+1 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.client,value]);const review=await f.reviewSource();assert.equal(review.statusCode,422,review.body);assert.equal(f.calls.writes,0);
 }
});

test('source artifacts reuse durable exact replay and minimal recovery after response snapshot purge and input removal',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),created=await f.generate(review);assert.equal(created.statusCode,201,created.body);const id=created.json().id;
 await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='document.template_artifact.generate'",[f.h.agency]);await rm(path.join(f.root,(await f.rows('document_template_source_assets'))[0].storage_key));
 const outcome=await f.app.inject({method:'GET',url:f.url.replace('document-template-artifacts','document-template-artifact-intents')+'?templateVersion=2&claimVersion=1',headers:{'idempotency-key':f.key}});assert.equal(outcome.statusCode,200,outcome.body);assert.equal(outcome.json().state,'committed');assert.equal(outcome.json().documentId,id);const replay=await f.generate(review);assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,id);assert.equal(f.calls.writes,1);
 const changed=await f.generate(review,{sourceReviewSha256:'a'.repeat(64)});assert.equal(changed.statusCode,409,changed.body);
});

test('source artifact unknown fence and committed_unavailable retain the existing no-regeneration semantics',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),intent=f.url.replace('document-template-artifacts','document-template-artifact-intents');
 const cancelled=await f.app.inject({method:'POST',url:intent+'/cancel',headers:{'idempotency-key':f.key},payload:{templateVersion:2,claimVersion:1}});assert.equal(cancelled.statusCode,200,cancelled.body);assert.equal(cancelled.json().state,'cancelled');assert.equal((await f.generate(review)).statusCode,409);assert.equal(f.calls.writes,0);
 const other=await claimSetup(t),second=(await other.reviewSource()).json(),created=await other.generate(second),id=created.json().id;assert.equal(created.statusCode,201,created.body);await admin.query('DELETE FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[other.h.agency,id]);
 const outcome=await other.app.inject({method:'GET',url:other.url.replace('document-template-artifacts','document-template-artifact-intents')+'?templateVersion=2&claimVersion=1',headers:{'idempotency-key':other.key}});assert.equal(outcome.statusCode,200,outcome.body);assert.equal(outcome.json().state,'committed_unavailable');assert.equal(outcome.json().documentId,null);assert.equal((await other.generate(second)).statusCode,404);assert.equal(other.calls.writes,1);
});

test('new source writer preserves committed PDF after ACK loss and cleans only a confirmed precommit rollback',async t=>{
 for(const mode of ['commit','before']){
  const f=await claimSetup(t),review=(await f.reviewSource()).json();f.setFault(mode);assert.equal((await f.generate(review)).statusCode,500);
  const rows=(await admin.query('SELECT * FROM documents WHERE agency_id=$1',[f.h.agency])).rows;assert.equal(rows.length,mode==='commit'?1:0);assert.equal(f.calls.removes,mode==='commit'?0:1);
  const replay=await f.generate(review);assert.equal(replay.statusCode,201,replay.body);assert.equal(f.calls.writes,mode==='commit'?1:2);assert.equal(Number((await admin.query('SELECT count(*) n FROM claim_template_artifact_receipts WHERE agency_id=$1',[f.h.agency])).rows[0].n),1);
 }
});

test('source provenance cannot be rewritten or forged with a different immutable binding snapshot',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),created=await f.generate(review);assert.equal(created.statusCode,201,created.body);const id=created.json().id,original=(await admin.query('SELECT * FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[f.h.agency,id])).rows[0];
 await assert.rejects(admin.query("UPDATE document_template_artifact_sources SET source_review_sha256=repeat('a',64) WHERE agency_id=$1 AND document_id=$2",[f.h.agency,id]),e=>e.code==='23514');
 const db=await admin.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,f.actor.id]);const forged={...original.template_snapshot,sourceBinding:{...f.binding,bindingSha256:'a'.repeat(64)}};await assert.rejects(db.query('INSERT INTO document_template_artifact_sources(agency_id,document_id,template_draft_id,template_version,claim_version,template_snapshot,created_by,source_binding_id,source_binding_sha256,source_review_sha256) VALUES($1,$2,$3,2,1,$4,$5,$6,$7,$8)',[f.h.agency,id,f.asset.draftId,forged,f.actor.id,f.binding.id,f.binding.bindingSha256,review.sourceReviewSha256]),e=>e.code==='23514');}finally{await db.query('ROLLBACK');db.release();}
});

test('concurrent exact source generation publishes one artifact and one receipt',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),responses=await Promise.all([f.generate(review),f.generate(review)]);for(const r of responses)assert.equal(r.statusCode,201,r.body);assert.equal(responses[0].json().id,responses[1].json().id);assert.equal(f.calls.writes,1);assert.equal(Number((await admin.query('SELECT count(*) n FROM claim_template_artifact_receipts WHERE agency_id=$1',[f.h.agency])).rows[0].n),1);
});

test('Claim changes wait for in-flight source publication and the original reviewed version remains in provenance',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),hold=f.holdRead(),writing=f.generate(review);await hold.ready;const sql='UPDATE claims SET version=version+1 WHERE agency_id=$1 AND id=$2',changing=admin.query(sql,[f.h.agency,f.claim]);let blocked=false;
 try{for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query=$1",[sql])).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}assert(blocked);}finally{hold.release();}
 const result=await writing;assert.equal(result.statusCode,201,result.body);await changing;assert.equal(result.json().templateSource.claimVersion,1);assert.equal((await f.generate(review)).json().id,result.json().id);
 const stale=await f.app.inject({method:'POST',url:f.url,headers:{'if-match':'"2"','idempotency-key':randomUUID()},payload:{...f.body,sourceReviewSha256:review.sourceReviewSha256}});assert.equal(stale.statusCode,412,stale.body);assert.equal(f.calls.writes,1);
});

test('current source generation capabilities stay locked through publication and revoke subsequent recovery',async t=>{
 const f=await claimSetup(t),actor=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['claims.read','documents.read','documents.write','documents.templates.manage']]);await admin.query("UPDATE agency_access_policies SET claim_scope='agency_wide',client_contact_visibility='visible',version=version+1 WHERE agency_id=$1 AND role=$2",[f.h.agency,actor.role]);f.setActor(actor);const reviewed=await f.reviewSource();assert.equal(reviewed.statusCode,200,reviewed.body);const review=reviewed.json(),hold=f.holdRead(),writing=f.generate(review);await hold.ready;
 const sql="UPDATE agency_role_capabilities SET capabilities=ARRAY[]::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",revoking=admin.query(sql,[f.h.agency]);let blocked=false;
 try{for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query=$1",[sql])).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}assert(blocked);}finally{hold.release();}
 const result=await writing;assert.equal(result.statusCode,201,result.body);await revoking;const outcome=await f.app.inject({method:'GET',url:f.url.replace('document-template-artifacts','document-template-artifact-intents')+'?templateVersion=2&claimVersion=1',headers:{'idempotency-key':f.key}});assert.equal(outcome.statusCode,403,outcome.body);assert.equal(f.calls.writes,1);
});

test('clean input never unlocks pending output; only the separately simulated output scan enables verified download',async t=>{
 const f=await claimSetup(t),review=(await f.reviewSource()).json(),created=await f.generate(review);assert.equal(created.statusCode,201,created.body);const document=created.json(),url=`/v1/claims/${f.claim}/documents/${document.id}/content`,before=f.calls.reads;
 const pending=await f.app.inject({method:'GET',url});assert.equal(pending.statusCode,404,pending.body);assert.equal(f.calls.reads,before);
 await admin.query("UPDATE documents SET scan_status='clean',status='available_internal',content_version=content_version+1 WHERE agency_id=$1 AND id=$2",[f.h.agency,document.id]);
 const clean=await f.app.inject({method:'GET',url});assert.equal(clean.statusCode,200);assert.equal(clean.headers['content-type'],'application/pdf');const pdf=await PDFDocument.load(clean.rawPayload);assert.equal(pdf.getForm().getTextField('Claim Number').getText(),'T2122-'+f.claim);const replay=await f.generate(review);assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().scanStatus,'clean');assert.equal(replay.json().version,2);assert.equal(f.calls.writes,1);
});

test('explicit render reference is closed, authorized, version-bound and never reads source bytes',async t=>{
 const f=await claimSetup(t),url=`/v1/agency/document-template-drafts/${f.asset.draftId}/render-reference`,read=version=>f.app.inject({method:'GET',url:url+(version===undefined?'':`?templateVersion=${version}`)}),before=f.calls.reads;
 const response=await read(2);assert.equal(response.statusCode,200,response.body);assert.equal(response.headers['cache-control'],'private, no-store');assert.deepEqual(response.json(),{draftId:f.asset.draftId,templateVersion:2,renderMode:'acroform-text-v1',sourceBindingId:f.binding.id,sourceBindingSha256:f.binding.bindingSha256});assert.equal(f.calls.reads,before);assert.equal((await read()).statusCode,400);assert.equal((await read(1)).statusCode,412);assert.equal((await read(3)).statusCode,412);
 const actor=f.h.actors['adjuster-a'];f.setActor(actor);for(const missing of ['documents.read','documents.write','documents.templates.manage']){await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['documents.read','documents.write','documents.templates.manage'].filter(v=>v!==missing)]);assert.equal((await read(2)).statusCode,403)}
});

test('SDK consumes real TCP render-reference, source review and exact reviewed generation without exposing private provenance',async t=>{
 const {createDocumentTemplateWorkspace}=await import('../../src/document-template-workspace.js');const f=await claimSetup(t),origin=await f.app.listen({port:0,host:'127.0.0.1'}),wire=[];
 const sdk=createDocumentTemplateWorkspace({agencyId:f.h.agency,fetchImpl:async(path,init)=>{wire.push({path,method:init.method,body:init.body});return fetch(new URL(path,origin),init)}});
 const r=await sdk.renderReference({draftId:f.asset.draftId,templateVersion:2});assert.equal(r.sourceBindingId,f.binding.id);
 const input={claimId:f.claim,draftId:f.asset.draftId,templateVersion:2,claimVersion:1,sourceBindingId:r.sourceBindingId,sourceBindingSha256:r.sourceBindingSha256},review=await sdk.reviewSourceClaimDocument(input);assert.equal(review.mappedFields[0].value,'T2122 Synthetic Client');assert(Object.isFrozen(review.mappedFields[0]));
 const command={...input,key:randomUUID(),sourceReviewSha256:review.sourceReviewSha256},document=await sdk.generateReviewedSourceClaimDocument(command);assert.equal(document.status,'quarantined');assert.equal(document.scanStatus,'pending');assert.deepEqual(Object.keys(document.templateSource).sort(),['claimVersion','draftId','name','version']);assert.equal((await sdk.generateReviewedSourceClaimDocument(command)).id,document.id);assert.equal(f.calls.writes,1);assert.equal(wire[0].method,'GET');assert(!wire[1].body.includes('mappedFields'));assert.deepEqual(Object.keys(JSON.parse(wire[2].body)).sort(),['claimVersion','sourceBindingId','sourceBindingSha256','sourceReviewSha256']);
});
