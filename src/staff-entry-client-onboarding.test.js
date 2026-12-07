import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryDirectory} from './staff-entry-client-directory.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {sharedText,waitShared} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,reviewerId as id,batchId,claimId,deferred} from './staff-import-center-test-fixture.js';

async function setup(t,lang='en'){
  const doc=sourceDocument(lang),root=doc.createElement('div');root.ownerDocument=doc;doc.body.append(root);
  const data=new Map(),store={getItem:k=>data.get(k)??null,removeItem:k=>data.delete(k),setItem:(k,v)=>data.set(k,v)};
  const state={caps:['clients.read','clients.write','claims.write'],contact:'visible',writes:[],lookups:0},
    auth={mode:'workspace-unavailable',selectedAgency:{role:'adjuster',agencyId,membershipId}};
  const row={id,status:'active',displayName:'Synthetic Name',email:'synthetic@example.invalid',phone:'555-0100',version:1};
  const api={
    readCapabilitiesSnapshot:async()=>({role:'adjuster',capabilities:[...state.caps],accessPolicyVersion:1,accessPolicy:{clientContactVisibility:state.contact}}),
    readClients:async()=>({items:[row],nextCursor:null}),readCustomFields:async()=>[],
    readProperties:async()=>({items:[{id:batchId,status:'active',clientId:id,addressLine1:'Synthetic address',city:'Test',region:'FL',postalCode:'12345'}],nextCursor:null}),
    readClient:async()=>({...row}),createClient:async(body,key)=>{state.writes.push({body,key});throw Error('Lost synthetic acknowledgment');},
    readClientCreateAttempt:async key=>{state.lookups++;assert.equal(key,state.writes[0].key);return {status:'committed',clientId:id};},
    updateClient:async(clientId,version,body,key)=>{assert.equal(clientId,id);assert.equal(version,row.version);state.writes.push({body,key});
      Object.assign(row,body,{version:version+1});if(state.loseUpdate)throw Error('Lost synthetic acknowledgment');return row;},
    readClientUpdateIntent:async(clientId,{version},key)=>{assert.equal(clientId,id);assert.equal(version,1);assert.equal(key,state.writes[0].key);
      state.lookups++;return {state:'committed',clientId,version};}};
  let host;
  const by=(k,v)=>root.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,k)&&(v===undefined||n.dataset[k]===v));
  const wait=(k,v)=>waitShared(()=>by(k,v)),click=(k,v)=>{const b=by(k,v);assert.ok(b,k+': '+v);assert.equal(b.disabled,false);b.events.click();};
  async function reload(){host?.dispose();host=mountStaffEntryDirectory({workspace:root,current:()=>true,getContext:()=>auth,clientFor:()=>api,
    t:(es,en)=>lang==='en'?en:es,onSessionExpired:()=>assert.fail(),storage:()=>store});await wait('staffDirectoryClient',id);}
  async function profile(){click('staffDirectoryClient',id);await wait('staffDirectoryProfile',id);}
  function submit(k,v){let n=by(k,v);while(n.tagName!=='form')n=n.parent;n.events.submit({preventDefault(){}});}
  function input(k,v,value){const n=by(k,v);n.value=value;n.events.input();}
  await reload();t.after(()=>host.dispose());return {api,state,doc,root,data,by,wait,click,input,submit,reload,profile};
}
test('a lost client creation acknowledgment recovers the exact profile after reload, only with write access',async t=>{
  const h=await setup(t,'es');h.click('staffDirectoryCreate');await waitShared(()=>h.by('clientIntakeFocus','save')?.disabled===false);
  assert.equal(h.doc.activeElement,h.by('clientIntakeFocus','displayName'));
  h.input('clientIntakeFocus','displayName','Synthetic new client');h.submit('clientIntakeFocus','save');
  await waitShared(()=>h.state.writes.length===1);assert.doesNotMatch([...h.data.values()].join(),/Synthetic new client/);
  h.state.caps=['clients.read'];await h.reload();assert.equal(h.by('staffDirectoryCreate'),undefined);assert.equal(h.state.lookups,0);
  h.state.caps.push('clients.write');await h.reload();h.click('staffDirectoryCreate');await h.wait('staffDirectoryProfile',id);
  assert.equal(h.state.lookups,1);assert.equal(h.state.writes.length,1);assert.equal(h.data.size,0);
});
test('withdrawn contact visibility between review and confirmation clears sensitive review without PATCH',async t=>{
  const h=await setup(t);await h.profile();h.click('staffDirectoryEdit');await h.wait('clientEditFocus','review');
  h.submit('clientEditFocus','review');await h.wait('clientEditFocus','confirm');assert.match(sharedText(h.root),/synthetic@example/);
  h.state.contact='hidden';h.click('clientEditFocus','confirm');await h.wait('staffDirectoryProfile');
  assert.doesNotMatch(sharedText(h.root),/synthetic@example/);assert.equal(h.state.writes.length,0);assert.equal(h.data.size,0);
  h.click('staffDirectoryEdit');await h.wait('clientEditFocus','review');assert.equal(h.by('clientEditFocus','email'),undefined);
  h.input('clientEditFocus','displayName','Synthetic correction');h.submit('clientEditFocus','review');h.click('clientEditFocus','confirm');
  await h.wait('staffDirectoryProfile');assert.deepEqual(h.state.writes[0].body,{displayName:'Synthetic correction'});
});
test('read-only membership recovers an opaque, committed edit without sending a second PATCH or cancellation',async t=>{
  const h=await setup(t);await h.profile();h.state.loseUpdate=true;
  h.click('staffDirectoryEdit');await h.wait('clientEditFocus','review');h.input('clientEditFocus','displayName','Private correction');
  h.submit('clientEditFocus','review');h.click('clientEditFocus','confirm');await h.wait('clientEditFocus','retry');
  assert.doesNotMatch([...h.data.values()].join(),/Private correction|555-0100|synthetic@example/);
  h.state.caps=['clients.read'];await h.reload();await h.profile();
  for(const k of ['staffDirectoryEdit','staffDirectoryNewProperty','staffDirectoryNewPolicy','staffDirectoryNewHolder'])assert.equal(h.by(k),undefined);
  h.click('staffDirectoryUpdateRecover');await h.wait('staffDirectoryProfile');assert.equal(h.state.lookups,1);
  assert.equal(h.state.writes.length,1);assert.equal(h.data.size,0);assert.equal(h.by('staffDirectoryUpdateRecover'),undefined);
});
test('policyholder needs claims.write and a stale directory control rechecks authority before opening',async t=>{
  const h=await setup(t);h.state.caps=['clients.read','clients.write'];await h.profile();
  assert.ok(h.by('staffDirectoryNewPolicy',batchId));assert.ok(h.by('staffDirectoryNewProperty'));assert.equal(h.by('staffDirectoryNewHolder'),undefined);
  h.state.caps=['clients.read'];h.click('staffDirectoryNewPolicy',batchId);await h.wait('staffDirectoryProfile');
  assert.equal(h.by('staffDirectoryNewPolicy'),undefined);assert.equal(h.by('clientRelationFocus','asset:review'),undefined);assert.equal(h.state.writes.length,0);
});
test('creating a holder opens the verified active list and focuses the saved holder, including after lost acknowledgment',async t=>{
  for(const lose of [false,true]){
    const h=await setup(t);let key=null;
    const principal={id:batchId,clientId:id,displayName:'Primary synthetic holder',status:'active',version:1},
      additional={...principal,id:claimId,displayName:'Additional synthetic holder'};
    h.api.clientAssets=()=>({});
    h.api.clientPolicyholders=()=>({write:async(clientId,kind,target,version,body,nonce)=>{
      assert.equal(clientId,id);assert.equal(kind,'create');assert.equal(key,null);assert.deepEqual(body,{displayName:additional.displayName});
      key=nonce;if(lose)throw Error('Lost acknowledgment');return additional;
    },read:async()=>additional,intent:async(clientId,kind,target,version,nonce,mode)=>{
      assert.equal(key,nonce);assert.equal(mode,'read');h.state.lookups++;return {state:'committed',recordId:additional.id};}});
    h.api.readPolicyholders=async(clientId,options)=>{assert.equal(clientId,id);assert.deepEqual(options,{cursor:null,limit:25,status:'active'});
      return {items:[principal,additional],nextCursor:null};};
    await h.profile();h.click('staffDirectoryNewHolder');await h.wait('clientRelationFocus','asset:review');
    h.input('clientRelationFocus','asset:field:displayName',additional.displayName);
    h.submit('clientRelationFocus','asset:review');await h.wait('clientRelationFocus','asset:confirm');
    assert.equal(h.doc.activeElement,h.by('clientRelationFocus','asset:confirm'));h.click('clientRelationFocus','asset:confirm');
    if(lose){await h.wait('clientAssetMessage','uncertain');assert.doesNotMatch([...h.data.values()].join(),/Additional synthetic holder/);
      await h.reload();await h.profile();h.click('staffDirectoryAssetRecover');}
    await h.wait('staffDirectoryRelated',additional.id);assert.equal(h.state.lookups,lose?1:0);
    assert.equal(h.doc.activeElement,h.by('staffDirectoryRelated',additional.id));assert.match(sharedText(h.root),/Policyholder saved/);
    assert.equal(h.by('staffDirectoryTab','policyholders').attrs['aria-pressed'],'true');assert.ok(h.by('staffDirectoryRelated',principal.id));
    assert.equal(h.data.size,0);
  }
});
test('active holder pagination discards a held response after leaving and returns to readable properties on claims.write loss',async t=>{
  const h=await setup(t),hold=deferred();let reads=0;
  const holder={id:claimId,clientId:id,displayName:'Private holder',status:'active',version:1};
  h.api.readPolicyholders=async(clientId,{cursor})=>{assert.equal(clientId,id);reads++;
    if(cursor){await hold.promise;return {items:[holder],nextCursor:null};}return {items:[holder],nextCursor:'next'};};
  h.state.caps=['clients.read','claims.write'];await h.profile();assert.ok(!h.by('staffDirectoryNewHolder'));
  h.click('staffDirectoryTab','policyholders');await h.wait('staffDirectoryRelatedNext');h.click('staffDirectoryRelatedNext');
  await waitShared(()=>reads===2);h.click('staffDirectoryBackList');await h.wait('staffDirectoryClient');hold.resolve();await h.profile();
  assert.doesNotMatch(sharedText(h.root),/Private holder/);h.click('staffDirectoryTab','policyholders');await h.wait('staffDirectoryRelated',claimId);
  h.state.caps=['clients.read'];h.click('staffDirectoryTab','policyholders');await h.wait('staffDirectoryRelated',batchId);
  assert.doesNotMatch(sharedText(h.root),/Private holder/);assert.equal(h.by('staffDirectoryTab','policyholders'),undefined);
  assert.equal(h.by('staffDirectoryTab','properties').attrs['aria-pressed'],'true');
});
