import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStaffClaimsWorkspace } from './staff-claims-workspace.js';
const agency='11111111-1111-4111-8111-111111111111',id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',key='synthetic-view-intent-1234';
const input=()=>({name:'Synthetic view',configuration:{schemaVersion:1,q:'Synthetic',status:'open',clientId:null,sort:'updated_desc',columns:['claimNumber','status']}});
const row=()=>({id,...input(),version:2,createdAt:'2026-11-12T12:00:00.000Z',updatedAt:'2026-11-12T12:01:00.000Z'});
function sdk(body,status=200){const calls=[];return {calls,client:createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async(path,options)=>{calls.push({path,options});return {ok:status>=200&&status<300,status,json:async()=>typeof body==='function'?body():body};}})};}
test('personal view SDK dispatches own-scope CRUD with immutable records and bodyless versioned deletion',async()=>{
 const fake=sdk(row()),r=await fake.client.readPersonalClaimView(id.toUpperCase());assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.configuration)&&Object.isFrozen(r.configuration.columns));assert.equal(r.id,id);assert.equal(fake.calls[0].path,'/v1/claim-views/'+id);
 const captured=input(),created=await fake.client.createPersonalClaimView(captured,key);captured.configuration.columns.push('region');assert.equal(created.configuration.columns.length,2);
 await fake.client.updatePersonalClaimView(id,1,input(),key);const update=fake.calls.at(-1);assert.equal(update.options.method,'PATCH');assert.equal(update.options.headers['if-match'],'"1"');assert.equal(update.options.headers['idempotency-key'],key);
 const deleted=sdk({id,status:'deleted',version:3});assert.deepEqual(await deleted.client.deletePersonalClaimView(id,2,key),{id,status:'deleted',version:3});assert.equal(deleted.calls[0].options.method,'DELETE');assert.equal(deleted.calls[0].options.body,undefined);assert.equal(deleted.calls[0].options.headers['content-type'],undefined);
 for(const call of [...fake.calls,...deleted.calls]){assert.equal(call.options.credentials,'same-origin');assert.equal(call.options.cache,'no-store');assert.equal(call.options.redirect,'error');assert.equal(call.options.headers['x-ocs-agency-id'],agency);assert.ok(!Object.keys(call.options.headers).some(k=>/authorization|demo.actor/i.test(k)));}
});
test('personal view SDK rejects authority and invalid mutation input before any request',async()=>{
 const fake=sdk(row());for(const fn of [()=>fake.client.createPersonalClaimView({...input(),agencyId:agency},key),()=>fake.client.createPersonalClaimView(input(),'short'),()=>fake.client.updatePersonalClaimView(id,0,input(),key),()=>fake.client.deletePersonalClaimView('wrong',1,key),()=>fake.client.updatePersonalClaimView(id,1,{...input(),configuration:{...input().configuration,columns:['mortgage']}},key),()=>fake.client.readPersonalClaimViewCreationIntent('short')])await assert.rejects(fn);
 assert.equal(fake.calls.length,0);
});
test('personal view SDK snapshots the exact create input before awaiting transport and uses no automatic retry',async()=>{
 let release,requests=0,wire;const waiting=new Promise(r=>release=r),client=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async(path,options)=>{requests++;wire=options.body;await waiting;throw Error('Synthetic lost acknowledgement');}}),fields=input(),pending=client.createPersonalClaimView(fields,key);fields.name='Changed after dispatch';fields.configuration.q='Changed after dispatch';release();await assert.rejects(pending,/lost acknowledgement/);assert.equal(requests,1);assert.deepEqual(JSON.parse(wire),input());
});
test('personal view SDK validates list envelopes, duplicate IDs and record dates without retaining extra fields',async()=>{
 const fake=sdk({items:[row()]});const page=await fake.client.listPersonalClaimViews();assert.equal(fake.calls[0].path,'/v1/claim-views');assert.ok(Object.isFrozen(page)&&Object.isFrozen(page.items));
 for(const value of [{items:new Array(1)},{items:[row()],owner:agency},{items:[row(),row()]},{items:Array.from({length:101},()=>row())},{items:[{...row(),createdAt:'2026-02-30T12:00:00Z'}]},{items:[{...row(),updatedAt:'tomorrow'}]},{items:[{...row(),name:'Synthetic\n'}]},{items:[{...row(),configuration:{...input().configuration,rows:[]}}]}])await assert.rejects(()=>sdk(value).client.listPersonalClaimViews(),/validación/);
});
test('personal view SDK rejects cross-record response IDs, replay tombstones with fields, and unsafe versions',async()=>{
 for(const value of [{...row(),id:agency},{...row(),version:0},{...row(),version:1.5},{...row(),ownerMembershipId:id}])await assert.rejects(()=>sdk(value).client.readPersonalClaimView(id),/validación/);
 for(const value of [{id:agency,status:'deleted',version:3},{id,status:'active',version:3},{id,status:'deleted',version:3,name:'Synthetic'},{id,status:'deleted',version:0}])await assert.rejects(()=>sdk(value).client.deletePersonalClaimView(id,2,key),/validación/);
});
test('personal view SDK reads and fences only minimal creation intent states with the original nonce',async()=>{
 for(const [state,viewId]of [['unknown',null],['created',id],['deleted',null],['cancelled',null]]){
  const fake=sdk({state,viewId});assert.deepEqual(await fake.client.readPersonalClaimViewCreationIntent(key),{state,viewId});assert.deepEqual(await fake.client.cancelPersonalClaimViewCreationIntent(key),{state,viewId});assert.equal(fake.calls[0].path,'/v1/claim-views/creation-intent');assert.equal(fake.calls[0].options.headers['idempotency-key'],key);assert.equal(fake.calls[1].path,'/v1/claim-views/creation-intent/cancel');assert.equal(fake.calls[1].options.method,'POST');assert.deepEqual(JSON.parse(fake.calls[1].options.body),{});
 }
 for(const value of [{state:'created',viewId:null},{state:'unknown',viewId:id},{state:'deleted',viewId:id},{state:'cancelled',viewId:null,name:'Synthetic'},{state:'pending',viewId:null}])await assert.rejects(()=>sdk(value).client.readPersonalClaimViewCreationIntent(key),/validación/);
});
test('personal view SDK propagates expiry, denial, stale versions and quota errors without exposing server details',async()=>{
 for(const status of [401,403,404,409,412,422,503]){const fake=sdk({detail:'PRIVATE synthetic value'},status);await assert.rejects(()=>fake.client.updatePersonalClaimView(id,2,input(),key),error=>error.status===status&&!error.message.includes('PRIVATE'));assert.equal(fake.calls.length,1);}
});
test('personal view SDK hides malformed response parser content while leaving a failed create unresolved',async()=>{
 let requests=0;const client=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async()=>{requests++;return {status:200,ok:true,json:async()=>{throw Error('PRIVATE synthetic malformed response');}}}});
 for(const action of [()=>client.listPersonalClaimViews(),()=>client.createPersonalClaimView(input(),key)])await assert.rejects(action,error=>/validación/.test(error.message)&&!error.message.includes('PRIVATE')&&error.status===undefined);
 assert.equal(requests,2);
});
