import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedDocument, sharedText} from './staff-shared-view-dom-fixture.js';
import {mountStaffEntryDocumentUpload} from './staff-entry-document-upload.js';

const claimId = '10000000-0000-4000-8000-000000000001';
const documentId = '10000000-0000-4000-8000-000000000002';
const agencyId = '10000000-0000-4000-8000-000000000003';
const membershipId = '10000000-0000-4000-8000-000000000004';
const artifactId = '10000000-0000-4000-8000-000000000005';
const newContext = () => ({mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}});
function memoryStorage() {
  const entries = new Map();
  return {entries, getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,value),removeItem:key=>entries.delete(key)};
}

function setup(patch = {}, {storage = memoryStorage(), auth = newContext(), initialCapabilities, en = false} = {}) {
  const doc = sharedDocument('es'), target = doc.createElement('li');
  target.ownerDocument=doc; doc.body.append(target);
  const row = {id:documentId,claimId,fileName:'fixture.pdf',mediaType:'application/pdf',byteSize:10,
    documentType:'other',classification:'internal',visibility:'internal',status:'metadata_only',scanStatus:'not_uploaded',
    version:4,visibilityRevision:2,...patch};
  const capabilities=initialCapabilities ?? ['claims.read','documents.read','documents.write'];
  const state={row:{...row},role:'adjuster',capabilities:[...capabilities],mortgage:'visible',writes:[],reads:[],cancels:[],messages:[],sessionLost:0,intent:{state:'created',artifactId}};
  const client={
    async readCapabilitiesSnapshot(){return {...state,accessPolicy:{mortgageVisibility:state.mortgage}};},
    async readClaimDocumentContext(){return {claimId,clientId:'client'};},
    async readClaimDocument(){return {...state.row};},
    async readClaimDocumentContentUploadIntent(claim,id,key,signal) {
      state.reads.push({claim,id,key,signal}); await state.onRead?.();
      return {claimId:claim,documentId:id,...state.intent};
    },
    async cancelClaimDocumentContentUploadIntent(claim,id,key,signal) {
      state.cancels.push({claim,id,key,signal}); await state.onCancel?.();
      return {claimId:claim,documentId:id,...(state.onCancelResult??{state:'cancelled',artifactId:null})};
    },
    async uploadClaimDocumentContent(claim,id,file,key,signal,record){
      state.writes.push({claim,id,file,key,signal,record}); await state.onUpload?.();
      if(state.lose) throw Error('Uncertain acknowledgement');
      return {...state.row,version:5,status:'quarantined',scanStatus:'pending',...state.ack};
    },
  };
  const view=mountStaffEntryDocumentUpload({target,client,row,claimId,clientId:'client',role:'adjuster',capabilities,
    mortgageVisibility:'visible',current:()=>true,refresh:(message)=>state.messages.push(message),
    onSessionExpired:()=>state.sessionLost++,t:(es,english)=>en?english:es,getContext:()=>auth,getStorage:()=>storage});
  const button = label=>target.querySelectorAll('button').find(node=>node.textContent===label);
  const click = label=>button(label).events.click();
  const upload='Subir archivo a cuarentena', confirm='Confirmar envío a cuarentena', observe=en?'Check upload receipt':'Consultar acuse del envío';
  async function review(file={name:row.fileName,type:row.mediaType,size:10}) {
    await click(upload);
    target.querySelectorAll('input')[0].files=[file];
    await click('Revisar archivo');
  }
  return {row,state,storage,auth,target,view,button,click,review,confirm,upload,observe};
}

test('only explicitly confirmed matching files dispatch with the reviewed versions',async()=>{
  const f=setup();await f.review();assert.equal(f.state.writes.length,0);
  assert.match(sharedText(f.target),/fixture.pdf.*application\/pdf.*10 bytes/);
  const confirm=f.button(f.confirm);await confirm.events.click();await confirm.events.click();
  assert.equal(f.state.writes.length,1);
  const [sent]=f.state.writes;
  assert.deepEqual(sent.record,f.row);assert.match(sent.key,/^[\da-f-]{36}$/);
  assert.deepEqual(f.state.messages,['Envío a cuarentena confirmado. · '+artifactId]);
});
test('an ambiguous upload and a mismatched receipt allow a read without resending',async()=>{
  for(const fault of [{lose:true},{ack:{id:'other'}},{ack:{status:'available_internal'}}]) {
    const f=setup();Object.assign(f.state,fault);await f.review();await f.click(f.confirm);
    assert.equal(f.button(f.confirm),undefined);assert.equal(f.button(f.upload),undefined);
    f.state.capabilities=['claims.read','documents.read'];
    assert.equal(f.state.reads.length,0);
    await f.click(f.observe);
    assert.match(sharedText(f.target),new RegExp('Primera carga confirmada.*'+artifactId));
    assert.equal(f.state.reads[0].key,f.state.writes[0].key);
    assert.equal(f.storage.entries.size,0);
    assert.equal(f.state.writes.length,1);
  }
});
test('a changed scope, version, filename, size, content type or visibility withdraws the review',async()=>{
  for(const change of [
    s=>s.row.version++,s=>s.row.visibilityRevision++,s=>s.row.fileName='other',s=>s.row.byteSize++,
    s=>s.row.classification='customer_shareable',s=>s.row.mediaType='image/png',s=>s.row.id='other',s=>s.row.claimId='other',
    s=>s.capabilities.pop(),s=>s.mortgage='hidden',s=>s.role='other',
  ]) {
    const f=setup({documentType:'mortgage_statement'});await f.review();change(f.state);
    await f.click(f.confirm);assert.equal(f.state.writes.length,0);assert.equal(f.state.sessionLost+f.state.messages.length,1);
  }
  for(const patch of [{documentType:'generated_template'},{documentType:'policy_source'},{status:'archived'},
    {visibility:'customer'},{classification:'restricted'},{mediaType:'text/plain'},{byteSize:0}]) {
    const f=setup(patch);assert.equal(f.button(f.upload),undefined);
  }
  const f=setup();await f.review({name:'other.pdf',type:'application/pdf',size:10});assert.equal(f.button(f.confirm),undefined);
});
test('navigation aborts a held request, clears file controls and suppresses its late receipt',async()=>{
  const f=setup();await f.review();f.state.onUpload=()=>f.view.dispose();await f.click(f.confirm);
  assert.equal(f.state.writes[0].signal.aborted,true);assert.deepEqual(f.state.messages,[]);
  assert.equal(sharedText(f.target),'');
});


