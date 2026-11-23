import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaffDocumentCreationSdk} from './staff-document-creation-sdk.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
const agency='11111111-1111-4111-8111-111111111111',claim='c1940000-1111-4111-8111-111111111111',documentId='d1940000-1111-4111-8111-111111111111',key='T2194-OPAQUE-nonce-1234';
const outcome=(state='unknown')=>({claimId:claim,state,documentId:state==='created'?documentId:null});
const record=()=>({id:documentId,claimId:claim,documentType:'estimate',fileName:'Synthetic <b>metadata</b>.pdf',mediaType:'application/pdf',byteSize:32,classification:'internal',scanStatus:'not_uploaded',status:'metadata_only',visibility:'internal',policyholderId:null,templateSource:null,version:1,visibilityRevision:1,createdAt:'2026-11-17T00:00:00Z',updatedAt:'2026-11-17T00:00:00Z'});
const response=(body,status=200)=>({status,json:async()=>body});
function fixture(make){let active=true;const calls=[],options={agencyId:agency,current:()=>active,fetchImpl:async(p,o)=>{calls.push({p,o});return make(p,o);}},sdk=createStaffDocumentCreationSdk(options);return {sdk,calls,options,setActive:v=>active=v};}
test('Document intent GET and explicit cancellation preserve nonce, canonical scope and exact same-origin options',async()=>{
 const h=fixture((p)=>response(outcome(p.endsWith('/cancel')?'cancelled':'unknown')));assert.deepEqual(await h.sdk.readIntent(claim.toUpperCase(),key),outcome());assert.deepEqual(await h.sdk.cancelIntent(claim.toUpperCase(),key),outcome('cancelled'));
 const base='/v1/claims/'+claim+'/document-creation-intent',headers={accept:'application/json','x-ocs-agency-id':agency,'idempotency-key':key};assert.deepEqual(h.calls,[{p:base,o:{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers}},{p:base+'/cancel',o:{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{...headers,'content-type':'application/json'},body:'{}'}}]);
});
test('Closed immutable outcomes reject extra data, contradictory identity/state, arrays and accessor payloads',async()=>{
 for(const body of [outcome('unknown'),outcome('created'),outcome('cancelled')]){const h=fixture(()=>response(body)),got=await h.sdk.readIntent(claim,key);assert.deepEqual(got,body);assert.ok(Object.isFrozen(got));}
 let accessed=false;const accessor=Object.defineProperty({...outcome()},'state',{enumerable:true,get(){accessed=true;return'unknown';}});
 for(const body of [{...outcome(),claimId:agency},{...outcome(),private:'PRIVATE'},{...outcome(),state:'committed'},{...outcome(),documentId}, {...outcome('created'),documentId:null},{...outcome(),documentId:undefined},[],accessor,Object.create(outcome()),Object.defineProperty({...outcome()},'state',{value:'unknown',enumerable:false})])await assert.rejects(fixture(()=>response(body)).sdk.readIntent(claim,key),{code:'STAFF_DOCUMENT_CREATE_INVALID'});assert.equal(accessed,false);
});
test('Document outcome inputs fail before I/O, with valid opaque non-UUID nonce unchanged',async()=>{
 const h=fixture(()=>response(outcome()));for(const args of [[agency,'short'],[null,key],['bad',key],[claim,'x'.repeat(129)],[claim,'x'.repeat(15)],[claim,key+'\n']])for(const action of ['readIntent','cancelIntent'])await assert.rejects(h.sdk[action](...args));assert.equal(h.calls.length,0);await h.sdk.readIntent(claim,'x'.repeat(16));await h.sdk.readIntent(claim,'x'.repeat(128));assert.equal(h.calls.length,2);
});
test('Current record reuses exact document projection, binds both IDs and never uploads or stores data',async()=>{
 const h=fixture(()=>response(record())),got=await h.sdk.readRecord(claim.toUpperCase(),documentId.toUpperCase());assert.equal(got.fileName,'Synthetic <b>metadata</b>.pdf');assert.ok(Object.isFrozen(got));assert.deepEqual(h.calls,[{p:'/v1/claims/'+claim+'/documents/'+documentId,o:{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:'application/json','x-ocs-agency-id':agency}}}]);for(const body of [{...record(),id:agency},{...record(),claimId:agency},{...record(),extra:'PRIVATE'}])await assert.rejects(fixture(()=>response(body)).sdk.readRecord(claim,documentId));
});
test('Context is checked before fetch, after response and after asynchronous JSON projection',async()=>{
 const early=fixture(()=>response(outcome()));for(const value of [false,1,'true',null]){early.setActive(value);await assert.rejects(early.sdk.readIntent(claim,key),{code:'STAFF_DOCUMENT_CREATE_CONTEXT_CHANGED'});}assert.equal(early.calls.length,0);
 let release;const pendingResponse=new Promise(r=>release=r),h=fixture(()=>pendingResponse),pending=h.sdk.cancelIntent(claim,key);h.setActive(false);release(response(outcome('cancelled')));await assert.rejects(pending,{code:'STAFF_DOCUMENT_CREATE_CONTEXT_CHANGED'});
 let late;late=fixture(()=>({status:200,json:async()=>{late.setActive(false);return outcome();}}));await assert.rejects(late.sdk.readIntent(claim,key),{code:'STAFF_DOCUMENT_CREATE_CONTEXT_CHANGED'});
});
test('Errors remain opaque, error JSON is not read and unexpected statuses never synthesize outcomes or retry',async()=>{
 for(const status of [400,401,403,404,409,422,503]){let parsed=false;const h=fixture(()=>({status,json:async()=>{parsed=true;throw Error('PRIVATE');}}));await assert.rejects(h.sdk.cancelIntent(claim,key),e=>e.status===status&&!e.message.includes('PRIVATE'));assert.equal(parsed,false);assert.equal(h.calls.length,1);}
 for(const status of [0,201,202,204,302])await assert.rejects(fixture(()=>response(outcome(),status)).sdk.readIntent(claim,key),{code:'STAFF_DOCUMENT_CREATE_INVALID'});
 for(const make of [async()=>{throw Error('PRIVATE');},()=>({status:200,json:async()=>{throw Error('PRIVATE');}})]){const h=fixture(make);await assert.rejects(h.sdk.readIntent(claim,key),e=>!e.message.includes('PRIVATE'));assert.equal(h.calls.length,1);}
});
test('Existing workspace exposes the same current-bound recovery SDK without touching its metadata creation method',async()=>{
 const h=fixture(()=>response(outcome())),workspace=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:h.options.fetchImpl}),sdk=await workspace.documentCreation({current:()=>true});assert.deepEqual(await sdk.readIntent(claim,key),outcome());assert.equal(h.calls.length,1);assert.ok(Object.isFrozen(sdk));await assert.rejects(workspace.documentCreation({current:null}));
});
