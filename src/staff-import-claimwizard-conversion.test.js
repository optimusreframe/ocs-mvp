import test from 'node:test';
import assert from 'node:assert/strict';
import {claimImportFields,previewClaimImport} from '../packages/ocs-domain/src/import-preview.js';
import {sharedDocument,sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';
import {createStaffImportCenterView} from './staff-import-center-view.js';
import {createStaffImportCenterSdk} from './staff-import-center-sdk.js';
import {fixture as drafts,clientOption,capabilities} from './staff-import-draft-test-fixture.js';
import {batchId,claimId,agencyId,summary,deferred} from './staff-import-center-test-fixture.js';
import {conversionBody,projectConversionReceipt} from './staff-import-claimwizard-conversion-sdk.js';

const client=clientOption(),time='2026-11-20T07:00:00Z',readCaps=capabilities().slice(0,3);
const ref={proposalId:claimId,key:agencyId,checkpointVersion:2,snapshotGeneration:1,mappingVersion:3,itemCount:2};
function wire(){
  const rows=Array.from({length:3},(_,i)=>({sourceRecordId:'PRIVATE-source-'+i,claimNumber:'SYN-CW-'+i,
    customerName:'Synthetic customer '+i,lossDate:i===2?'':'2026-11-20',lossType:'water',propertyAddress:'PRIVATE address',
    propertyCity:'City',propertyRegion:'FL',propertyPostalCode:'01234'}));
  return {...previewClaimImport({rows,mapping:Object.fromEntries(claimImportFields.map(k=>[k,k]))}),
    source:'ClaimWizard',synthetic:true,externalServices:false,mappingVersion:3,mappedFieldVersions:[]};
}
function receipt(state='created'){
  return Object.fromEntries(Object.entries({...ref,batchId,state}).filter(([k])=>k!=='key')
    .map(([k,v])=>[k,state!=='created'&&!['state','proposalId'].includes(k)?null:v]));
}
async function setup(t,lang='en'){
  const f=drafts(),doc=sharedDocument(lang),source={source:'ClaimWizard',status:'ready',checkpointVersion:2,snapshotGeneration:1,
    updatedAt:time,sourceChangedAt:null,restartRequest:null,attempt:{count:0,result:'never_run',startedAt:null,finishedAt:null}};
  const row={id:claimId,source:'ClaimWizard',checkpointVersion:2,snapshotGeneration:1,itemCount:3,status:'pending_review',createdAt:time,conversion:null};
  const hooks={},posts=[],fences=[],gets=[],searches=[];
  let pre=wire(),view;
  const sdk=createStaffImportCenterSdk({read:async path=>path.includes('batch-summaries')?{items:[summary()],nextCursor:null}
    :path.endsWith('/provider-sync-status')?{items:[source]}:{items:[row],nextCursor:null},
    previewProposal:async()=>{await hooks.preview?.();return pre;}});
  f.client.importCenter=()=>sdk;
  f.hooks.write=async(path,options)=>{
    if(path.endsWith('/conversion-intent/cancel')){
      assert.equal(path,'/v1/import-center/provider-sync-proposals/'+claimId+'/conversion-intent/cancel');
      fences.push(options);return hooks.fence?hooks.fence():receipt('cancelled');
    }
    assert.equal(path,'/v1/import-center/provider-sync-proposals/'+claimId+'/convert-reviewed');
    assert.equal(f.map.size,1);posts.push(options);return hooks.write?hooks.write():receipt();};
  f.hooks.read=async(path,headers)=>{
    if(path.startsWith('/v1/clients?')){searches.push(path);return hooks.search?hooks.search(path):{items:[client],nextCursor:null};}
    assert.equal(path,'/v1/import-center/provider-sync-proposals/'+claimId+'/conversion-intent');gets.push(headers);
    return hooks.intent?hooks.intent():receipt();
  };
  const ready=async()=>{await waitShared(()=>!view.controller.state.busy);await flushShared();};
  const control=id=>doc.body.querySelectorAll('[data-import-read-focus]').find(n=>n.dataset.importReadFocus===id);
  const press=id=>{const button=control(id);assert.ok(button,id);assert.equal(button.disabled,false,id);button.events.click();};
  const click=async id=>{press(id);await ready();};
  async function mount(){view?.dispose();view=createStaffImportCenterView({...f.options,document:doc});view.mount(doc.body);await ready();await click('mode-claimwizard');}
  await mount();t.after(()=>view.dispose());
  async function open(){await click('claimwizard-preview-'+claimId);await click('cw-convert-start');}
  async function review(){
    await open();await click('cw-new-1');await click('cw-match-2');control('cw-query').value='Synthetic';
    await click('cw-search');await click('cw-client-'+client.id);await click('cw-review');
  }
  return {f,hooks,posts,fences,gets,searches,open,review,ready,click,press,mount,control,source,row,pre,doc,
    get controller(){return view.controller;},text:()=>sharedText(doc.body)};
}

test('authorized editor identifies only eligible rows, reviews explicit decisions, binds selected client version and converts once in both languages',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);await h.click('claimwizard-preview-'+claimId);
    assert.doesNotMatch(h.text(),/SYN-CW|Synthetic customer|PRIVATE/);
    await h.click('cw-convert-start');assert.equal(h.doc.activeElement,h.control('cw-result'));
    assert.match(h.text(),/SYN-CW-0/);assert.match(h.text(),/Synthetic customer 1/);assert.doesNotMatch(h.text(),/SYN-CW-2|PRIVATE/);
    assert.equal(h.control('cw-new-3'),undefined);assert.equal(h.control('cw-review').disabled,true);
    await h.click('cw-new-1');await h.click('cw-remove-1');assert.equal(h.control('cw-review').disabled,true);
    await h.click('cw-new-1');await h.click('cw-match-2');h.control('cw-query').value='Synthetic';
    await h.click('cw-search');assert.match(h.searches[0],/status=active/);assert.match(h.searches[0],/q=Synthetic/);
    await h.click('cw-client-'+client.id);await h.click('cw-review');assert.ok(h.text().includes(client.id));assert.ok(h.text().includes(client.displayName));
    assert.match(h.text(),/Synthetic customer 0/);assert.equal(h.posts.length,0);
    await h.click('cw-confirm');assert.equal(h.posts.length,1);
    assert.deepEqual(h.posts[0].body,{checkpointVersion:2,snapshotGeneration:1,mappingVersion:3,rows:[
      {rowNumber:1,clientDecision:'create_new'},{rowNumber:2,clientDecision:'match_existing',clientId:client.id,clientVersion:1}]});
    assert.equal(h.posts[0].headers['if-match'],'"2"');assert.ok(h.text().includes(batchId));
    assert.doesNotMatch([...h.f.map.values()].join(''),/Synthetic|PRIVATE|clientId|rowNumber|SYN-CW/);
    await h.click('cw-finish');assert.equal(h.f.map.size,0);
  }
});

