import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryClaimHolders} from './staff-entry-claim-holders.js';
import {prepareClaimUpdate} from './claim-update-journal.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,batchId,reviewerId as clientId,deferred} from './staff-import-center-test-fixture.js';

const id=n=>'78000000-1111-4111-8111-'+n.toString().padStart(12,'0');
const person=(n,name,status='active')=>({id:id(n),clientId,version:1,displayName:name,status});
const primary=person(1,'Existing'),archived=person(2,'Retired','archived'),first=person(3,'Synthetic Name'),second=person(4,'Synthetic Name');
function fixture(t,overrides={}){
 const doc=sourceDocument('en'),target=doc.createElement('div');target.ownerDocument=doc;doc.body.append(target);
 const identity={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}},map=new Map();
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const state={ids:[archived.id,primary.id],version:3,read:true,customers:true,write:true,calls:[],gets:[],fences:[],writes:[],...overrides};
 const record=()=>({claimId,clientId,version:state.version,policyholderIds:[...state.ids]});
 const api={readCapabilitiesSnapshot:async()=>({role:'adjuster',capabilities:[...(state.read?['claims.read']:[]),...(state.customers?['clients.read']:[]),...(state.write?['claims.write']:[])],accessPolicyVersion:1,accessPolicy:{}}),
   readClaimDocumentContext:async()=>record(),readClient:async()=>({id:clientId}),
   readPolicyholders:async(c,{status,cursor,limit})=>{
    assert.equal(c,clientId);assert.equal(limit,25);state.calls.push({status,cursor});if(state.hold){state.held=true;await state.hold.promise;}
    if(state.page)return state.page(status,cursor);
    if(status==='active')return cursor?{items:[second],nextCursor:null}:{items:[primary,first],nextCursor:'next'};
    return cursor?{items:[archived],nextCursor:null}:{items:[person(5,'Other archived','archived')],nextCursor:'older'};
   },claimUpdates:()=>({readIntent:async(c,{version},key)=>{state.gets.push(key);return {claimId:c,clientId,version,state:state.unseen?'unknown':'committed',recordId:state.unseen?null:c};},
     cancelIntent:async(c,{version},key)=>{state.fences.push(key);return {claimId:c,clientId,version,state:'cancelled',recordId:null};},current:async()=>({...record(),id:claimId})}),
   update:async(c,v,fields,key)=>{state.writes.push({c,v,fields,key});if(state.rejection)throw state.rejection;if(state.stale)throw Object.assign(Error(),{status:412});
    if(!state.unseen){state.version++;state.ids=fields.policyholderIds;}if(state.drop||state.unseen)throw Error('Lost response');
    return {id:claimId,clientId,version:state.version,policyholderIds:state.bad?[primary.id]:state.ids};}};
 let panel;const mount=()=>{panel?.dispose();panel=mountStaffEntryClaimHolders({target,client:api,claimId,clientId,role:'adjuster',getContext:()=>identity,getStorage:()=>storage,
  current:()=>true,t:(_es,en)=>en,readSummary:async()=>({id:claimId,clientId,version:state.version}),onSummary:()=>{},onSessionExpired:()=>assert.fail(),onReadAccessLost:()=>{state.withdrawn=true;}});};
 const by=(key,val)=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,'staffClaimHolders'+key)&&(val===undefined||n.dataset['staffClaimHolders'+key]===val));
 const wait=(key,val)=>waitShared(()=>by(key,val)),click=(key,val)=>{assert.ok(by(key,val),key);by(key,val).events.click();};
 async function review(){await wait('Next');click('Next');await wait('Choice',second.id);click('Choice',second.id);await wait('Confirm');}
 mount();t.after(()=>panel.dispose());return {state,map,doc,target,by,wait,click,review,mount,text:()=>sharedText(target)};
}
test('linked archived and active members persist across candidate pages and homonyms expose distinct references at selection and confirmation',async t=>{
 const h=fixture(t);await h.wait('Next');assert.match(sharedText(h.by('Choice',first.id)),new RegExp(first.id));assert.ok(!h.by('Choice',primary.id));
 assert.match(sharedText(h.by('Linked',archived.id)),/Archived/);assert.ok(h.by('Linked',primary.id));assert.equal(h.state.calls.some(q=>q.status==='archived'&&q.cursor==='older'),true);
 h.click('Next');await h.wait('Choice',second.id);assert.ok(h.by('Linked',archived.id));assert.ok(h.by('Linked',primary.id));
 assert.match(sharedText(h.by('Choice',second.id)),new RegExp('Synthetic Name.*'+second.id));assert.ok(!h.by('Choice',first.id));
 h.click('Choice',second.id);await h.wait('Confirm');assert.match(sharedText(h.by('Selected',second.id)),new RegExp(second.id));
 assert.doesNotMatch(h.text(),new RegExp(first.id));assert.match(h.text(),/Portal identity/);assert.equal(h.doc.activeElement,h.by('Confirm'));assert.deepEqual(h.state.writes,[]);
 const b=h.by('Confirm');b.events.click();b.events.click();await h.wait('Saved');assert.equal(h.state.writes.length,1);
 assert.deepEqual(h.state.writes[0].fields,{policyholderIds:[primary.id,archived.id,second.id].sort()});assert.equal(h.state.writes[0].v,3);
 assert.ok(h.by('Linked',second.id));assert.ok(h.by('Linked',archived.id));assert.equal(h.map.size,0);
});
test('unresolved, foreign, duplicate and wrong-status lists retire all choices and preserve the prior relationship',async t=>{
 for(const type of ['missing','foreign','duplicate','status','cursor']){
   const rows=(status,cursor)=>status==='active'?{items:cursor?[type==='cursor'?second:primary]:type==='foreign'?[{...primary,clientId:batchId}]:
     type==='status'?[archived]:[primary],nextCursor:type==='cursor'?'same':type==='duplicate'&&!cursor?'next':null}:{items:[],nextCursor:null};
   const h=fixture(t,{page:rows});await h.wait('Refresh');assert.ok(!h.by('Choice'));assert.ok(!h.by('Linked'));assert.equal(h.state.writes.length,0);
   assert.deepEqual(h.state.ids,[archived.id,primary.id]);}
 const ten=Array.from({length:10},(_,i)=>person(i+10,'Member '+i));const h=fixture(t,{ids:ten.map(x=>x.id),page:()=>({items:ten,nextCursor:null})});
 await h.wait('Refresh');assert.ok(!h.by('Choice'));assert.match(h.text(),/ten policyholders/);
});
test('a late active page loses client authority and cannot restore data, and a fresh 412 requires a new review',async t=>{
 const gate=deferred(),h=fixture(t,{hold:gate});await waitShared(()=>h.state.held);h.state.customers=false;gate.resolve();await h.wait('Refresh');
 assert.ok(!h.by('Choice'));assert.doesNotMatch(h.text(),/Synthetic Name|Existing|Retired/);assert.equal(h.state.writes.length,0);
 for(const mode of ['read','customers','write','stale','concurrent']){const x=fixture(t);await x.review();if(mode==='concurrent')x.state.version++;
  else x.state[mode]=mode==='stale';x.click('Confirm');if(mode==='read')await waitShared(()=>x.state.withdrawn);else await x.wait('Refresh');
  assert.equal(x.state.writes.length,mode==='stale'?1:0);assert.equal(x.map.size,0);assert.ok(!x.by('Confirm'));}
});
test('incoherent or lost admission retains opaque nonce; later state recovers by GET and unknown needs an explicit fence',async t=>{
 for(const mode of ['bad','drop','unseen']){
   const h=fixture(t);await h.review();h.state[mode]=true;h.click('Confirm');await h.wait('Recover');
   assert.doesNotMatch([...h.map.values()].join(),new RegExp([second.id,primary.id,archived.id,'Synthetic Name','policyholderIds'].join('|')));
   h.mount();await h.wait('Recover');if(mode==='drop'){h.state.version++;h.state.ids=[primary.id,archived.id];}
   h.click('Recover');if(mode==='unseen'){await h.wait('PrepareFence');h.click('PrepareFence');await h.wait('ConfirmFence');assert.equal(h.state.fences.length,0);h.click('ConfirmFence');}
   await h.wait('Saved');assert.deepEqual(h.state.gets,[h.state.writes[0].key]);assert.equal(h.state.writes.length,1);assert.equal(h.map.size,0);
   if(mode==='drop'){assert.match(h.text(),/later current version/);assert.ok(!h.by('Linked',second.id));}}
});
test('claim update canonicalizes a complete holder-only variant and refuses mixed fields, duplicates and inappropriate receipts',async()=>{
 const input=fields=>({claimId,clientId,version:3,fields}),fields={policyholderIds:[second.id,primary.id]};
 const command=prepareClaimUpdate(input(fields));assert.deepEqual(command.fields.policyholderIds,[primary.id,second.id]);
 assert.ok(Object.isFrozen(command.fields.policyholderIds));const invalid=[{policyholderIds:[]},{policyholderIds:Array(2)},{policyholderIds:[second.id,second.id]},
   {policyholderIds:[second.id],policyId:null},{policyholderIds:Array.from({length:11},(_,i)=>id(i+1))}];
 let dto={id:claimId,clientId,version:4,policyholderIds:[second.id,primary.id]},writes=[];
 const sdk=createStaffClaimsWorkspace({agencyId,fetchImpl:async(path,opts)=>{writes.push({path,body:JSON.parse(opts.body),headers:opts.headers});return {ok:true,status:200,json:async()=>dto};}});
 for(const bad of invalid){assert.throws(()=>prepareClaimUpdate(input(bad)));await assert.rejects(sdk.update(claimId,3,bad,membershipId));}assert.equal(writes.length,0);
 const receipt=await sdk.update(claimId,3,fields,membershipId);assert.deepEqual(receipt.policyholderIds,command.fields.policyholderIds);
 assert.deepEqual(writes[0].body,command.fields);assert.equal(writes[0].headers['if-match'],'"3"');
 dto={...dto,policyholderIds:[primary.id]};await assert.rejects(sdk.update(claimId,3,fields,membershipId));
});
test('removal reviews exactly the linked identity, preserves archived members and refuses removing the final remaining holder',async t=>{
 const h=fixture(t);await h.wait('Remove',primary.id);h.click('Remove',primary.id);await h.wait('Confirm');
 assert.equal(h.by('Selected').dataset.staffClaimHoldersSelected,primary.id);assert.ok(h.by('Linked',archived.id));assert.ok(!h.by('Linked',primary.id));
 assert.match(h.text(),/will lose that access/);assert.deepEqual(h.state.writes,[]);h.click('Confirm');await h.wait('Saved');
 assert.deepEqual(h.state.writes.map(({fields,v})=>[fields,v]),[[{policyholderIds:[archived.id]},3]]);
 assert.ok(h.by('Linked',archived.id));assert.ok(!h.by('Remove'));assert.equal(h.state.version,4);
});
test('changed set, identity, or write authority cancels removal review without replacing the remaining set',async t=>{
 for(const issue of ['set','client','write','person']){
  const h=fixture(t);await h.wait('Remove',primary.id);h.click('Remove',primary.id);await h.wait('Confirm');
  if(issue==='set')h.state.ids=[primary.id,second.id];else if(issue==='client')h.state.customers=false;else if(issue==='write')h.state.write=false;
  else h.state.page=status=>({items:status==='active'?[{...primary,displayName:'Changed name'}]:[archived],nextCursor:null});
  h.click('Confirm');await h.wait('Refresh');assert.ok(!h.by('Confirm'));assert.equal(h.state.writes.length,0);assert.equal(h.state.version,3);
 }
});
test('only a protected-link rejection of the original removal retires its marker and does not reveal protected records',async t=>{
 for(const protectedLink of [true,false]){
   const h=fixture(t,{rejection:Object.assign(Error('PRIVATE dependent row'),{status:409,...(protectedLink?{code:'CLAIM_HOLDER_LINK_PROTECTED'}:{})})});
   await h.wait('Remove',primary.id);h.click('Remove',primary.id);await h.wait('Confirm');h.click('Confirm');
   await h.wait(protectedLink?'Refresh':'Recover');assert.equal(h.map.size,protectedLink?0:1);assert.equal(h.state.version,3);assert.doesNotMatch(h.text(),/PRIVATE dependent row/);
   if(protectedLink)assert.match(h.text(),/A hold or associated records/);
 }
});
test('linked homonyms have distinct accessible remove actions and focused confirmation describes the selected identity',async t=>{
 const h=fixture(t,{ids:[primary.id,first.id,second.id]});await h.wait('Remove',second.id);
 const names=[first,second].map(p=>h.by('Remove',p.id).getAttribute('aria-label'));assert.notEqual(...names);
 for(const [i,p] of [first,second].entries())assert.equal(names[i],'Remove policyholder · Synthetic Name · ID '+p.id);
 h.click('Remove',second.id);await h.wait('Confirm');const confirmation=h.by('Confirm'),selected=h.by('Selected',second.id);
 assert.equal(h.doc.activeElement,confirmation);assert.equal(confirmation.getAttribute('aria-describedby'),selected.id);
 assert.ok(h.by('Linked',first.id));assert.ok(!h.by('Linked',second.id));assert.match(sharedText(selected),new RegExp(second.id));
});
