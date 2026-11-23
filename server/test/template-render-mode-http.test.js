import {buildApp} from '../app.js';
import {createDocumentTemplateWorkspace} from '../../src/document-template-workspace.js';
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
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2133 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draftId,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-template-mode-'));t.after(()=>rm(root,{recursive:true,force:true}));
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
async function modeSetup(t){const f=await setup(t),review=await f.review(),linked=await f.bindings.bind(f.actor,{key:randomUUID(),reference:review.reference,mappings:syntheticMappings()});let actor=f.actor;const app=await buildApp({pool,privateStorageAdapter:f.storage,resolveActor:()=>actor,globalRateLimitMax:10000});t.after(()=>app.close());const url=`/v1/agency/document-template-drafts/${f.asset.draftId}`;return{...f,linked,app,url,setActor:v=>actor=v,read:()=>app.inject({method:'GET',url})};}
test('draft metadata exposes only renderMode to a manage-only role while private render references remain denied',async t=>{
 const f=await modeSetup(t),who=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,who.role,['documents.templates.manage']]);f.setActor(who);const get=await f.read();assert.equal(get.statusCode,200,get.body);assert.equal(get.json().renderMode,'acroform-text-v1');assert.equal(get.headers['cache-control'],'private, no-store');for(const field of ['sourceBindingId','sourceBindingSha256','assetId','inventorySha256','storageKey'])assert(!Object.hasOwn(get.json(),field));const list=await f.app.inject({method:'GET',url:'/v1/agency/document-template-drafts'});assert.equal(list.statusCode,200,list.body);assert.equal(list.json().items[0].renderMode,'acroform-text-v1');assert.equal((await f.app.inject({method:'GET',url:f.url+'/render-reference?templateVersion=2'})).statusCode,403);
 const archive=await f.app.inject({method:'PATCH',url:f.url,headers:{'if-match':'"2"','idempotency-key':randomUUID()},payload:{status:'archived'}});assert.equal(archive.statusCode,200,archive.body);assert.equal(archive.json().renderMode,'acroform-text-v1');assert.equal(archive.json().status,'archived');
});
test('text create, replay, edit and preview retain manage-only authority with explicit text mode and readonly input',async t=>{
 const f=await modeSetup(t),who=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,who.role,['documents.templates.manage']]);f.setActor(who);const path='/v1/agency/document-template-drafts',key=randomUUID(),fields={name:'T2133 synthetic text',documentType:'estimate',content:'Synthetic {{client.name}}',fieldMappings:[]},create=()=>f.app.inject({method:'POST',url:path,headers:{'idempotency-key':key},payload:fields});const first=await create();assert.equal(first.statusCode,201,first.body);assert.equal(first.json().renderMode,'text-v1');assert.equal((await create()).json().renderMode,'text-v1');const url=path+'/'+first.json().id;
 const denied=await f.app.inject({method:'PATCH',url,headers:{'if-match':'"1"','idempotency-key':randomUUID()},payload:{renderMode:'acroform-text-v1'}});assert.equal(denied.statusCode,400);const edited=await f.app.inject({method:'PATCH',url,headers:{'if-match':'"1"','idempotency-key':randomUUID()},payload:{content:'Updated synthetic {{claim.number}}'}});assert.equal(edited.statusCode,200,edited.body);assert.equal(edited.json().renderMode,'text-v1');assert.equal((await f.app.inject({method:'POST',url:url+'/preview',headers:{'if-match':'"2"'},payload:{}})).statusCode,200);
});
test('metadata mode follows current tenant and revoked management authority without exposing foreign draft identity',async t=>{
 const f=await modeSetup(t),other=await setup(t);f.setActor(other.actor);assert.equal((await f.read()).statusCode,404);const who=f.h.actors['adjuster-a'];f.setActor(who);await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,who.role,[]]);assert.equal((await f.read()).statusCode,403);
});
test('real SDK over loopback reads explicit source/text modes and never needs private references for metadata',async t=>{
 const f=await modeSetup(t);await f.app.listen({host:'127.0.0.1',port:0});const base='http://127.0.0.1:'+f.app.server.address().port,sdk=createDocumentTemplateWorkspace({agencyId:f.h.agency,fetchImpl:(url,options)=>fetch(base+url,options)}),source=await sdk.read(f.asset.draftId);assert.equal(source.renderMode,'acroform-text-v1');assert(!Object.hasOwn(source,'sourceBindingId'));const text=await sdk.create({name:'T2133 SDK text',documentType:'estimate',content:'Synthetic {{client.name}}',fieldMappings:[]},randomUUID());assert.equal(text.renderMode,'text-v1');const archived=await sdk.update(source.id,2,{status:'archived'},randomUUID());assert.equal(archived.renderMode,'acroform-text-v1');assert.equal(archived.status,'archived');
});
