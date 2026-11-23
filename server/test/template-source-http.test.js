import http from 'node:http';
import { test,after } from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,appendFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import {Pool} from 'pg';
import {buildApp} from '../app.js';
import {fixture,pool,admin} from './staff-shared-view-api-fixture.js';
import {syntheticPdfForm} from './pdf-template-form-fixture.js';
import {createLocalPrivateStorageAdapter} from '../documents/private-storage.js';
import {createTemplateSourceScanWorker} from '../documents/template-source-scan-worker.js';
import {createTemplateSourceProfileWorker} from '../documents/template-source-profile-worker.js';
import {assertOcsTestDatabaseUrl,localScannerDatabaseUrl} from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
async function setup(t){
 const h=await fixture(t,{seedViews:false}),draft=randomUUID();let actor=h.actors['admin-a'],fault=false;
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2129 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draft,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-source-http-'));t.after(()=>rm(root,{recursive:true,force:true}));const base=createLocalPrivateStorageAdapter({root}),calls={reads:0,writes:0,removes:0};
 const storage={...base,async read(o){calls.reads++;return base.read(o)},async write(o){calls.writes++;return base.write(o)},async remove(o){calls.removes++;return base.remove(o)}};
 const observed=new Proxy(pool,{get(target,k){if(k==='connect')return async()=>{const db=await target.connect();let asset=false;return new Proxy(db,{get(target,k){if(k==='query')return async(...args)=>{const sql=typeof args[0]==='string'?args[0]:args[0]?.text??'';if(sql.includes('INSERT INTO document_template_source_assets'))asset=true;const r=await target.query(...args);if(fault&&asset&&sql==='COMMIT'){fault=false;throw Error('Synthetic lost source commit ACK')}return r};return typeof target[k]==='function'?target[k].bind(target):target[k]}})};return typeof target[k]==='function'?target[k].bind(target):target[k]}});
 const app=await buildApp({pool:observed,resolveActor:()=>actor,privateStorageAdapter:storage,globalRateLimitMax:10000});t.after(()=>app.close());const bytes=Buffer.from((await syntheticPdfForm()).bytes),key=randomUUID(),url=`/v1/agency/document-template-drafts/${draft}/sources`,sha256=createHash('sha256').update(bytes).digest('hex'),proof={sha256,byteSize:bytes.length};
 const send=(suffix='',payload=bytes,headers={})=>app.inject({method:'POST',url:url+suffix,headers:{'if-match':'"1"','idempotency-key':key,'content-type':Buffer.isBuffer(payload)?'application/octet-stream':'application/json',...headers},payload});
 const ref=a=>({sourceTemplateVersion:a.templateVersion,sourceVersion:a.version,sha256:a.sha256,rendererProfile:a.rendererProfile,inspectorVersion:'acroform-inspector-v1'});
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',[h.agency,login,'00000000-0000-4000-8000-000000000018']);
 return{h,draft,root,storage,calls,app,bytes,key,url,proof,send,ref,setActor:v=>actor=v,loseCommit:()=>fault=true,async process(){assert.equal((await createTemplateSourceScanWorker({pool:scanner,agencyId:h.agency,privateStorageAdapter:storage,scan:async()=>({status:'clean'})}).processOne()).status,'clean');assert.equal((await createTemplateSourceProfileWorker({pool:scanner,agencyId:h.agency,privateStorageAdapter:storage}).processOne()).status,'accepted')}};
}
test('source HTTP intake, exact replay, lifecycle and verified inventory preserve quarantine and closed DTOs',async t=>{
 const f=await setup(t),r=await f.send();assert.equal(r.statusCode,201,r.body);const a=r.json();assert.equal(a.status,'quarantined');assert.equal(a.scanStatus,'pending');assert.equal(a.sha256,f.proof.sha256);assert.equal(f.calls.writes,1);assert.equal((await f.send()).json().id,a.id);assert.equal(f.calls.writes,1);
 let lifecycle=await f.send(`/${a.id}/lifecycle`,f.ref(a));assert.equal(lifecycle.statusCode,200,lifecycle.body);assert.equal(lifecycle.json().scan.state,'queued');assert.equal(lifecycle.json().profile.state,'blocked');assert.equal(lifecycle.json().metadataOnly,true);const before=f.calls.reads;await f.send(`/${a.id}/lifecycle`,f.ref(a));assert.equal(f.calls.reads,before);assert.equal((await f.send(`/${a.id}/inventory`,f.ref(a))).statusCode,409);
 await f.process();lifecycle=await f.send(`/${a.id}/lifecycle`,f.ref(a));assert.equal(lifecycle.json().reviewEligible,true);const inventory=await f.send(`/${a.id}/inventory`,f.ref(a));assert.equal(inventory.statusCode,200,inventory.body);assert.equal(inventory.json().inventory.pages,2);assert.deepEqual(Object.keys(inventory.json()).sort(),['reference','inventory','byteSize','mediaType'].sort());assert.equal(inventory.json().reference.inventorySha256,lifecycle.json().inventorySha256);for(const response of [r,lifecycle,inventory]){assert.equal(response.headers['cache-control'],'private, no-store');assert(!/storageKey|lease_token|creation_key|Synthetic Client|\/tmp\//.test(response.body));}
});

test('creation outcome and durable cancel fence recover actor nonce without uploading again',async t=>{
 const f=await setup(t);assert.deepEqual((await f.send('/creation-outcome',f.proof)).json(),{state:'unknown',asset:null});const cancelled=await f.send('/creation-cancel',f.proof);assert.equal(cancelled.statusCode,200,cancelled.body);assert.deepEqual(cancelled.json(),{state:'cancelled',asset:null});assert.equal((await f.send('/creation-cancel',f.proof)).json().state,'cancelled');assert.equal((await f.send()).statusCode,409);assert.equal(f.calls.writes,0);
 const other=randomUUID(),created=await f.send('',f.bytes,{'idempotency-key':other});assert.equal(created.statusCode,201,created.body);for(const op of ['creation-outcome','creation-cancel']){const r=await f.send('/'+op,f.proof,{'idempotency-key':other});assert.equal(r.json().state,'committed');assert.equal(r.json().asset.id,created.json().id)}
 const row=(await admin.query('SELECT storage_key FROM document_template_source_assets WHERE agency_id=$1 AND id=$2',[f.h.agency,created.json().id])).rows[0];await rm(path.join(f.root,row.storage_key));for(const op of ['creation-outcome','creation-cancel'])assert.deepEqual((await f.send('/'+op,f.proof,{'idempotency-key':other})).json(),{state:'committed_unavailable',asset:null});assert.equal((await f.send('',f.bytes,{'idempotency-key':other})).statusCode,409);assert.equal(f.calls.writes,1);
});
test('strict HTTP inputs reject extra scope, unsupported transport, missing versions/nonces and malformed references before private IO',async t=>{
 const f=await setup(t);
 for(const headers of [{'if-match':''},{'if-match':'W/"1"'},{'if-match':'"2147483648"'},{'idempotency-key':'invalid'}])assert.equal((await f.send('',f.bytes,headers)).statusCode,400);
 assert.equal((await f.send('',{bytes:'%PDF-Synthetic',agencyId:f.h.agency})).statusCode,415);assert.equal((await f.send('',Buffer.from('not-PDF!'))).statusCode,400);
 for(const body of [{...f.proof,agencyId:f.h.agency},{...f.proof,key:f.key},{sha256:f.proof.sha256},{...f.proof,sha256:'x'},{...f.proof,byteSize:2097153}])assert.equal((await f.send('/creation-cancel',body)).statusCode,400);
 assert.equal((await f.app.inject({method:'POST',url:f.url+'?agencyId='+f.h.agency,headers:{'content-type':'application/octet-stream','if-match':'"1"','idempotency-key':f.key},payload:f.bytes})).statusCode,400);
 assert.deepEqual(f.calls,{reads:0,writes:0,removes:0});const a=(await f.send()).json(),before={...f.calls};for(const op of ['lifecycle','inventory'])for(const body of [{...f.ref(a),templateVersion:1},{...f.ref(a),storageKey:'private'},{...f.ref(a),inspectorVersion:'arbitrary'},{...f.ref(a),sourceVersion:0}])assert.equal((await f.send(`/${a.id}/${op}`,body)).statusCode,400);assert.deepEqual(f.calls,before);
});
test('each source HTTP operation requires every current capability and current active identity',async t=>{
 const f=await setup(t),a=(await f.send()).json(),actor=f.h.actors['adjuster-a'],caps=['documents.read','documents.write','documents.templates.manage'];
 for(const missing of caps){await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,caps.filter(c=>c!==missing)]);f.setActor({...actor,capabilities:caps});for(const [suffix,body]of [['',f.bytes],['/creation-outcome',f.proof],['/creation-cancel',f.proof],[`/${a.id}/lifecycle`,f.ref(a)],[`/${a.id}/inventory`,f.ref(a)]])assert.equal((await f.send(suffix,body)).statusCode,403)}
 f.setActor(f.h.actors['admin-a']);await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[f.h.actors['admin-a'].membershipId]);assert.equal((await f.send()).statusCode,401);assert.equal(f.calls.writes,1);
});
test('stale or foreign explicit references fail closed and metadata eligibility does not bypass byte verification',async t=>{
 const f=await setup(t),a=(await f.send()).json();await f.process();const other=await setup(t);f.setActor(other.h.actors['admin-a']);for(const op of ['lifecycle','inventory'])assert.equal((await f.send(`/${a.id}/${op}`,f.ref(a))).statusCode,404);f.setActor(f.h.actors['admin-a']);
 for(const op of ['lifecycle','inventory'])assert.equal((await f.send(`/${a.id}/${op}`,{...f.ref(a),sha256:'a'.repeat(64)})).statusCode,412);
 const row=(await admin.query('SELECT storage_key FROM document_template_source_assets WHERE agency_id=$1 AND id=$2',[f.h.agency,a.id])).rows[0];await appendFile(path.join(f.root,row.storage_key),'Synthetic tamper');assert.equal((await f.send(`/${a.id}/lifecycle`,f.ref(a))).json().reviewEligible,true);assert.equal((await f.send(`/${a.id}/inventory`,f.ref(a))).statusCode,409);
 await admin.query('UPDATE agency_document_template_drafts SET version=version+1 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.draft]);assert.equal((await f.send('',f.bytes,{'idempotency-key':randomUUID()})).statusCode,412);assert.equal(f.calls.writes,1);
});
test('lost source commit ACK becomes 503 and outcome finds the committed original with no second private write',async t=>{
 const f=await setup(t);f.loseCommit();const uncertain=await f.send();assert.equal(uncertain.statusCode,503,uncertain.body);assert.match(uncertain.json().detail,/outcome/);assert(!uncertain.body.includes('Synthetic lost'));const recovered=await f.send('/creation-outcome',f.proof);assert.equal(recovered.statusCode,200,recovered.body);assert.equal(recovered.json().state,'committed');assert.equal(f.calls.writes,1);assert.equal((await f.send()).json().id,recovered.json().asset.id);assert.equal(f.calls.writes,1);
});
test('real TCP accepts exact 2MiB, rejects oversized declared length early, and injection rejects actual excess',async t=>{
 const f=await setup(t);await f.app.listen({port:0,host:'127.0.0.1'});const origin='http://127.0.0.1:'+f.app.server.address().port,headers={'content-type':'application/octet-stream','if-match':'"1"','idempotency-key':f.key},atLimit=Buffer.alloc(2097152,32);f.bytes.copy(atLimit);
 const accepted=await fetch(origin+f.url,{method:'POST',headers,body:atLimit});assert.equal(accepted.status,201,await accepted.clone().text());assert.equal((await accepted.json()).byteSize,2097152);assert.equal(f.calls.writes,1);
 const tcp=(url,headers,body)=>new Promise((resolve,reject)=>{let responded=false;const req=http.request(url,{method:'POST',agent:false,headers:{...headers,'content-length':body.length}},res=>{responded=true;const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())}));res.on('error',reject)});req.on('error',e=>{if(!responded)reject(e)});req.setTimeout(5000,()=>req.destroy(Error('Synthetic TCP response timeout')));req.flushHeaders()});
 assert.equal((await f.send('',Buffer.alloc(2097153,32),{'idempotency-key':randomUUID()})).statusCode,413);
 const oversized=await tcp(origin+f.url,{...headers,'idempotency-key':randomUUID()},Buffer.alloc(2097153,32));assert.equal(oversized.status,413);assert.equal(oversized.body.status,413);assert.equal(f.calls.writes,1);
 const limited=await tcp(origin+f.url+'/creation-outcome',{...headers,'content-type':'application/json'},Buffer.from(JSON.stringify({sha256:'a'.repeat(64),byteSize:8,padding:'x'.repeat(65536)})));assert.equal(limited.status,413);assert.equal(f.calls.writes,1);
});

