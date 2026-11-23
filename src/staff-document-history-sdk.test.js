import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaffDocumentHistorySdk} from './staff-document-history-sdk.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
const agency='11111111-1111-4111-8111-111111111111',claim='c2010000-1111-4111-8111-111111111111',documentId='d2010000-1111-4111-8111-111111111111',version='e2010000-1111-4111-8111-111111111111';
const item=()=>({id:version,documentRevisionAtObservation:19,fileName:'Synthetic <b>literal</b>.pdf',mediaType:'application/pdf',byteSize:42,documentType:'estimate',classification:'internal',origin:'migration_observation',observedAt:'2026-11-17T01:02:03.123456+00:00',isCurrent:true});
const body=()=>({claimId:claim,documentId,historyCoverage:'observed_artifacts',items:[item()],nextCursor:null});
const response=(value=body(),status=200)=>({status,json:async()=>value});
function fixture(make=()=>response()){let active=true;const calls=[],sdk=createStaffDocumentHistorySdk({agencyId:agency,current:()=>active,fetchImpl:async(p,o)=>{calls.push({p,o});return make(p,o);}});return{sdk,calls,setActive:v=>active=v};}
test('History SDK sends only explicit canonical GET pages and deeply freezes honest literal metadata',async()=>{
 const raw=body(),f=fixture(()=>response(raw)),page=await f.sdk.readPage(claim.toUpperCase(),documentId.toUpperCase(),{cursor:'opaque/+==',limit:1});assert.deepEqual(page,raw);assert.ok(Object.isFrozen(page)&&Object.isFrozen(page.items)&&Object.isFrozen(page.items[0]));raw.items[0].fileName='changed';raw.items.push(item());assert.equal(page.items[0].fileName,'Synthetic <b>literal</b>.pdf');assert.equal(page.items.length,1);
 assert.deepEqual(f.calls,[{p:'/v1/claims/'+claim+'/documents/'+documentId+'/versions?limit=1&cursor=opaque%2F%2B%3D%3D',o:{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:'application/json','x-ocs-agency-id':agency}}}]);assert.deepEqual(Object.keys(f.sdk),['readPage','downloadArtifact']);
});
test('History SDK rejects foreign identity, unknown coverage, private keys, malformed values, duplicates and overlong pages',async()=>{
 const bad=[{...body(),claimId:agency},{...body(),documentId:agency},{...body(),historyCoverage:'complete'},{...body(),storageKey:'PRIVATE'},{...body(),nextCursor:''},{...body(),nextCursor:'x'.repeat(501)},{...body(),nextCursor:'opaque\n'},{...body(),items:[item(),item()]}];
 for(const fields of [{id:'bad'},{documentRevisionAtObservation:0},{documentRevisionAtObservation:1.1},{byteSize:0},{byteSize:52428801},{byteSize:null},{fileName:''},{fileName:'x'.repeat(256)},{mediaType:''},{documentType:''},{classification:'public'},{origin:'uploaded'},{isCurrent:1},{observedAt:'yesterday'},{observedAt:'2026-02-30T01:02:03Z'},{observedAt:'2026-11-17'},{observedAt:'2026-11-17T24:02:03Z'},{blobOrdinal:1},{contentSha256:'PRIVATE'}])bad.push({...body(),items:[{...item(),...fields}]});
 const two=[item(),{...item(),id:agency}];bad.push({...body(),items:two});for(const raw of bad)await assert.rejects(fixture(()=>response(raw)).sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_INVALID'});
 await assert.rejects(fixture(()=>response({...body(),items:[item(),{...item(),id:agency,isCurrent:false}]})).sdk.readPage(claim,documentId,{limit:1}));
 assert.deepEqual((await fixture(()=>response({...body(),items:[],nextCursor:null})).sdk.readPage(claim,documentId)).items,[]);
});
test('History SDK never invokes payload getters or accepts hidden/symbol/prototype/sparse array fields',async()=>{
 let accessed=false;const access=Object.defineProperty({...item()},'fileName',{enumerable:true,get(){accessed=true;return'PRIVATE';}}),array=[];Object.defineProperty(array,'0',{enumerable:true,get(){accessed=true;return item();}});const sparse=Array(1);sparse['00']=item();const extra=[item()];extra.secret='PRIVATE';
 const raws=[Object.create(body()),Object.defineProperty(body(),'claimId',{value:claim,enumerable:false}),{...body(),[Symbol('secret')]:'PRIVATE'}, {...body(),items:[access]},{...body(),items:array},{...body(),items:Array(1)},{...body(),items:sparse},{...body(),items:extra}];
 for(const raw of raws)await assert.rejects(fixture(()=>response(raw)).sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_INVALID'});assert.equal(accessed,false);
});
test('Invalid history inputs fail before IO; bounds support explicit limit100 and opaque500',async()=>{
 const f=fixture();for(const args of [[null,documentId],[claim,'bad'],[claim,documentId,{limit:0}],[claim,documentId,{limit:101}],[claim,documentId,{limit:1.5}],[claim,documentId,{cursor:12}],[claim,documentId,{cursor:''}]])await assert.rejects(f.sdk.readPage(...args));assert.equal(f.calls.length,0);await f.sdk.readPage(claim,documentId,{limit:100,cursor:'x'.repeat(500)});assert.equal(f.calls.length,1);
});
test('History lease rejects before fetch, after response, after JSON and after rejected asynchronous work',async()=>{
 const early=fixture();for(const value of [false,1,'true',null]){early.setActive(value);await assert.rejects(early.sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});}assert.equal(early.calls.length,0);
 for(const stage of ['fetch','json','fetch-reject','json-reject']){let f;f=fixture(async()=>{if(stage.startsWith('fetch')){f.setActive(false);if(stage.endsWith('reject'))throw Error('PRIVATE');return response();}return{status:200,json:async()=>{f.setActive(false);if(stage.endsWith('reject'))throw Error('PRIVATE');return body();}}});await assert.rejects(f.sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});assert.equal(f.calls.length,1);}
});
test('History errors preserve status only, reject unexpected success and never retry or parse private error bodies',async()=>{
 for(const status of [401,403,404,409,429,500,503]){const f=fixture(()=>({status,json:async()=>{throw Error('PRIVATE');}}));await assert.rejects(f.sdk.readPage(claim,documentId),e=>e.status===status&&!e.message.includes('PRIVATE'));assert.equal(f.calls.length,1);}
 for(const status of [201,204,302,399,600,undefined])await assert.rejects(fixture(()=>({status,json:async()=>body()})).sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_INVALID'});
 const f=fixture(()=>{throw Error('PRIVATE');});await assert.rejects(f.sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_UNCONFIRMED'});assert.equal(f.calls.length,1);
});
test('Original workspace lazy history factory checks lease before/after import and retained nested readers preserve it',async()=>{
 let active=true,calls=0;const workspace=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async()=>{calls++;return response();}}),current=()=>active;
 const pending=workspace.documentHistory({current});active=false;await assert.rejects(pending,{code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});assert.equal(calls,0);await assert.rejects(workspace.documentHistory({current}),{code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});
 active=true;const sdk=await workspace.documentHistory({current});await sdk.readPage(claim,documentId);active=false;await assert.rejects(sdk.readPage(claim,documentId),{code:'STAFF_DOCUMENT_HISTORY_CONTEXT_CHANGED'});assert.equal(calls,1);
});