test('shareable metadata preserves its reviewed classification and the upload remains internal',async()=>{
  const f=setup({classification:'customer_shareable'});await f.review();
  assert.match(sharedText(f.target),/Compartible con el titular/);
  await f.click(f.confirm);
  assert.deepEqual(f.state.messages,['Envío a cuarentena confirmado. · '+artifactId]);
  assert.equal(f.state.writes[0].record.visibility,'internal');
});

test('reload resolves the original upload after a version advance with read access, retaining only its original key',async()=>{
  const f=setup(); await f.review();
  assert.equal(f.storage.entries.size,0);
  f.state.onUpload=()=>{
    const [slot,key]=Array.from(f.storage.entries)[0];
    assert.equal(slot,'ocs.staff-document-upload.v1:'+agencyId+':'+membershipId+':'+claimId+':'+documentId);
    assert.equal(key,f.state.writes[0].key);
    f.view.dispose();
  };
  await f.click(f.confirm);
  const current={version:15,visibilityRevision:4,status:'available_internal',scanStatus:'clean'};
  const g=setup(current,{storage:f.storage,initialCapabilities:['documents.read','claims.read'],en:true});
  assert.equal(g.target.querySelectorAll('input').length,0);
  assert.equal(g.state.reads.length,0);
  await g.click(g.observe);
  assert.equal(g.state.reads[0].key,f.state.writes[0].key);
  assert.equal(g.target.querySelectorAll('[data-staff-document-upload-receipt-state]')[0].dataset.staffDocumentUploadReceiptState,'created');
  assert.match(sharedText(g.target),new RegExp('First upload confirmed.*'+artifactId));
  assert.equal(g.state.writes.length+g.state.cancels.length,0);
  assert.equal(f.storage.entries.size,0);
});

test('unknown can be rechecked, or cancelled only after review with the original key; concurrent creation wins',async()=>{
  for(const result of [{state:'cancelled',artifactId:null},{state:'created',artifactId}]) {
    const f=setup();f.state.lose=true;await f.review();await f.click(f.confirm);f.view.dispose();
    const g=setup({},{storage:f.storage});
    g.state.intent={state:'unknown',artifactId:null};
    await g.click(g.observe);await g.click('Revisar cancelación del envío');
    await g.click('Volver');
    assert.equal(g.state.cancels.length,0);
    await g.click(g.observe);await g.click('Revisar cancelación del envío');
    assert.equal(g.button(g.upload),undefined);
    const confirmCancel=g.button('Confirmar cancelación del envío');
    g.state.onCancelResult=result;
    await confirmCancel.events.click();await confirmCancel.events.click();
    assert.equal(g.state.cancels.length,1);assert.equal(g.state.cancels[0].key,f.state.writes[0].key);
    assert.equal(g.state.writes.length,0);assert.equal(f.storage.entries.size,0);
    assert.equal(g.target.querySelectorAll('[data-staff-document-upload-receipt-state]')[0].dataset.staffDocumentUploadReceiptState,result.state);
    if(result.state==='created')assert.ok(sharedText(g.target).includes(artifactId));
  }
});

test('receipt withdrawal, a different membership, invalid results and unavailable storage preserve the original key',async()=>{
  const f=setup();f.state.lose=true;await f.review();await f.click(f.confirm);f.view.dispose();
  const shared={storage:f.storage};
  const other=newContext();other.selectedAgency.membershipId=artifactId;
  const foreign=setup({},{...shared,auth:other});
  assert.equal(foreign.button(foreign.observe),undefined);
  const g=setup({},shared);g.state.intent={state:'created',artifactId:null};
  await g.click(g.observe);assert.equal(g.state.reads.length,1);
  assert.equal(g.target.querySelectorAll('[data-staff-document-upload-receipt-state]').length,0);
  g.state.intent={state:'created',artifactId};
  g.state.onRead=()=>{g.state.capabilities=[];};
  await g.click(g.observe);assert.equal(g.state.messages.length,1);
  assert.equal(sharedText(g.target).includes(artifactId),false);
  assert.equal(f.storage.entries.size,1);
  const h=setup({},shared);h.state.intent={state:'unknown',artifactId:null};
  await h.click(h.observe);
  await h.click('Revisar cancelación del envío');h.state.capabilities.pop();
  await h.click('Confirmar cancelación del envío');
  assert.equal(h.state.cancels.length,0);assert.equal(f.storage.entries.size,1);
  const failed=setup();failed.storage.setItem=()=>{throw Error('Storage unavailable');};
  await failed.review();await failed.click(failed.confirm);assert.equal(failed.state.writes.length,0);
  const stale=setup({},shared);
  stale.state.onRead=()=>stale.view.dispose();
  await stale.click(stale.observe);
  assert.equal(sharedText(stale.target),'');assert.equal(f.storage.entries.size,1);
});
