import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryClaimTasks} from './staff-entry-claim-tasks.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {homeTaskId,homeAgency,homeMember} from './staff-home-test-fixture.js';

const clientId='21111111-1111-4111-8111-111111111111';
function setup(t,parent){
  const doc=sourceDocument('en'),target=doc.createElement('main');target.ownerDocument=doc;doc.body.append(target);
  const map=new Map(),store={get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const state={caps:['tasks.read','tasks.write',...(parent?['clients.read']:[])],writes:[],reads:[],clientReads:0,
    row:{id:homeTaskId,claimId:null,clientId:parent,title:'Scoped synthetic task',status:'open',priority:'normal',dueAt:null,assigneeMembershipId:null,checklistRequired:false,version:3}};
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:homeAgency,membershipId:homeMember,role:'adjuster'}};
  const client={readCapabilitiesSnapshot:async()=>({role:'adjuster',accessPolicyVersion:1,accessPolicy:{taskScope:'agency_wide'},capabilities:state.caps}),
    readClient:async id=>{assert.equal(id,parent);state.clientReads++;return {id,version:2};},
    readTask:async id=>{assert.equal(id,homeTaskId);state.reads.push(id);await state.delay?.promise;return {...state.row};},
    updateTask:async(scope,id,version,fields,key)=>{assert.deepEqual(scope,parent?{claimId:null,clientId:parent}:null);assert.equal(id,homeTaskId);
      assert.equal(version,3);assert.deepEqual(fields,{status:'done'});state.writes.push(key);state.row={...state.row,status:'done',version:4};return state.row;},
    readTaskWriteIntent:async(id,input,key)=>{assert.ok(state.writes.includes(key));return {taskId:id,...input,state:'committed',recordId:id};}};
  const view=mountStaffEntryClaimTasks({target,client,claimId:null,clientId:parent,initialTaskId:homeTaskId,standalone:true,role:'adjuster',current:()=>true,
    t:(_es,en)=>en,getContext:()=>auth,getStorage:()=>store,onSessionExpired:()=>assert.fail('Unexpected session expiry')});t.after(()=>view.dispose());
  const by=(key,val)=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,key)&&(val===undefined||n.dataset[key]===val));
  return {state,doc,map,by,text:()=>sharedText(target)};
}
test('both standalone task parents support focused exact detail, review and a single original versioned completion',async t=>{
  for(const parent of [null,clientId]){
    const h=setup(t,parent);await waitShared(()=>h.by('staffHomeTaskDetail'));assert.equal(h.doc.activeElement,h.by('staffHomeTaskDetail'));
    h.by('staffTaskTransition','done').events.click();await waitShared(()=>h.by('staffTaskChangeConfirm'));const confirm=h.by('staffTaskChangeConfirm');assert.equal(h.doc.activeElement,confirm);
    confirm.events.click();confirm.events.click();await waitShared(()=>h.text().includes('Change confirmed.'));
    assert.equal(h.state.writes.length,1);assert.equal(h.state.row.version,4);assert.equal(h.map.size,0);assert.equal(h.state.clientReads>0,Boolean(parent));
  }
});
test('standalone detail rejects a different parent or revoked reads without displaying task data or writing',async t=>{
  for(const parent of [null,clientId]){
    const h=setup(t,parent);await waitShared(()=>h.by('staffHomeTaskDetail'));h.by('staffTaskTransition','done').events.click();
    await waitShared(()=>h.by('staffTaskChangeConfirm'));h.state.caps=h.state.caps.filter(k=>k!==(parent?'clients.read':'tasks.read'));h.by('staffTaskChangeConfirm').events.click();
    await waitShared(()=>h.text().includes('no longer available'));assert.ok(!h.text().includes('Scoped synthetic task'));assert.equal(h.state.writes.length,0);
  }
  const h=setup(t,clientId);h.state.row.clientId=null;await waitShared(()=>h.text().includes('could not be verified'));
  assert.ok(!h.by('staffHomeTaskDetail'));assert.equal(h.state.writes.length,0);
});
