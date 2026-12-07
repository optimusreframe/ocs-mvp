import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryClaimAssign} from './staff-entry-claim-assign.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {sharedText,waitShared} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,batchId,reviewerId as clientId} from './staff-import-center-test-fixture.js';

function fixture(t){
  const doc=sourceDocument('en'),target=doc.createElement('div');target.ownerDocument=doc;doc.body.append(target);
  const identity={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}},map=new Map();
  const storage={setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k)};
  const s={version:3,id:membershipId,write:true,read:true,eligible:true,writes:[],gets:[],fences:[],summary:[],writeLost:0,readLost:0};
  const summary=()=>({id:claimId,clientId,version:s.version,region:'FL'}),member={membershipId:batchId,role:'adjuster',displayLabel:'Synthetic reviewer'};
  const client={readCapabilitiesSnapshot:async()=>({role:'adjuster',capabilities:['claims.read',...(s.write?['claims.assign']:[])],accessPolicy:{},accessPolicyVersion:1}),
    readAssignees:async(id,{cursor})=>({assigneeMembershipId:s.id,items:!cursor?[]:s.eligible?[member]:[],nextCursor:cursor?null:'next'}),
    assign:async(id,v,m,key)=>{s.writes.push({id,v,m,key});if(s.rejection)throw Object.assign(Error(),{status:s.rejection});
      if(!s.unseen){s.id=m;s.version++;}if(s.unseen||s.lost)throw Error('Unconfirmed');if(s.handoff)s.read=false;
      return {id:claimId,version:s.version,assigneeMembershipId:s.bad?membershipId:s.id};},
    claimCommands:()=>({readIntent:async(kind,id,input,key)=>{s.gets.push(key);return {kind,claimId:id,...input,state:s.unseen?'unknown':'committed',recordId:s.unseen?null:id};},
      cancelIntent:async(kind,id,input,key)=>{s.fences.push(key);return {kind,claimId:id,...input,state:'cancelled',recordId:null};},current:async()=>summary()})};
  let panel;const mount=()=>{panel?.dispose();panel=mountStaffEntryClaimAssign({target,client,claimId,clientId,role:'adjuster',getContext:()=>identity,getStorage:()=>storage,
    current:()=>true,t:(_es,en)=>en,readSummary:async()=>{if(!s.read)throw Object.assign(Error(),{status:404});return summary();},onSummary:r=>s.summary.push(r.version),
    onSessionExpired:()=>assert.fail(),onReadAccessLost:()=>s.readLost++,onWriteAccessLost:()=>s.writeLost++});};
  const by=key=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,'staffClaimAssign'+key)),wait=key=>waitShared(()=>by(key));
  const click=key=>{assert.ok(by(key),key);by(key).events.click();};
  async function review(){await wait('Next');click('Next');await wait('Choice');assert.equal(by('Choice').dataset.staffClaimAssignChoice,batchId);click('Choice');await wait('Confirm');}
  mount();t.after(()=>panel.dispose());return {s,map,doc,by,click,wait,mount,review,text:()=>sharedText(target)};
}
test('assignment reviews an eligible paged member, version and region with assign permission alone',async t=>{
  const h=fixture(t);await h.review();assert.equal(h.doc.activeElement,h.by('Confirm'));assert.match(h.text(),/Synthetic reviewer/);
  const original=h.by('Confirm');original.events.click();original.events.click();await h.wait('Saved');assert.equal(h.s.writes.length,1);
  assert.equal(h.s.writes[0].v,3);assert.equal(h.s.id,batchId);assert.equal(h.s.summary.at(-1),4);assert.equal(h.map.size,0);
});
test('eligibility rechecked before dispatch; fresh 412 and 422 retire only the definitively rejected command',async t=>{
  for(const action of ['removed',412,422]){const h=fixture(t);await h.review();if(action==='removed')h.s.eligible=false;else h.s.rejection=action;
    h.click('Confirm');await h.wait('Refresh');assert.equal(h.map.size,0);assert.equal(h.s.writes.length,action==='removed'?0:1);assert.equal(h.s.version,3);assert.ok(!h.by('Confirm'));}
});
test('uncertain assignment responses survive reload and recover only the original committed or explicitly fenced key',async t=>{
  for(const flag of ['bad','lost','unseen']){const h=fixture(t);await h.review();h.s[flag]=true;h.click('Confirm');await h.wait('Recover');h.mount();
    assert.doesNotMatch([...h.map.values()].join(),/Synthetic reviewer/);await h.wait('Recover');h.click('Recover');
    if(flag==='unseen'){await h.wait('PrepareFence');h.click('PrepareFence');await h.wait('ConfirmFence');assert.equal(h.s.fences.length,0);h.click('ConfirmFence');}
    await h.wait('Saved');assert.deepEqual(h.s.gets,[h.s.writes[0].key]);assert.equal(h.s.writes.length,1);assert.equal(h.map.size,0);}
});
test('assignment revocation withdraws choices, and transferring a claim out of scope withdraws its summary',async t=>{
  const h=fixture(t);await h.review();h.s.write=false;h.click('Confirm');await waitShared(()=>h.s.writeLost===1);
  assert.equal(h.s.readLost,0);assert.equal(h.s.writes.length,0);assert.doesNotMatch(h.text(),/Synthetic reviewer/);
  const transferred=fixture(t);await transferred.review();transferred.s.handoff=true;transferred.click('Confirm');
  await waitShared(()=>transferred.s.readLost===1);assert.equal(transferred.map.size,0);assert.doesNotMatch(transferred.text(),/Synthetic reviewer/);
});
