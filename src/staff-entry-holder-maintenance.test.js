import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryDirectory} from './staff-entry-client-directory.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,reviewerId as clientId,batchId,deferred} from './staff-import-center-test-fixture.js';

async function setup(t){
  const doc=sourceDocument('en'),root=doc.createElement('main');root.ownerDocument=doc;doc.body.append(root);
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}};
  const parent={id:clientId,status:'active',displayName:'Synthetic client',version:1};
  const state={caps:['clients.read','clients.write','claims.write'],scope:1,writes:[],messages:[],intents:[],
    record:{id:claimId,clientId,status:'active',displayName:'Synthetic twin',version:3},cursorLog:[]};
  const storeMap=new Map(),store={get length(){return storeMap.size;},key:i=>[...storeMap.keys()][i],getItem:k=>storeMap.get(k)??null,setItem:(k,v)=>storeMap.set(k,v),removeItem:k=>storeMap.delete(k)};
  const sdk={read:async()=>{const r={...state.record};await state.delay?.promise;return r;},write:async(c,kind,id,version,fields,key)=>{
    state.writes.push({c,kind,id,version,fields,key});
    if(state.conflict){state.conflict=false;state.record={...state.record,version:version+1};throw Object.assign(Error(),{status:412});}
    state.record={...state.record,...fields,version:version+1};await state.ack?.promise;if(state.lost)throw Error('Synthetic uncertain outcome');return {...state.record};
  },intent:async(c,kind,id,version,key,mode)=>{state.intents.push({c,kind,id,version,key,mode});return {state:'committed',recordId:id};}};
  const api={readCapabilitiesSnapshot:async()=>({role:auth.selectedAgency.role,capabilities:[...state.caps],accessPolicyVersion:state.scope,accessPolicy:{}}),
    readClients:async()=>({items:[parent],nextCursor:null}),readClient:async()=>({...parent}),readProperties:async()=>({items:[],nextCursor:null}),
    readPolicyholders:async(c,q)=>{state.cursorLog.push(q);return {items:q.status===state.record.status?[{...state.record},{...state.record,id:batchId}]:[],nextCursor:null};},
    clientAssets:()=>({}),clientPolicyholders:()=>sdk};
  const view=mountStaffEntryDirectory({workspace:root,current:()=>true,getContext:()=>auth,clientFor:()=>api,
    storage:()=>store,t:(_es,en)=>en,onSessionExpired:()=>{}});t.after(()=>view.dispose());
  const by=(key,val)=>root.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,key)&&(val===undefined||n.dataset[key]===val));
  const wait=(key,val)=>waitShared(()=>by(key,val)),click=(key,val)=>{const n=by(key,val);assert.ok(n,key);n.events.click();};
  await wait('staffDirectoryClient',clientId);click('staffDirectoryClient',clientId);await wait('staffDirectoryTab','policyholders');click('staffDirectoryTab','policyholders');
  await wait('staffDirectoryHolder',claimId);click('staffDirectoryHolder',claimId);await wait('staffHolderArchive');
  return {state,storeMap,by,wait,click,text:()=>sharedText(root)};
}
test('holder confirmation rechecks the exact version, clears a rejected 412 marker and requires a fresh review',async t=>{
  const h=await setup(t);h.click('staffHolderArchive');await h.wait('staffHolderConfirm');
  h.state.conflict=true;h.click('staffHolderConfirm');await h.wait('staffHolderArchive');assert.match(h.text(),/changed.*Review the current version/);
  assert.equal(h.storeMap.size,0);assert.equal(h.state.writes.length,1);assert.equal(h.state.writes[0].version,3);
  h.click('staffHolderArchive');await h.wait('staffHolderConfirm');h.click('staffHolderConfirm');await h.wait('staffHolderReactivate');
  assert.equal(h.state.writes[1].version,4);assert.notEqual(h.state.writes[0].key,h.state.writes[1].key);assert.equal(h.state.record.version,5);
});
test('lost holder acknowledgement reconciles the original journal by GET and distinguishes the current later version',async t=>{
  const h=await setup(t);h.click('staffHolderArchive');await h.wait('staffHolderConfirm');h.state.lost=true;
  h.click('staffHolderConfirm');await h.wait('staffHolderRecover');const [saved]=h.storeMap.values();const marker=JSON.parse(saved);
  assert.equal(marker.expectedVersion,3);assert.equal(marker.targetId,claimId);assert.ok(!saved.includes('Synthetic twin'));
  h.state.record={...h.state.record,version:6,displayName:'Subsequent name'};h.click('staffHolderRecover');await h.wait('staffHolderReactivate');
  assert.equal(h.storeMap.size,0);assert.match(h.text(),/Subsequent name/);assert.match(h.text(),/Version 6/);assert.match(h.text(),/Reviewed version 3/);
  assert.equal(h.state.writes.length,1);assert.deepEqual(h.state.intents,[{c:clientId,kind:'update',id:claimId,version:3,key:marker.key,mode:'read'}]);
});
test('holder detail retires a late editor read when row authority is withdrawn while client access survives',async t=>{
  const h=await setup(t);h.state.delay=deferred();h.click('staffHolderEdit');await flushShared();
  h.state.caps=['clients.read'];h.state.scope++;h.state.delay.resolve();
  await h.wait('staffDirectoryTab','properties');assert.ok(!h.by('staffDirectoryTab','policyholders'));assert.ok(!h.by('staffHolderName'));
  assert.ok(!h.text().includes('Synthetic twin'));assert.equal(h.state.writes.length,0);
});

test('revoking write access during the successful PATCH leaves its marker for the original receipt',async t=>{
  const h=await setup(t);h.click('staffHolderArchive');await h.wait('staffHolderConfirm');
  h.state.ack=deferred();h.click('staffHolderConfirm');await waitShared(()=>h.state.writes.length===1);
  const [before]=h.storeMap.values();assert.ok(before);
  h.state.caps=['clients.read','claims.write'];h.state.scope++;h.state.ack.resolve();await h.wait('staffDirectoryTab','policyholders');
  assert.deepEqual([...h.storeMap.values()],[before]);assert.equal(h.state.writes.length,1);assert.equal(h.state.intents.length,0);
});
