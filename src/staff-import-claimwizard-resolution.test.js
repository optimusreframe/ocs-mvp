import test from 'node:test';
import assert from 'node:assert/strict';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {staffMembershipFetch} from './staff-membership-fetch.js';
import {fixture,summary,deferred,agencyId,membershipId,batchId,claimId,reviewerId,capabilities} from './staff-import-center-test-fixture.js';
import {createStaffImportCenterView} from './staff-import-center-view.js';
import {sharedDocument,sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';

const time='2026-11-20T07:00:00.123Z';
const laterId='61111111-1111-4111-8111-111111111111',laterBatch='71111111-1111-4111-8111-111111111111';
const origin={id:claimId,source:'ClaimWizard',checkpointVersion:5,snapshotGeneration:3,status:'stale',createdAt:time,itemCount:2,
  conversion:{batchId,status:'applied',version:3,itemCount:1,updatedAt:time,decidedAt:time}};
const target={...origin,id:laterId,checkpointVersion:1,snapshotGeneration:4,conversion:{...origin.conversion,batchId:laterBatch,version:8}};
const reconciled={proposalId:claimId,batchId,source:'ClaimWizard',batchStatus:'applied',batchVersion:3,evidence:'captured',proposalItemCount:2,
  includedCount:1,omittedCount:1,rows:[{rowNumber:1,status:'new_candidate',included:false},{rowNumber:2,status:'new_candidate',included:true}]};
const reference={proposalId:claimId,batchId,rowNumber:1},resolutionPath='/v1/import-center/provider-sync-proposals/'+claimId+'/reconciliation/rows/1/resolution?batchId='+batchId;
const resolved={...reference,state:'resolved',targetProposalId:laterId,targetBatchId:laterBatch,targetRowNumber:12,targetBatchVersion:8,
  targetCheckpointVersion:1,targetSnapshotGeneration:4,resolvedBy:reviewerId,resolvedAt:time};
const unresolved=Object.fromEntries(Object.entries(resolved).map(([k,v])=>[k,k==='state'?'unresolved':Object.hasOwn(reference,k)?v:null]));
const allCaps=[...capabilities(),'clients.write','claims.write'];
const open='claimwizard-resolution-1',reconcile='claimwizard-reconciliation-'+claimId,choose='cw-resolution-target-'+laterId;
async function setup(t,lang='en'){
  const f=fixture(),doc=sharedDocument(lang),calls=[],h={receipt:unresolved,target,source:reconciled};
  f.setCaps(allCaps);
  const fetch=async(path,options)=>{
    const url=new URL(path,'http://localhost'),method=options?.method??'GET';calls.push({path,method,options});
    if(path.startsWith('/v1/import-center/batch-summaries'))return Response.json({items:[summary()],nextCursor:null});
    if(path.endsWith('/provider-sync-status'))return Response.json({items:[]});
    if(url.pathname.endsWith('/provider-sync-proposal-summaries')){
      return Response.json(url.searchParams.has('cursor')?{items:[h.target],nextCursor:null}:{items:[origin],nextCursor:'later'});
    }
    if(url.pathname.endsWith('/reconciliation'))return Response.json(h.source);
    assert.equal(path,resolutionPath);
    if(method==='PUT')return h.put?h.put():Response.json(h.receipt=resolved);
    return h.get?h.get():Response.json(h.receipt);
  };
  f.client.importCenter=()=>createStaffClaimsWorkspace({agencyId,fetchImpl:staffMembershipFetch(fetch,membershipId)}).importCenter();
  let view;const ready=async()=>{await waitShared(()=>!view.controller.state.busy);await flushShared();};
  const control=id=>doc.body.querySelectorAll('[data-import-read-focus]').find(e=>e.dataset.importReadFocus===id);
  const press=id=>{const b=control(id);assert.ok(b,id);assert.equal(b.disabled,false);b.events.click();};
  const click=async id=>{press(id);await ready();};
  async function mount(){
    view?.dispose();view=createStaffImportCenterView({...f.options,document:doc});view.mount(doc.body);await ready();await click('mode-claimwizard');
    await click(reconcile);
  }
  await mount();t.after(()=>view.dispose());
  async function review(){await click(open);await click('cw-resolution-targets');await click('cw-resolution-more');await click(choose);}
  return {f,h,doc,calls,press,click,control,ready,review,mount,text:()=>sharedText(doc.body),get view(){return view;},puts:()=>calls.filter(c=>c.method==='PUT')};
}

test('only omitted captured rows open a receipt; selecting a later applied batch previews both IDs and a current version before one PUT',async t=>{
  for(const lang of ['es','en']){
    const h=await setup(t,lang);
    assert.equal(h.control('claimwizard-resolution-2'),undefined);
    await h.click(open);assert.equal(h.doc.activeElement,h.control('cw-resolution-result'));
    await h.click('cw-resolution-targets');assert.equal(h.control(choose),undefined);await h.click('cw-resolution-more');await h.click(choose);
    assert.ok(h.text().includes(laterId)&&h.text().includes(laterBatch));assert.ok(h.text().includes(lang==='en'?'Target batch version 8':'Versión del lote de destino 8'));
    assert.equal(h.puts().length,0);await h.click('cw-resolution-confirm');assert.equal(h.puts().length,1);
    const {path,options}=h.puts()[0];assert.equal(path,resolutionPath);
    assert.equal(options.headers['x-ocs-agency-id'],agencyId);assert.equal(options.headers['x-ocs-expected-membership-id'],membershipId);
    assert.deepEqual(JSON.parse(options.body),{targetProposalId:laterId,targetBatchId:laterBatch,targetBatchVersion:8});
    h.h.target={...target,conversion:{...target.conversion,status:'reversed',version:10}};h.f.setCaps(capabilities());await h.mount();await h.click(open);
    assert.match(h.text(),lang==='es'?/Resolución registrada/:/Recorded resolution/);
    assert.ok(h.text().includes(lang==='es'?'Versión aplicada al registrar el vínculo 8':'Applied version when the link was recorded 8'));
    assert.ok(h.text().includes(lang==='es'?'Fila incluida en el destino 12':'Included row in target 12'));
    assert.ok(h.text().includes(reviewerId));assert.match(h.text(),/2026/);assert.equal(h.control('cw-resolution-targets'),undefined);
    await h.click('cw-resolution-back');assert.equal(h.doc.activeElement,h.control(open));assert.equal(h.puts().length,1);
  }
});

test('counts-only has no resolution action and unresolved receipts are readable without edit capabilities',async t=>{
  const h=await setup(t);h.f.setCaps(capabilities());await h.click(open);assert.equal(h.control('cw-resolution-targets'),undefined);
  h.h.source={...reconciled,evidence:'counts_only',rows:[]};await h.mount();assert.equal(h.control(open),undefined);assert.equal(h.puts().length,0);
});

test('revoked authority, changed target versions, stale source batches and changed eligibility block the write',async t=>{
  for(const change of [h=>h.f.setCaps(capabilities()),h=>h.h.target={...target,conversion:{...target.conversion,version:9}},
    h=>h.h.target={...target,conversion:{...target.conversion,status:'reversed'}},h=>h.h.source={...reconciled,batchVersion:4},
    h=>h.h.target={...target,snapshotGeneration:3,checkpointVersion:5}]){
    const h=await setup(t);await h.review();change(h);await h.click('cw-resolution-confirm');
    assert.equal(h.puts().length,0);assert.equal(h.control('cw-resolution-confirm'),undefined);assert.ok(!h.text().includes(laterBatch));
  }
});

test('a competing receipt wins before confirmation and the recorded actor and target ordinal remain authoritative',async t=>{
  const h=await setup(t);await h.review();h.h.receipt={...resolved,targetBatchVersion:9,targetRowNumber:4};
  await h.click('cw-resolution-confirm');assert.equal(h.puts().length,0);
  assert.match(h.text(),/Included row in target 4/);assert.match(h.text(),/Applied version when the link was recorded 9/);
});

test('lost write response is followed by reading the same origin, without automatic retransmission',async t=>{
  for(const landed of [true,false]){
    const h=await setup(t);await h.review();
    h.h.put=()=>{if(landed)h.h.receipt=resolved;throw Error('lost');};
    await h.click('cw-resolution-confirm');assert.equal(h.puts().length,1);assert.equal(h.calls.at(-1).path,resolutionPath);
    assert.equal(h.calls.at(-1).method,'GET');
    if(landed)assert.match(h.text(),/Recorded resolution/);else{
      assert.match(h.text(),/no receipt yet/);assert.equal(h.control('cw-resolution-targets'),undefined);
      h.h.receipt=resolved;await h.click('cw-resolution-refresh');assert.match(h.text(),/Recorded resolution/);
    }
    assert.equal(h.puts().length,1);
  }
});

test('denied, malformed and late receipts never publish resolution metadata after navigation',async t=>{
  for(const mode of ['denied','corrupt','navigate','close','scope']){
    const h=await setup(t),held=deferred(),started=deferred();
    h.h.get=async()=>{started.resolve();await held.promise;
      if(mode==='denied')return Response.json({message:'PRIVATE'},{status:403});
      return Response.json(mode==='corrupt'?{...resolved,targetRowNumber:0}:resolved);};
    h.press(open);await started.promise;
    if(mode==='navigate')await h.click('mode-records');
    if(mode==='close')await h.click('cw-resolution-back');
    if(mode==='scope')h.f.hooks.caps=()=>({role:'agency_admin',capabilities:allCaps,accessPolicyVersion:2});
    held.resolve();await h.ready();assert.ok(!h.text().includes(laterBatch));assert.ok(!h.text().includes('PRIVATE'));
    if(mode==='close')assert.equal(h.doc.activeElement,h.control(open));
  }
});

test('a collision during PUT is reconciled to the winning receipt and a late PUT cannot repaint after leaving',async t=>{
  for(const mode of ['collision','navigate']){
    const h=await setup(t);await h.review();
    const started=deferred(),held=deferred();
    h.h.put=async()=>{started.resolve();await held.promise;
      h.h.receipt={...resolved,targetBatchVersion:11,targetRowNumber:3};return Response.json({message:'conflict'},{status:409});};
    h.press('cw-resolution-confirm');await started.promise;
    if(mode==='navigate')await h.click('mode-records');
    held.resolve();await h.ready();assert.equal(h.puts().length,1);
    if(mode==='collision'){
      assert.match(h.text(),/Another target had already been recorded/);assert.match(h.text(),/Included row in target 3/);
      assert.match(h.text(),/Applied version when the link was recorded 11/);
    }else{assert.equal(h.view.controller.state.mode,'records');assert.ok(!h.text().includes(laterBatch));}
  }
});
