import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedDocument} from './staff-shared-view-dom-fixture.js';
import {mountStaffEntryDocumentDownload} from './staff-entry-document-download.js';

function fixture() {
  const doc = sharedDocument('en'), target = doc.createElement('li');
  target.ownerDocument = doc; doc.body.append(target);
  const row = {id:'doc',claimId:'claim',fileName:'synthetic.pdf',mediaType:'application/pdf',byteSize:3,classification:'internal',
    status:'available_internal',visibility:'internal',scanStatus:'clean',version:4,visibilityRevision:2};
  const state = {saved:[],role:'admin',reads:0};
  const client = {
    async readCapabilitiesSnapshot(){return {role:state.role,capabilities:['claims.read','documents.read']};},
    async readClaimDocumentContext(){return {claimId:'claim',clientId:'client'};},
    async readClaimDocument(){return {...row};},
    async downloadClaimDocument(_claim,_record,{signal}){state.reads++; state.signal=signal; await state.onRead?.(); return new Blob(['abc']);},
  };
  const setup = {target,client,row,claimId:'claim',clientId:'client',role:'admin',current:()=>true,t:(_es,en)=>en,
    download:(blob,name)=>state.saved.push([name,blob.size])};
  const panel = mountStaffEntryDocumentDownload(setup);
  return {row,state,panel,setup,click:()=>target.querySelectorAll('button')[0].events.click()};
}
test('downloads scoped clean internal content after verifying the record again', async()=>{
  const f=fixture(); await f.click();
  assert.deepEqual(f.state.saved,[['synthetic.pdf',3]]);
  assert.equal(mountStaffEntryDocumentDownload({...f.setup,row:{...f.row,scanStatus:'pending'}}),undefined);
});
test('held bytes never reach the filesystem after navigation or lost permission', async()=>{
  for(const retire of [f=>f.panel.dispose(),f=>{f.state.role='adjuster';}]) {
    const f=fixture(); f.state.onRead=()=>retire(f); await f.click();
    assert.equal(f.state.reads,1); assert.deepEqual(f.state.saved,[]);
    if(f.state.role==='admin') assert.equal(f.state.signal.aborted,true);
  }
});
