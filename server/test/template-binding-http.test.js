import http from 'node:http';
import { test,after } from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,appendFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import {Pool} from 'pg';
import {buildApp} from '../app.js';
import {fixture,pool,admin} from './staff-shared-view-api-fixture.js';
import {syntheticPdfForm,syntheticMappings} from './pdf-template-form-fixture.js';
import {createLocalPrivateStorageAdapter} from '../documents/private-storage.js';
import {createTemplateSourceScanWorker} from '../documents/template-source-scan-worker.js';
import {createTemplateSourceProfileWorker} from '../documents/template-source-profile-worker.js';
import {assertOcsTestDatabaseUrl,localScannerDatabaseUrl} from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
async function sourceSetup(t){
 const h=await fixture(t,{seedViews:false}),draft=randomUUID();let actor=h.actors['admin-a'],fault=false;
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2130 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draft,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-binding-http-'));t.after(()=>rm(root,{recursive:true,force:true}));const base=createLocalPrivateStorageAdapter({root}),calls={reads:0,writes:0,removes:0};
 const storage={...base,async read(o){calls.reads++;return base.read(o)},async write(o){calls.writes++;return base.write(o)},async remove(o){calls.removes++;return base.remove(o)}};
 const observed=new Proxy(pool,{get(target,k){if(k==='connect')return async()=>{const db=await target.connect();let asset=false;return new Proxy(db,{get(target,k){if(k==='query')return async(...args)=>{const sql=typeof args[0]==='string'?args[0]:args[0]?.text??'';if(sql.includes('SELECT app_bind_template_source('))asset=true;const r=await target.query(...args);if(fault&&asset&&sql==='COMMIT'){fault=false;throw Error('Synthetic lost binding commit ACK')}return r};return typeof target[k]==='function'?target[k].bind(target):target[k]}})};return typeof target[k]==='function'?target[k].bind(target):target[k]}});
 const app=await buildApp({pool:observed,resolveActor:()=>actor,privateStorageAdapter:storage,globalRateLimitMax:10000});t.after(()=>app.close());const bytes=Buffer.from((await syntheticPdfForm()).bytes),key=randomUUID(),url=`/v1/agency/document-template-drafts/${draft}/sources`,sha256=createHash('sha256').update(bytes).digest('hex'),proof={sha256,byteSize:bytes.length};
 const send=(suffix='',payload=bytes,headers={})=>app.inject({method:'POST',url:url+suffix,headers:{'if-match':'"1"','idempotency-key':key,'content-type':Buffer.isBuffer(payload)?'application/octet-stream':'application/json',...headers},payload});
 const ref=a=>({sourceTemplateVersion:a.templateVersion,sourceVersion:a.version,sha256:a.sha256,rendererProfile:a.rendererProfile,inspectorVersion:'acroform-inspector-v1'});
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',[h.agency,login,'00000000-0000-4000-8000-000000000018']);
 return{h,draft,root,storage,calls,app,bytes,key,url,proof,send,ref,setActor:v=>actor=v,loseCommit:()=>fault=true,async process(){assert.equal((await createTemplateSourceScanWorker({pool:scanner,agencyId:h.agency,privateStorageAdapter:storage,scan:async()=>({status:'clean'})}).processOne()).status,'clean');assert.equal((await createTemplateSourceProfileWorker({pool:scanner,agencyId:h.agency,privateStorageAdapter:storage}).processOne()).status,'accepted')}};
}
async function setup(t,{pending=false}={}){
 const f=await sourceSetup(t),uploaded=await f.send();assert.equal(uploaded.statusCode,201,uploaded.body);const asset=uploaded.json();let reference={...f.ref(asset),assetId:asset.id,inventorySha256:'a'.repeat(64)};
 if(!pending){await f.process();const reviewed=await f.send(`/${asset.id}/inventory`,f.ref(asset));assert.equal(reviewed.statusCode,200,reviewed.body);const {draftId,templateVersion,...refs}=reviewed.json().reference;reference=refs;}
 const url=f.url.replace(/sources$/,'source-bindings'),key=randomUUID(),body={reference,mappings:syntheticMappings()};
 const send=(suffix='',payload=body,headers={})=>f.app.inject({method:'POST',url:url+suffix,headers:{'if-match':'"1"','idempotency-key':key,...headers},payload});
 return{...f,asset,url,key,body,send};
}
test('HTTP source binding atomically advances template and returns original snapshot on exact replay',async t=>{
 const f=await setup(t),result=await f.send();assert.equal(result.statusCode,200,result.body);const bound=result.json();assert.equal(bound.state,'committed');assert.equal(bound.binding.templateVersion,2);assert.equal(bound.binding.reference.templateVersion,2);assert.deepEqual(bound.binding.fieldMappings,f.body.mappings);assert.match(bound.binding.bindingSha256,/^[a-f0-9]{64}$/);
 const before=f.calls.reads;assert.deepEqual((await f.send()).json(),bound);assert.equal(f.calls.reads,before);const row=(await admin.query('SELECT version,render_mode,source_binding_id FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2',[f.h.agency,f.draft])).rows[0];assert.equal(row.version,2);assert.equal(row.render_mode,'acroform-text-v1');assert.equal(row.source_binding_id,bound.binding.id);
 for(const op of ['outcome','cancel']){const r=await f.send('/'+op,{});assert.equal(r.statusCode,200,r.body);assert.deepEqual(r.json(),{state:'committed',bindingId:bound.binding.id,templateVersion:2,bindingSha256:bound.binding.bindingSha256});assert.equal(r.headers['cache-control'],'private, no-store');assert(!/reference|fieldMappings|storageKey|lease_token|\/tmp\//.test(r.body));}assert.equal(f.calls.reads,before);
});

test('minimal binding recovery fences an unknown command and never cancels a committed binding',async t=>{
 const f=await setup(t);assert.deepEqual((await f.send('/outcome',{})).json(),{state:'unknown'});assert.deepEqual((await f.send('/cancel',{})).json(),{state:'cancelled'});const before=f.calls.reads;assert.equal((await f.send()).statusCode,409);assert.equal(f.calls.reads,before);assert.deepEqual((await f.send('/outcome',{})).json(),{state:'cancelled'});
 assert.equal((await f.send('/outcome',{}, {'if-match':'"2"'})).statusCode,409);const otherDraft=randomUUID();const conflict=await f.app.inject({method:'POST',url:f.url.replace(f.draft,otherDraft)+'/cancel',headers:{'if-match':'"1"','idempotency-key':f.key},payload:{}});assert.equal(conflict.statusCode,409);assert.equal(f.calls.reads,before);
});
test('closed binding command and recovery body reject scope, values, arbitrary fields and missing version or nonce',async t=>{
 const f=await setup(t),before=f.calls.reads;
 for(const headers of [{'if-match':''},{'if-match':'W/"1"'},{'if-match':'"2147483648"'},{'idempotency-key':'invalid'}])assert.equal((await f.send('',f.body,headers)).statusCode,400);
 for(const body of [{...f.body,agencyId:f.h.agency},{...f.body,reference:{...f.body.reference,templateVersion:1}},{...f.body,reference:{...f.body.reference,draftId:f.draft}},{...f.body,reference:{...f.body.reference,inventorySha256:'invalid'}},{...f.body,mappings:[{...f.body.mappings[0],value:'Synthetic client value'}]},{...f.body,mappings:[{pdfField:'Client Name',sourceField:'client.ssn'}]}])assert.equal((await f.send('',body)).statusCode,400);
 for(const op of ['outcome','cancel'])for(const body of [{reference:f.body.reference},{mappings:f.body.mappings},{key:f.key},{templateVersion:1}])assert.equal((await f.send('/'+op,body)).statusCode,400);
 const extra=await f.app.inject({method:'POST',url:f.url+'?agencyId='+f.h.agency,headers:{'if-match':'"1"','idempotency-key':f.key},payload:f.body});assert.equal(extra.statusCode,400);assert.equal(f.calls.reads,before);
});
test('binding validates actual inventory names, required fields, duplicate names and historical nonce body conflicts',async t=>{
 const f=await setup(t),before=f.calls.reads;
 for(const mappings of [[],[{pdfField:'Not a PDF field',sourceField:'client.name'}],[...f.body.mappings,f.body.mappings[0]]]){const r=await f.send('',{...f.body,mappings});assert.equal(r.statusCode,422,r.body)}assert.equal(f.calls.reads,before);
 const made=await f.send();assert.equal(made.statusCode,200,made.body);const after=f.calls.reads,changed={...f.body,mappings:f.body.mappings.map((m,i)=>i?m:{...m,sourceField:'agency.name'})};assert.equal((await f.send('',changed)).statusCode,409);assert.equal(f.calls.reads,after);assert.deepEqual((await f.send()).json(),made.json());
});
test('bind and minimal recovery require every current capability despite cached grants',async t=>{
 const f=await setup(t),a=f.h.actors['adjuster-a'],caps=['documents.read','documents.write','documents.templates.manage'],before=f.calls.reads;
 for(const missing of caps){await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,a.role,caps.filter(c=>c!==missing)]);f.setActor({...a,capabilities:caps});for(const [op,body]of [['',f.body],['/outcome',{}],['/cancel',{}]])assert.equal((await f.send(op,body)).statusCode,403)}assert.equal(f.calls.reads,before);
 f.setActor(f.h.actors['admin-a']);await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[f.h.actors['admin-a'].membershipId]);for(const [op,body]of [['',f.body],['/outcome',{}],['/cancel',{}]])assert.equal((await f.send(op,body)).statusCode,401);
});
test('foreign tenant bind is hidden and another actor cannot recover or cancel the original actor command',async t=>{
 const f=await setup(t),other=await setup(t);f.setActor(other.h.actors['admin-a']);assert.equal((await f.send()).statusCode,404);assert.deepEqual((await f.send('/outcome',{})).json(),{state:'unknown'});f.setActor(f.h.actors['admin-a']);const made=await f.send();assert.equal(made.statusCode,200,made.body);
 const a=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,a.role,['documents.read','documents.write','documents.templates.manage']]);f.setActor(a);assert.deepEqual((await f.send('/outcome',{})).json(),{state:'unknown'});assert.deepEqual((await f.send('/cancel',{})).json(),{state:'cancelled'});f.setActor(f.h.actors['admin-a']);assert.equal((await f.send('/outcome',{})).json().bindingId,made.json().binding.id);
});
test('pending evidence and stale reviewed tuples fail before source IO; absent bytes prevent a fresh bind',async t=>{
 const pending=await setup(t,{pending:true}),before=pending.calls.reads,r=await pending.send();assert.equal(r.statusCode,409,r.body);assert.equal(pending.calls.reads,before);
 const f=await setup(t);for(const change of [{sha256:'a'.repeat(64)},{inventorySha256:'b'.repeat(64)},{sourceVersion:2}])assert.equal((await f.send('',{...f.body,reference:{...f.body.reference,...change}})).statusCode,412);
 const row=(await admin.query('SELECT storage_key FROM document_template_source_assets WHERE agency_id=$1 AND id=$2',[f.h.agency,f.asset.id])).rows[0];await rm(path.join(f.root,row.storage_key));assert.equal((await f.send()).statusCode,409);assert.equal(Number((await admin.query('SELECT count(*) n FROM template_source_bindings WHERE agency_id=$1',[f.h.agency])).rows[0].n),0);
});
test('historical binding replay and outcome survive source loss, a later binding and parent archive without rereading',async t=>{
 const f=await setup(t),first=await f.send();assert.equal(first.statusCode,200,first.body);const next=await f.send('',f.body,{'if-match':'"2"','idempotency-key':randomUUID()});assert.equal(next.statusCode,200,next.body);assert.equal(next.json().binding.templateVersion,3);
 const row=(await admin.query('SELECT storage_key FROM document_template_source_assets WHERE agency_id=$1 AND id=$2',[f.h.agency,f.asset.id])).rows[0];await rm(path.join(f.root,row.storage_key));await admin.query("UPDATE agency_document_template_drafts SET status='archived',version=version+1 WHERE agency_id=$1 AND id=$2",[f.h.agency,f.draft]);const before=f.calls.reads;assert.deepEqual((await f.send()).json(),first.json());for(const op of ['outcome','cancel']){const r=await f.send('/'+op,{});assert.equal(r.statusCode,200,r.body);assert.equal(r.json().bindingId,first.json().binding.id);assert.equal(r.json().templateVersion,2)}assert.equal(f.calls.reads,before);
});
test('lost binding COMMIT acknowledgement returns 503 and minimal outcome recovers the one committed version',async t=>{
 const f=await setup(t);f.loseCommit();const uncertain=await f.send();assert.equal(uncertain.statusCode,503,uncertain.body);assert.match(uncertain.json().detail,/outcome/);assert(!uncertain.body.includes('Synthetic lost'));const before=f.calls.reads,recovered=await f.send('/outcome',{});assert.equal(recovered.statusCode,200,recovered.body);assert.equal(recovered.json().state,'committed');assert.equal(recovered.json().templateVersion,2);assert.equal(f.calls.reads,before);assert.equal((await f.send()).json().binding.id,recovered.json().bindingId);assert.equal(f.calls.reads,before);assert.equal(Number((await admin.query('SELECT count(*) n FROM template_source_bindings WHERE agency_id=$1',[f.h.agency])).rows[0].n),1);
});
test('competing HTTP nonces use template CAS while exact concurrent replay shares a single binding',async t=>{
 const f=await setup(t),results=await Promise.all([f.send(),f.send('',f.body,{'idempotency-key':randomUUID()})]);assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,412]);assert.equal(Number((await admin.query('SELECT count(*) n FROM template_source_bindings WHERE agency_id=$1',[f.h.agency])).rows[0].n),1);
 const next=await setup(t),replays=await Promise.all([next.send(),next.send()]);for(const r of replays)assert.equal(r.statusCode,200,r.body);assert.deepEqual(replays[0].json(),replays[1].json());
});
test('HTTP binding intent quota preserves unresolved cancellation and committed replay at the local ceiling',async t=>{
 const f=await setup(t),committed=await f.send();assert.equal(committed.statusCode,200,committed.body);let cancelledKey;
 for(let i=0;i<127;i++){const key=randomUUID();cancelledKey=key;const r=await f.send('/cancel',{}, {'idempotency-key':key});assert.equal(r.statusCode,200,r.body);assert.equal(r.json().state,'cancelled')}
 const pendingKey=randomUUID(),before=f.calls.reads,denied=await f.send('/cancel',{}, {'idempotency-key':pendingKey});assert.equal(denied.statusCode,409,denied.body);assert.match(denied.json().detail,/preserve this unresolved intent/);assert.deepEqual((await f.send('/outcome',{}, {'idempotency-key':pendingKey})).json(),{state:'unknown'});assert.deepEqual((await f.send('/cancel',{}, {'idempotency-key':cancelledKey})).json(),{state:'cancelled'});assert.deepEqual((await f.send()).json(),committed.json());assert.equal(f.calls.reads,before);assert.equal(Number((await admin.query('SELECT count(*) n FROM template_source_binding_intents WHERE agency_id=$1',[f.h.agency])).rows[0].n),128);
});
test('real loopback TCP binds a reviewed source and returns minimal private recovery DTOs',async t=>{
 const f=await setup(t);await f.app.listen({port:0,host:'127.0.0.1'});const url='http://127.0.0.1:'+f.app.server.address().port+f.url,headers={'content-type':'application/json','if-match':'"1"','idempotency-key':f.key},bind=await fetch(url,{method:'POST',headers,body:JSON.stringify(f.body)});assert.equal(bind.status,200,await bind.clone().text());const result=await bind.json();assert.equal(result.binding.templateVersion,2);assert.equal(bind.headers.get('cache-control'),'private, no-store');
 for(const op of ['outcome','cancel']){const r=await fetch(url+'/'+op,{method:'POST',headers,body:'{}'});assert.equal(r.status,200);assert.deepEqual(await r.json(),{state:'committed',bindingId:result.binding.id,templateVersion:2,bindingSha256:result.binding.bindingSha256});assert.equal(r.headers.get('cache-control'),'private, no-store')}
});
test('a concurrent HTTP future fence either wins before binding or reports the binding already committed',async t=>{
 const f=await setup(t),[bound,cancel]=await Promise.all([f.send(),f.send('/cancel',{})]);assert.equal(cancel.statusCode,200,cancel.body);if(cancel.json().state==='cancelled'){assert.equal(bound.statusCode,409,bound.body);assert.equal(Number((await admin.query('SELECT count(*) n FROM template_source_bindings WHERE agency_id=$1',[f.h.agency])).rows[0].n),0)}else{assert.equal(bound.statusCode,200,bound.body);assert.equal(cancel.json().bindingId,bound.json().binding.id)}assert.equal((await f.send('/outcome',{})).json().state,cancel.json().state);
});