test('HTTP surfaces local history budget, preserves replay and does not write a seventeenth source',async t=>{
 const f=await setup(t),first=(await f.send()).json();for(let i=1;i<16;i++){const r=await f.send('',f.bytes,{'idempotency-key':randomUUID()});assert.equal(r.statusCode,201,r.body)}const denied=await f.send('',f.bytes,{'idempotency-key':randomUUID()});assert.equal(denied.statusCode,409,denied.body);assert.match(denied.json().detail,/history admission limit/);assert.equal(f.calls.writes,16);assert.equal((await f.send()).json().id,first.id);assert.equal((await f.send('/creation-outcome',f.proof)).json().state,'committed');assert.equal(f.calls.writes,16);
});
test('concurrent HTTP upload replay produces one asset while a concurrent cancel returns a truthful terminal outcome',async t=>{
 const f=await setup(t),results=await Promise.all([f.send(),f.send(),f.send('/creation-cancel',f.proof)]);const uploaded=results.slice(0,2),cancel=results[2];assert.equal(cancel.statusCode,200,cancel.body);if(cancel.json().state==='cancelled'){for(const r of uploaded)assert.equal(r.statusCode,409,r.body);assert.equal(f.calls.writes,0)}else{assert.equal(cancel.json().state,'committed');for(const r of uploaded){assert.equal(r.statusCode,201,r.body);assert.equal(r.json().id,cancel.json().asset.id)}assert.equal(f.calls.writes,1)}assert.equal((await f.send('/creation-outcome',f.proof)).json().state,cancel.json().state);
});
