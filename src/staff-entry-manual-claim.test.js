import assert from 'node:assert/strict';
import test from 'node:test';
import {mountStaffManualClaim} from './staff-entry-manual-claim.js';
import {claimFixture} from './staff-client-claim-test-fixture.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {flushShared,waitShared} from './staff-shared-view-dom-fixture.js';

function setup(t,lang='en'){
  const f=claimFixture(),doc=sourceDocument(lang),root=doc.createElement('section');
  root.ownerDocument=doc;doc.body.append(root);
  const row={...f.parent,displayName:'Synthetic <test>'};f.setParent(row);
  f.api.readClients=async()=>({items:[row],nextCursor:null});
  const details=[],mount=()=>mountStaffManualClaim({...f.options,root,current:()=>true,
    t:(es,en)=>lang==='en'?en:es,onBack:()=>{},openDetail:(...ids)=>details.push(ids),onSessionExpired:()=>{}});
  let host=mount();
  t.after(()=>host.dispose());
  const all=()=>root.querySelectorAll('*'),control=k=>all().find(n=>n.dataset.clientRelationFocus===k);
  const choose=async()=>{const get=()=>all().find(n=>n.dataset.staffClaimClient===row.id);await waitShared(get);get().events.click();};
  return {f,all,control,choose,doc,details,reload(){host.dispose();host=mount();}};
}
test('Manual chooser mounts the shared claim writer in both languages, confirms a single reviewed claim and opens its exact detail',async t=>{
  for(const lang of ['es','en']){
    const h=setup(t,lang);await h.choose();await waitShared(()=>h.control('asset:review'));
    assert.equal(h.doc.activeElement.dataset.clientRelationFocus,'asset:field:propertyId');
    h.control('asset:field:lossType').value='water';h.control('asset:field:policyholderIds:'+h.f.fields.policyholderIds[0]).checked=true;
    const form=h.all().find(n=>n.dataset.staffClaimCreateForm!==undefined);
    form.events.submit({preventDefault(){}});
    await waitShared(()=>h.control('asset:confirm'));assert.equal(h.f.calls.some(([k])=>k==='write'),false);
    const confirm=h.control('asset:confirm');confirm.events.click();confirm.events.click();
    const open=()=>h.all().find(n=>n.dataset.staffManualClaimDetail===h.f.row.id);await waitShared(open);
    open().events.click();assert.deepEqual(h.details,[[h.f.row.id,h.f.row.clientId]]);
    assert.equal(h.f.calls.filter(([k])=>k==='write').length,1);
  }
});
test('A scoped marker resumes after reload and reads the committed result without sending fields again',async t=>{
  const h=setup(t);h.f.hooks.write=()=>{h.f.setIntent('created');throw Object.assign(Error(),{status:503});};
  await h.choose();await waitShared(()=>h.control('asset:review'));
  h.control('asset:field:lossType').value='water';h.control('asset:field:policyholderIds:'+h.f.fields.policyholderIds[0]).checked=true;
  h.all().find(n=>n.dataset.staffClaimCreateForm!==undefined).events.submit({preventDefault(){}});
  await waitShared(()=>h.control('asset:confirm'));h.control('asset:confirm').events.click();
  await waitShared(()=>h.control('asset:result')&&!h.control('asset:result').disabled);
  assert.equal(h.f.store.size,1);h.reload();
  const resume=()=>h.all().find(n=>n.dataset.staffClaimResume===h.f.row.clientId);
  await waitShared(resume);resume().events.click();
  await waitShared(()=>h.control('asset:result'));assert.equal(h.control('asset:retry'),undefined);
  h.control('asset:result').events.click();await waitShared(()=>h.all().find(n=>n.dataset.staffManualClaimDetail));
  assert.equal(h.f.store.size,0);assert.equal(h.f.calls.filter(([k])=>k==='write').length,1);
});
test('Revocation during parent lookup clears all client choices and prevents opening a form',async t=>{
  const h=setup(t);h.f.hooks.parent=()=>h.f.setCaps(['claims.read']);await h.choose();await flushShared();
  await waitShared(()=>h.all().some(n=>n.attrs.role==='alert'));
  assert.equal(h.all().some(n=>n.dataset.staffClaimClient||n.dataset.clientAssetForm),false);
  assert.equal(h.f.calls.some(([k])=>k==='write'),false);
});