test('review counts only omitted eligible rows and explains the single batch before confirming in each language',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);
    const excluded=lang==='en'?'Eligible rows left out of this batch':'Filas elegibles que quedarán fuera del lote';
    const oneBatch=lang==='en'?'the only batch that can be created from this proposal':'el único lote que podrá crearse a partir de esta propuesta';
    await h.open();await h.click('cw-new-1');await h.click('cw-review');
    assert.ok(h.text().includes(excluded+' · 1'));assert.ok(h.text().includes(oneBatch));
    await h.click('cw-edit');await h.click('cw-new-2');await h.click('cw-review');
    assert.ok(h.text().includes(excluded+' · 0'));assert.ok(h.text().includes(oneBatch));
    assert.equal(h.posts.length,0);
  }
});

test('lost acknowledgement after reload reads only the original receipt even when the proposal and permissions advance',async t=>{
  const h=await setup(t);await h.review();h.hooks.write=()=>{throw Error('lost');};await h.click('cw-confirm');
  assert.ok(h.control('cw-recover'));assert.doesNotMatch(h.text(),/Synthetic customer/);
  const key=h.posts[0].headers['idempotency-key'];h.row.status='stale';h.source.snapshotGeneration++;
  h.f.setCaps(readCaps);await h.mount();assert.equal(h.gets.length,0);
  h.hooks.intent=()=>receipt('unknown');await h.click('cw-recover');assert.equal(h.control('cw-finish'),undefined);
  assert.equal(h.posts.length,1);h.hooks.intent=()=>receipt();await h.click('cw-recover');
  assert.ok(h.text().includes(batchId));assert.deepEqual(h.gets,[{'idempotency-key':key},{'idempotency-key':key}]);
  assert.equal(h.posts.length,1);
});

test('write permission is required before and after reading candidate details and before confirmation',async t=>{
  const h=await setup(t);h.f.setCaps(readCaps);
  await h.click('claimwizard-preview-'+claimId);assert.equal(h.control('cw-convert-start'),undefined);assert.doesNotMatch(h.text(),/Synthetic customer/);
  h.f.setCaps(capabilities());await h.click('claimwizard-preview-close');await h.click('claimwizard-preview-'+claimId);
  h.hooks.preview=()=>h.f.setCaps(readCaps);await h.click('cw-convert-start');assert.match(h.text(),/access is unavailable/);assert.doesNotMatch(h.text(),/Synthetic customer/);
  h.f.setCaps(capabilities());h.hooks.preview=null;await h.mount();await h.review();h.f.setCaps(readCaps);await h.click('cw-confirm');
  assert.equal(h.posts.length,0);assert.equal(h.f.map.size,0);assert.doesNotMatch(h.text(),/Synthetic customer/);
});

