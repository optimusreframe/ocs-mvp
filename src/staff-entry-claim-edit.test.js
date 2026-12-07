import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryClaimEdit} from './staff-entry-claim-edit.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,reviewerId as clientId,batchId} from './staff-import-center-test-fixture.js';
import {createClaimCommandJournal} from './claim-command-journal.js';

function setup(t,lang='en'){
  const doc=sourceDocument(lang),target=doc.createElement('div');target.ownerDocument=doc;doc.body.append(target);
  const auth={mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}};
  const map=new Map(),storage={setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k)};
  const state={row:{id:claimId,clientId,version:3,lossType:'water',lossDate:'2025-06-10',region:'FL'},write:true,read:true,
    calls:[],summary:[],lookups:[],fences:[],withdrawn:0,lost:0,expired:0};
  const cap=()=>({role:'adjuster',accessPolicyVersion:1,accessPolicy:{claimScope:'assigned_or_created'},
    capabilities:[...(state.read?['claims.read']:[]),...(state.write?['claims.write']:[])]});
  const api={readCapabilitiesSnapshot:async()=>cap(),read:async(id,parent)=>{assert.equal(id,claimId);assert.equal(parent,clientId);return {...state.row};},
    update:async(id,version,fields,key)=>{
      assert.equal(id,claimId);assert.equal(version,3);state.calls.push({version,fields,key});
      if(state.rejected)throw state.rejected;
      if(!state.preAdmission)state.row={...state.row,...fields,version:version+1};
      if(state.malformed)return {...state.row,lossType:'water'};
      if(state.drop||state.preAdmission)throw Error('Lost response');
      if(state.revokeAfter)state.write=false;
      return state.row;
    },claimUpdates:()=>({readIntent:async(id,{version},key,own)=>{assert.equal(id,claimId);assert.ok(own());state.lookups.push(key);
      return {claimId,clientId,version,recordId:state.preAdmission?null:claimId,state:state.preAdmission?'unknown':'committed'};},
      cancelIntent:async(id,{version},key)=>{state.fences.push(key);return {claimId,clientId,version,state:'cancelled',recordId:null};},
      current:async()=>state.row})};
  let panel;
  const mount=()=>{panel?.dispose();panel=mountStaffEntryClaimEdit({target,client:api,claimId,clientId,role:'adjuster',getContext:()=>auth,getStorage:()=>storage,
    t:(es,en)=>lang==='en'?en:es,current:()=>true,readSummary:client=>client.read(claimId,clientId),onSummary:row=>state.summary.push(row),
    onWriteAccessLost:()=>state.withdrawn++,onReadAccessLost:()=>state.lost++,onSessionExpired:()=>state.expired++});};
  const by=(k,v)=>target.querySelectorAll('*').find(n=>Object.hasOwn(n.dataset,k)&&(v===undefined||n.dataset[k]===v));
  const click=k=>{const b=by(k);assert.ok(b,k);b.events.click();},wait=k=>waitShared(()=>by(k));
  async function review(){await wait('staffClaimEditField');by('staffClaimEditField','lossType').value='fire';
    target.querySelectorAll('form')[0].events.submit({preventDefault(){}});await wait('staffClaimEditConfirm');}
  mount();t.after(()=>panel.dispose());return {doc,state,map,storage,auth,api,panel,mount,by,click,wait,review,text:()=>sharedText(target)};
}
test('a frozen corrected loss review makes one versioned PATCH and rereads the accepted summary',async t=>{
  const h=setup(t,'es');await h.review();assert.equal(h.doc.activeElement,h.by('staffClaimEditConfirm'));assert.match(h.text(),/Agua → Incendio/);
  const b=h.by('staffClaimEditConfirm');b.events.click();b.events.click();await h.wait('staffClaimEditSaved');
  assert.equal(h.state.calls.length,1);assert.deepEqual(h.state.calls[0].fields,{lossType:'fire',lossDate:'2025-06-10',region:'FL'});
  assert.equal(h.state.summary.at(-1).version,4);assert.equal(h.map.size,0);assert.equal(h.doc.activeElement,h.by('staffClaimEditSaved'));
});
test('a definite first rejection clears only the new intent and requires a fresh review, including regional licensing',async t=>{
  for(const [status,code] of [[412,null],[409,'CLAIM_REGION_ASSIGNEE_LICENSE_REQUIRED'],[409,'CLAIM_REGION_ASSIGNEE_INACTIVE']]){
    const h=setup(t);await h.review();h.state.rejected=Object.assign(Error(),{status,code});
    h.click('staffClaimEditConfirm');await h.wait('staffClaimEditRefresh');assert.equal(h.map.size,0);assert.equal(h.state.calls.length,1);
    assert.match(h.text(),status===412?/version changed/:code.endsWith('INACTIVE')?/inactive/:/active license/);
    h.state.row.version=7;h.click('staffClaimEditRefresh');await h.wait('staffClaimEditField');assert.match(h.text(),/Version 7/);
    assert.ok(!h.by('staffClaimEditConfirm'));assert.equal(h.state.calls.length,1);
  }
});
test('lost and mismatched acknowledgments retain the opaque original key across reload and recover using only GET',async t=>{
  for(const mode of ['drop','malformed']){
    const h=setup(t);h.state[mode]=true;await h.review();h.click('staffClaimEditConfirm');await h.wait('staffClaimEditRecover');
    assert.equal(h.map.size,1);assert.doesNotMatch([...h.map.values()].join(),/2025-06-10|fire|"region"/);h.mount();await h.wait('staffClaimEditRecover');
    h.click('staffClaimEditRecover');await h.wait('staffClaimEditSaved');assert.equal(h.map.size,0);assert.equal(h.state.calls.length,1);
    assert.match(h.text(),/original claim change was confirmed/i);assert.doesNotMatch(h.text(),/Correction confirmed/i);
    assert.deepEqual(h.state.lookups,[h.state.calls[0].key]);assert.deepEqual(h.state.fences,[]);
  }
});
test('unknown recovery needs an explicit fence review and confirmation before retiring the key',async t=>{
  const h=setup(t);h.state.preAdmission=true;await h.review();h.click('staffClaimEditConfirm');await h.wait('staffClaimEditRecover');
  assert.ok(!h.by('staffClaimEditPrepareFence'));h.click('staffClaimEditRecover');await h.wait('staffClaimEditPrepareFence');
  h.click('staffClaimEditPrepareFence');assert.deepEqual(h.state.fences,[]);h.click('staffClaimEditConfirmFence');await h.wait('staffClaimEditSaved');
  assert.deepEqual(h.state.fences,[h.state.calls[0].key]);assert.match(h.text(),/Attempt blocked/);assert.equal(h.state.row.version,3);
});
test('same membership losing write after an exact PATCH keeps the pending original key and authorized summary',async t=>{
  const h=setup(t);await h.review();h.state.revokeAfter=true;h.click('staffClaimEditConfirm');await waitShared(()=>h.state.withdrawn===1);
  assert.equal(h.state.lost,0);assert.equal(h.map.size,1);assert.equal(h.state.summary.at(-1).version,4);assert.ok(!h.by('staffClaimEditRecover'));
  const h2=setup(t);await h2.review();h2.state.read=false;h2.click('staffClaimEditConfirm');await waitShared(()=>h2.state.lost===1);assert.equal(h2.state.calls.length,0);
});
test('an unresolved transition blocks opening or sending a metadata correction',async t=>{
  const h=setup(t);await h.review();const j=createClaimCommandJournal({getContext:()=>h.auth,getStorage:()=>h.storage});
  j.retain({kind:'transition',key:batchId,claimId,clientId,version:3,reopen:false,digest:'0'.repeat(64)});
  h.click('staffClaimEditConfirm');await h.wait('staffClaimEditRefresh');assert.equal(h.state.calls.length,0);h.click('staffClaimEditRefresh');
  await waitShared(()=>h.text().includes('pending claim operation'));assert.ok(!h.by('staffClaimEditField'));assert.equal(h.map.size,1);
});