test('changed candidate identity, classification, source or mapping withdraws review before transport',async t=>{
  for(const change of [h=>h.pre.rows[0].client.displayName='Different client',h=>h.pre.mappingVersion++,
    h=>h.source.status='source_changed',h=>h.row.status='stale']){
    const h=await setup(t);await h.review();change(h);await h.click('cw-confirm');
    assert.equal(h.posts.length,0);assert.equal(h.f.map.size,0);assert.equal(h.control('cw-confirm'),undefined);assert.doesNotMatch(h.text(),/Different client|Synthetic customer/);
  }
});

test('a late search result after navigation cannot republish client options or reviewed rows',async t=>{
  const h=await setup(t);await h.open();await h.click('cw-match-1');
  const gate=deferred();h.hooks.search=async()=>{await gate.promise;return{items:[client],nextCursor:null};};
  h.press('cw-search');await waitShared(()=>h.searches.length===1);await h.click('mode-records');gate.resolve();await h.ready();
  assert.doesNotMatch(h.text(),/Synthetic customer|synthetic existing/);assert.equal(h.posts.length,0);
});

test('SDK rejects ambiguous row decisions, wrong receipt versions and extraneous data',()=>{
  const newRow={rowNumber:1,clientDecision:'create_new'};
  for(const rows of [[newRow],[newRow,newRow],[newRow,{rowNumber:2,clientDecision:'match_existing',clientId:client.id}],
    [newRow,{...newRow,rowNumber:101}],[newRow,{...newRow,rowNumber:2,clientId:client.id}]])assert.throws(()=>conversionBody(ref,rows));
  for(const patch of [{state:'other'},{checkpointVersion:4},{itemCount:1},{batchId:null},{customerName:'PRIVATE'},{proposalId:batchId}])
    assert.throws(()=>projectConversionReceipt({...receipt(),...patch},ref));
});


test('an undelivered conversion can be fenced after a fresh review and only a terminal original receipt releases the slot',async t=>{
  for(const result of ['cancelled','created']){
    const h=await setup(t);await h.review();h.hooks.write=()=>{throw Error('uncertain');};
    await h.click('cw-confirm');const key=h.posts[0].headers['idempotency-key'];
    h.hooks.intent=()=>receipt('unknown');await h.click('cw-recover');
    assert.equal(h.control('cw-finish'),undefined);assert.equal(h.control('cw-cancel-confirm'),undefined);
    await h.click('cw-cancel-review');await h.click('cw-cancel-back');assert.equal(h.fences.length,0);
    await h.click('cw-cancel-review');h.hooks.fence=()=>receipt(result);await h.click('cw-cancel-confirm');
    assert.equal(h.posts.length,1);assert.equal(h.fences.length,1);assert.deepEqual(h.fences[0].body,{});
    assert.deepEqual(h.fences[0].headers,{'idempotency-key':key});assert.ok(h.control('cw-finish'));
    assert.equal(h.text().includes(batchId),result==='created');
    await h.click('cw-finish');assert.equal(h.f.map.size,0);
  }
});

test('revoked write cannot fence and an unacknowledged cancellation remains recoverable with read access',async t=>{
  const h=await setup(t);await h.review();h.hooks.write=()=>{throw Object.assign(Error('conflict'),{status:412});};
  await h.click('cw-confirm');assert.equal(h.f.map.size,1);
  h.hooks.intent=()=>receipt('unknown');await h.click('cw-recover');await h.click('cw-cancel-review');
  h.f.setCaps(readCaps);await h.click('cw-cancel-confirm');assert.equal(h.fences.length,0);assert.equal(h.f.map.size,1);
  await h.mount();await h.click('cw-recover');assert.equal(h.control('cw-cancel-review'),undefined);
  h.f.setCaps(capabilities());await h.mount();await h.click('cw-recover');await h.click('cw-cancel-review');
  h.hooks.fence=()=>{throw Error('lost');};await h.click('cw-cancel-confirm');assert.ok(h.control('cw-recover'));
  await h.mount();h.hooks.intent=()=>receipt('cancelled');await h.click('cw-recover');assert.ok(h.control('cw-finish'));
  assert.equal(h.posts.length,1);assert.equal(h.fences.length,1);
});

test('a different membership has no access to the prior conversion marker and a malformed slot disables sending',async t=>{
  const h=await setup(t);await h.review();h.hooks.write=()=>{throw Error('lost');};await h.click('cw-confirm');
  const original=h.f.auth,other={...original,selectedAgency:{...original.selectedAgency,membershipId:claimId}};
  h.f.setAuth(other);await h.mount();assert.equal(h.control('cw-recover'),undefined);assert.equal(h.gets.length,0);
  h.f.setAuth(original);await h.mount();assert.ok(h.control('cw-recover'));
  const key=[...h.f.map.keys()][0];h.f.map.set(key,'invalid');await h.mount();await h.click('claimwizard-preview-'+claimId);
  assert.equal(h.control('cw-convert-start'),undefined);assert.equal(h.posts.length,1);
});
