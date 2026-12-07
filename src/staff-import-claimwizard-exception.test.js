import test from 'node:test';
import assert from 'node:assert/strict';
import {claimImportFields,previewClaimImport} from '../packages/ocs-domain/src/import-preview.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
import {staffMembershipFetch} from './staff-membership-fetch.js';
import {fixture,summary,deferred,agencyId,membershipId,batchId,claimId,reviewerId,capabilities} from './staff-import-center-test-fixture.js';
import {createStaffImportCenterView} from './staff-import-center-view.js';
import {sharedDocument,sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';

const time='2026-11-20T07:00:00.123Z';
const proposal={id:claimId,source:'ClaimWizard',snapshotGeneration:2,checkpointVersion:4,itemCount:6,status:'pending_review',createdAt:time,conversion:null};
const source={source:'ClaimWizard',status:'ready',snapshotGeneration:2,checkpointVersion:7,sourceChangedAt:null,attempt:{count:0,result:'never_run',startedAt:null,finishedAt:null},restartRequest:null,updatedAt:time};
const expectedBody={classification:'invalid',snapshotGeneration:2,checkpointVersion:4,mappingVersion:3};
const record=(n=5)=>({proposalId:claimId,rowNumber:n,state:'recorded',...expectedBody,classification:n===5?'invalid':'conflict',recordedBy:reviewerId,recordedAt:time});
const blank=n=>Object.fromEntries(Object.entries(record(n)).map(([k,v])=>[k,k==='state'?'unrecorded':['proposalId','rowNumber'].includes(k)?v:null]));
function wire(){
  const rows=Array.from({length:6},(_,i)=>({sourceRecordId:'PRIVATE-'+(i===3?2:i),claimNumber:'SYN-'+i,customerName:'PRIVATE name',
    lossDate:i===4?'':'2026-11-20',lossType:'water',propertyAddress:'PRIVATE address',propertyCity:'City',propertyPostalCode:'01234',propertyRegion:'FL'}));
  return {...previewClaimImport({rows,mapping:Object.fromEntries(claimImportFields.map(k=>[k,k])),existingClaims:[{claimNumber:'SYN-1',reference:'MATCH'}],
    previouslyImportedSourceRecordIds:['PRIVATE-5']}),source:'ClaimWizard',synthetic:true,externalServices:false,mappingVersion:3,mappedFieldVersions:[]};
}
const preview='claimwizard-preview-'+claimId,list='cw-exception-history-'+claimId,worklist='claimwizard-selection-exceptions';
const rowKey=n=>'cw-exception-row-'+n,base='/v1/import-center/provider-sync-proposals/'+claimId;
async function setup(t,lang='en'){
  const f=fixture(),doc=sharedDocument(lang),calls=[],h={source:{...source},proposal:{...proposal},wire:wire(),records:new Map(),corrections:new Map()};
  f.setCaps([...capabilities(),'claims.write','clients.write']);
  const fetch=async(path,options)=>{
    const url=new URL(path,'http://localhost'),method=options.method??'GET';calls.push({path,method,options});
    if(path.startsWith('/v1/import-center/batch-summaries'))return Response.json({items:[summary()],nextCursor:null});
    if(path.endsWith('/provider-sync-status'))return Response.json({items:[h.source]});
    if(url.pathname.endsWith('/provider-sync-proposal-summaries')){
      const filter=url.searchParams.get('selection');
      if(!filter&&h.target)return Response.json(url.searchParams.has('cursor')?{items:[h.target],nextCursor:null}:{items:[h.proposal],nextCursor:'second'});
      const present=filter==='exceptions'?h.records.size>0:filter==='pending_exceptions'?[...h.records.keys()].some(k=>!h.corrections.has(k)):
        filter==='corrected_exceptions'?h.corrections.size>0:true;
      return Response.json({items:present?[h.proposal]:[],nextCursor:null});
    }
    if(path===base+'/preview')return Response.json(h.wire);
    if(path===base+'/exceptions')return h.history?h.history():Response.json({proposalId:claimId,items:[...h.records.values()].sort((a,b)=>a.rowNumber-b.rowNumber)});
    if(path.endsWith('/exception/correction/target-status')){
      assert.equal(method,'GET');assert.equal(path,base+'/rows/5/exception/correction/target-status');
      return h.statusRead?h.statusRead():Response.json(batchStatus());
    }
    if(path.endsWith('/exception/correction')){
      const n=Number(path.split('/').at(-3));assert.equal(path,base+'/rows/'+n+'/exception/correction');
      if(method==='PUT'){
        if(h.correct)return h.correct(n);
        h.corrections.set(n,verified(n));return Response.json(h.corrections.get(n));
      }
      return h.readCorrection?h.readCorrection(n):Response.json(h.corrections.get(n)??pending(n,h.reason));
    }
    const n=Number(path.split('/').at(-2));assert.equal(path,base+'/rows/'+n+'/exception');
    if(method==='PUT'){
      if(h.put)return h.put(n);
      h.records.set(n,record(n));return Response.json(record(n));
    }
    return h.get?h.get(n):Response.json(h.records.get(n)??blank(n));
  };
  f.client.importCenter=()=>createStaffClaimsWorkspace({agencyId,fetchImpl:staffMembershipFetch(fetch,membershipId)}).importCenter();
  let view;const ready=async()=>{await waitShared(()=>!view.controller.state.busy);await flushShared();};
  const control=id=>doc.body.querySelectorAll('[data-import-read-focus]').find(el=>el.dataset.importReadFocus===id);
  const press=id=>{const b=control(id);assert.ok(b,id);assert.equal(b.disabled,false);b.events.click();};
  const click=async id=>{press(id);await ready();};
  async function mount(){view?.dispose();view=createStaffImportCenterView({...f.options,document:doc});view.mount(doc.body);await ready();await click('mode-claimwizard');}
  async function review(n=5){await click(preview);await click(rowKey(n));await click('cw-exception-review');}
  await mount();t.after(()=>view.dispose());
  return {f,h,doc,calls,control,press,click,mount,review,ready,text:()=>sharedText(doc.body),puts:()=>calls.filter(c=>c.method==='PUT'),get view(){return view;}};
}

test('explicit exception review is restricted to conflict and invalid ordinals and confirms one immutable cut, in both languages',async t=>{
  for(const lang of ['es','en']){
    const h=await setup(t,lang);await h.click(preview);
    for(const n of [1,2,6])assert.equal(h.control(rowKey(n)),undefined);
    assert.ok(h.control(rowKey(3))&&h.control(rowKey(4))&&h.control(rowKey(5)));
    await h.click(rowKey(3));await h.click('cw-exception-back');assert.equal(h.doc.activeElement,h.control(rowKey(3)));
    await h.click(rowKey(5));await h.click('cw-exception-review');assert.match(h.text(),lang==='es'?/Datos no válidos/:/Invalid data/);
    assert.ok(h.text().includes(lang==='es'?'Versión del mapeo 3':'Mapping version 3'));assert.equal(h.puts().length,0);
    await h.click('cw-exception-confirm');assert.equal(h.puts().length,1);
    const [put]=h.puts();assert.equal(put.path,base+'/rows/5/exception');assert.deepEqual(JSON.parse(put.options.body),expectedBody);
    assert.equal(put.options.headers['x-ocs-agency-id'],agencyId);assert.equal(put.options.headers['x-ocs-expected-membership-id'],membershipId);
    assert.equal(h.calls.at(-1).method,'GET');assert.ok(h.text().includes(reviewerId));assert.doesNotMatch(h.text(),/PRIVATE/);
    await h.click('cw-exception-back');await h.click(rowKey(3));await h.click('cw-exception-review');await h.click('cw-exception-confirm');
    assert.equal(JSON.parse(h.puts()[1].options.body).classification,'conflict');
    h.h.source.snapshotGeneration++;h.h.proposal.status='stale';h.h.proposal.conversion={batchId,status:'draft',version:1,itemCount:1,updatedAt:time,decidedAt:null};
    h.f.setCaps(capabilities());await h.mount();await h.click(worklist);assert.equal(h.control(preview),undefined);await h.click(list);
    assert.deepEqual(h.doc.body.querySelectorAll('[data-claimwizard-exception-record]').map(el=>el.dataset.claimwizardExceptionRecord),['3','5']);
    assert.ok(h.text().includes(lang==='es'?'Clasificación al registrar':'Classification when recorded'));
    assert.equal(h.control('cw-exception-review'),undefined);assert.equal(h.puts().length,2);await h.click('cw-exception-back');
    assert.equal(h.doc.activeElement,h.control(list));assert.equal(h.control(worklist).getAttribute('aria-pressed'),'true');
    assert.ok(h.calls.at(-1).path.includes('selection=exceptions'));
  }
});

test('empty historical worklist and empty per-proposal receipt history are explicit',async t=>{
  const h=await setup(t);await h.click(worklist);assert.match(h.text(),/no proposals with recorded exceptions/);
  await h.click('claimwizard-selection-all');await h.click(list);assert.match(h.text(),/has no recorded exceptions/);
  assert.equal(h.puts().length,0);
});

test('classification changes, mapping changes, conversion and loss of edit authority invalidate an outstanding review',async t=>{
  for(const change of [h=>h.h.wire.mappingVersion++,h=>h.h.proposal.status='stale',h=>h.h.source.snapshotGeneration++,
    h=>h.h.proposal.conversion={batchId,status:'draft',version:1,itemCount:1,updatedAt:time,decidedAt:null},
    h=>{h.h.wire.rows[4].status='new_candidate';h.h.wire.counts.invalid--;h.h.wire.counts.new_candidate++;h.h.wire.importableCount++;h.h.wire.requiresReview--;},
    h=>h.f.setCaps(capabilities())]){
    const h=await setup(t);await h.review();change(h);await h.click('cw-exception-confirm');
    assert.equal(h.puts().length,0);assert.equal(h.control('cw-exception-confirm'),undefined);assert.ok(h.view.controller.state.error);
  }
});
test('ambiguous writes reconcile the same ordinal by GET and never replay the PUT',async t=>{
  for(const landed of [true,false]){
    const h=await setup(t);await h.review();h.h.put=n=>{if(landed)h.h.records.set(n,record(n));throw Error('lost');};
    await h.click('cw-exception-confirm');assert.equal(h.puts().length,1);assert.equal(h.calls.at(-1).path,base+'/rows/5/exception');
    assert.equal(h.calls.at(-1).method,'GET');
    if(!landed){assert.equal(h.control('cw-exception-review'),undefined);h.h.records.set(5,record(5));await h.click('cw-exception-refresh');}
    assert.match(h.text(),/Recorded exception/);assert.equal(h.puts().length,1);
  }
});
test('a competing record supersedes a prepared command, and prior receipts are readable with read access only',async t=>{
  const h=await setup(t);await h.review();h.h.records.set(5,{...record(),mappingVersion:2,recordedBy:membershipId});await h.click('cw-exception-confirm');
  assert.ok(h.text().includes(membershipId));assert.match(h.text(),/Mapping version 2/);assert.equal(h.puts().length,0);
  h.f.setCaps(capabilities());await h.mount();await h.click(preview);await h.click(rowKey(5));assert.match(h.text(),/Recorded exception/);
  await h.click('cw-exception-back');await h.click(rowKey(3));assert.equal(h.control('cw-exception-review'),undefined);
});
test('foreign, malformed or late histories are withdrawn, including revocation after history transport',async t=>{
  for(const mode of ['navigate','revoked','foreign','malformed','duplicate','wrong-cut']){
    const h=await setup(t),held=deferred(),started=deferred();
    h.h.history=async()=>{started.resolve();await held.promise;
      const v={proposalId:claimId,items:[record()]};
      if(mode==='foreign')v.proposalId=batchId;
      if(mode==='malformed')v.items[0].private='PRIVATE';
      if(mode==='duplicate')v.items.push(record());
      if(mode==='wrong-cut')v.items[0].checkpointVersion=9;
      return Response.json(v);};
    h.press(list);await started.promise;
    if(mode==='navigate')await h.click('mode-records');
    if(mode==='revoked')h.f.setCaps(['claims.read','clients.read']);
    held.resolve();await h.ready();assert.ok(!h.text().includes(reviewerId));assert.doesNotMatch(h.text(),/PRIVATE/);
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-exception-history]').length,0);
  }
});
test('closing during a write prevents the late receipt from repainting the active mode',async t=>{
  const h=await setup(t),held=deferred(),started=deferred();await h.review();
  h.h.put=async n=>{started.resolve();await held.promise;h.h.records.set(n,record(n));return Response.json(record(n));};
  h.press('cw-exception-confirm');await started.promise;await h.click('mode-records');held.resolve();await h.ready();
  assert.equal(h.puts().length,1);assert.equal(h.view.controller.state.mode,'records');assert.ok(!h.text().includes(reviewerId));
});


const targetId='62111111-1111-4111-8111-111111111111',targetBatch='72111111-1111-4111-8111-111111111111';
const later={...proposal,id:targetId,snapshotGeneration:3,checkpointVersion:1,conversion:{batchId:targetBatch,status:'applied',version:7,itemCount:3,updatedAt:time,decidedAt:time}};
const verified=n=>({proposalId:claimId,rowNumber:n,state:'corrected',pendingReason:null,targetProposalId:targetId,targetBatchId:targetBatch,targetRowNumber:2,
  targetBatchVersion:7,targetSnapshotGeneration:3,targetCheckpointVersion:1,correctedBy:membershipId,correctedAt:time});
const pending=(n,reason='awaiting_verification')=>Object.fromEntries(Object.entries(verified(n)).map(([k,v])=>
  [k,k==='state'?'pending':k==='pendingReason'?reason:['proposalId','rowNumber'].includes(k)?v:null]));
const pendingFilter='claimwizard-selection-pending_exceptions',correctedFilter='claimwizard-selection-corrected_exceptions';
const entry='cw-correction-row-5',targetKey='cw-correction-target-'+targetId;
async function correctionSetup(t,lang='en'){
  const h=await setup(t,lang);h.h.records.set(5,record(5));h.h.records.set(3,record(3));h.h.target={...later};
  h.h.source.snapshotGeneration++;h.h.proposal.status='stale';
  await h.click(pendingFilter);await h.click(list);
  async function prepare(){await h.click(entry);await h.click('cw-correction-targets');await h.click('cw-correction-more');await h.click(targetKey);}
  return Object.assign(h,{prepare});
}
test('correction review from an unconverted original exception verifies the applied version, records one PUT, and preserves historical facts after target reversal',async t=>{
  for(const lang of ['es','en']){
    const h=await correctionSetup(t,lang);await h.prepare();assert.equal(h.puts().length,0);
    assert.ok(h.text().includes(targetId)&&h.text().includes(targetBatch));assert.ok(h.text().includes(lang==='en'?'Target batch version 7':'Versión del lote de destino 7'));
    await h.click('cw-correction-confirm');const [put]=h.puts();assert.equal(h.puts().length,1);
    assert.equal(put.path,base+'/rows/5/exception/correction');assert.deepEqual(JSON.parse(put.options.body),{targetProposalId:targetId,targetBatchId:targetBatch,targetBatchVersion:7});
    assert.equal(put.options.headers['x-ocs-expected-membership-id'],membershipId);assert.equal(h.calls.at(-1).method,'GET');assert.equal(h.calls.at(-1).path,put.path);
    assert.ok(h.text().includes(lang==='es'?'Corrección verificada':'Verified correction'));assert.equal(h.doc.activeElement,h.control('cw-correction-result'));
    await h.click('cw-correction-back');assert.equal(h.doc.activeElement,h.control(entry));await h.click('cw-exception-back');
    assert.equal(h.control(pendingFilter).getAttribute('aria-pressed'),'true');assert.ok(h.control(list));
    assert.ok(h.text().includes(lang==='es'?'tanto excepciones pendientes como correcciones verificadas':'both pending exceptions and verified corrections'));
    h.h.target={...later,conversion:{...later.conversion,status:'reversed',version:8}};h.f.setCaps(capabilities());
    await h.mount();await h.click(correctedFilter);await h.click(list);await h.click(entry);
    assert.ok(h.text().includes(lang==='es'?'Versión aplicada al registrar el vínculo 7':'Applied version when the link was recorded 7'));
    assert.ok(h.text().includes(lang==='es'?'Fila incluida en el destino 2':'Included row in target 2'));
    assert.ok(h.text().includes(membershipId));assert.match(h.text(),/2026/);assert.equal(h.control('cw-correction-targets'),undefined);assert.equal(h.puts().length,1);
  }
});
test('pending reason guidance distinguishes ambiguous and unusable original identities without exposing any reference or offering a target',async t=>{
  for(const lang of ['es','en'])for(const reason of ['unusable_source_identity','ambiguous_source_identity']){
    const h=await correctionSetup(t,lang);h.h.reason=reason;await h.click(entry);
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-correction-reason]')[0].dataset.claimwizardCorrectionReason,reason);
    assert.ok(h.text().includes(reason==='ambiguous_source_identity'?(lang==='en'?'multiple rows':'varias filas'):(lang==='en'?'lacks a usable stable reference':'carece de una referencia estable utilizable')));
    assert.doesNotMatch(h.text(),/PRIVATE|ambiguous_source_identity|unusable_source_identity/);assert.equal(h.control('cw-correction-targets'),undefined);
    assert.equal(await h.view.controller.correction.targets(),false);assert.equal(h.puts().length,0);
  }
});
test('changing selected target or receipt, revoking write or discovering ambiguous identity before confirmation prevents the PUT',async t=>{
  for(const change of [h=>h.h.target={...later,conversion:{...later.conversion,version:9}},h=>h.h.target={...later,conversion:{...later.conversion,status:'reversed'}},
    h=>h.h.records.set(5,{...record(5),mappingVersion:4}),h=>h.f.setCaps(capabilities()),h=>h.h.reason='ambiguous_source_identity']){
    const h=await correctionSetup(t);await h.prepare();change(h);await h.click('cw-correction-confirm');
    assert.equal(h.puts().length,0);assert.equal(h.control('cw-correction-confirm'),undefined);assert.ok(!h.text().includes(targetBatch));
  }
});
test('incompatible target leaves original pending and lost or competing correction response reconciles by GET without replay',async t=>{
  for(const mode of ['rejected','lost','collision']){
    const h=await correctionSetup(t);await h.prepare();
    h.h.correct=n=>{
      if(mode==='rejected')return Response.json({error:'PRIVATE'},{status:409});
      h.h.corrections.set(n,{...verified(n),targetBatchVersion:mode==='collision'?11:7});
      if(mode==='lost')throw Error('lost');return Response.json({error:'PRIVATE'},{status:409});
    };
    await h.click('cw-correction-confirm');assert.equal(h.puts().length,1);assert.equal(h.calls.at(-1).method,'GET');
    assert.doesNotMatch(h.text(),/PRIVATE/);
    if(mode==='rejected')assert.match(h.text(),/exception remains pending/);else assert.match(h.text(),/Verified correction/);
    if(mode==='collision')assert.match(h.text(),/recorded 11/);
  }
});
test('a mismatched or late correction never republishes receipt data for a different session, mode or recorded exception',async t=>{
  for(const mode of ['busy-close','navigate','revoked','wrong-source','bad-reason','bad-complete']){
    const h=await correctionSetup(t),held=deferred(),started=deferred();
    h.h.readCorrection=async n=>{started.resolve();await held.promise;
      if(mode==='bad-reason')return Response.json(pending(n,'PRIVATE'));
      if(mode==='bad-complete')return Response.json({...verified(n),pendingReason:'awaiting_verification'});
      return Response.json({...verified(n),proposalId:mode==='wrong-source'?reviewerId:claimId});};
    h.press(entry);await started.promise;
    if(mode==='navigate')await h.click('mode-records');
    if(mode==='busy-close')await h.click('cw-correction-back');
    if(mode==='revoked')h.f.setCaps(['claims.read']);held.resolve();await h.ready();
    assert.ok(!h.text().includes(targetBatch));assert.doesNotMatch(h.text(),/PRIVATE/);assert.equal(h.puts().length,0);
    if(mode==='busy-close')assert.equal(h.doc.activeElement,h.control(entry));
  }
});
test('new proposal worklists have distinct empty states',async t=>{
  const h=await setup(t);await h.click(pendingFilter);assert.match(h.text(),/no proposals with pending exceptions/);
  await h.click(correctedFilter);assert.match(h.text(),/no proposals with verified corrections/);
});


const statusAction='cw-correction-target-status',statusBack=statusAction+'-back',statusRefresh=statusAction+'-refresh';
const batchStatus=()=>({proposalId:claimId,rowNumber:5,targetProposalId:targetId,targetBatchId:targetBatch,targetRowNumber:2,verifiedBatchVersion:7,currentBatchVersion:7,currentBatchStatus:'applied'});
async function verifiedSetup(t,lang='en'){
  const h=await correctionSetup(t,lang);
  h.h.corrections.set(5,verified(5));h.f.setCaps(capabilities());
  await h.click(entry);return h;
}

test('current target status requires explicit read from a verified receipt; refresh and return preserve historical versions and keyboard focus in both languages',async t=>{
  for(const lang of ['es','en']){
    const h=await verifiedSetup(t,lang);assert.ok(h.control(statusAction));assert.equal(h.calls.some(c=>c.path.endsWith('/target-status')),false);
    await h.click(statusAction);assert.equal(h.doc.activeElement,h.control(statusAction+'-result'));
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-correction-target-status]')[0].dataset.claimwizardCorrectionTargetStatus,'applied');
    assert.ok(h.text().includes(lang==='en'?'Current batch version 7':'Versión actual del lote 7'));
    h.h.statusRead=()=>Response.json({...batchStatus(),currentBatchVersion:8,currentBatchStatus:'reversed'});await h.click(statusRefresh);
    assert.ok(h.text().includes(lang==='en'?'Applied version at verification 7':'Versión aplicada al verificar 7'));
    assert.ok(h.text().includes(lang==='en'?'Current batch status Reversed':'Estado actual del lote Revertido'));
    assert.ok(h.text().includes(lang==='en'?'Current batch version 8':'Versión actual del lote 8'));
    assert.equal(h.calls.at(-1).options.headers['x-ocs-expected-membership-id'],membershipId);
    await h.click(statusBack);assert.equal(h.doc.activeElement,h.control(statusAction));assert.ok(h.text().includes(membershipId));
    assert.equal(h.puts().length,0);assert.equal(h.calls.filter(c=>c.path.endsWith('/target-status')).length,2);
  }
});

test('pending correction offers no status lookup; mismatched identities, versions, or inaccessible data cannot become current batch facts',async t=>{
  const h=await correctionSetup(t);await h.click(entry);assert.equal(h.control(statusAction),undefined);assert.equal(await h.view.controller.correction.inspectTarget(),false);
  assert.equal(h.calls.some(c=>c.path.endsWith('/target-status')),false);h.h.corrections.set(5,verified(5));await h.click('cw-correction-refresh');
  for(const patch of [{proposalId:targetId},{rowNumber:1},{targetProposalId:claimId},{targetBatchId:batchId},{targetRowNumber:1},{verifiedBatchVersion:6},
    {currentBatchStatus:'reversed'},{currentBatchVersion:8},{currentBatchStatus:'reversed',currentBatchVersion:9},{private:'PRIVATE'}]){
    h.h.statusRead=()=>Response.json({...batchStatus(),...patch});await h.click(statusAction);
    assert.match(h.text(),/could not be verified/);assert.ok(!h.text().includes(targetBatch));assert.equal(h.control(statusRefresh).disabled,false);
    await h.click(statusBack);
  }
  for(const code of [404,409,500]){
    h.h.statusRead=()=>Response.json({error:'PRIVATE'},{status:code});await h.click(statusAction);
    assert.match(h.text(),/could not be verified/);assert.doesNotMatch(h.text(),/PRIVATE/);await h.click(statusBack);
  }
});

test('cancelled requests, current mortgage denial and post-read revocation erase the target status',async t=>{
  for(const mode of ['return','navigate','scope','forbidden','changed-receipt']){
    const h=await verifiedSetup(t),held=deferred(),started=deferred();
    h.h.statusRead=async()=>{started.resolve();await held.promise;
      return mode==='forbidden'?Response.json({message:'PRIVATE'},{status:403}):Response.json(batchStatus());};
    h.press(statusAction);await started.promise;
    if(mode==='return')await h.click(statusBack);
    if(mode==='navigate')await h.click('mode-records');
    if(mode==='scope')h.f.hooks.caps=()=>({role:'agency_admin',capabilities:capabilities(),accessPolicyVersion:3});
    held.resolve();await h.ready();
    if(mode==='changed-receipt'){
      h.h.corrections.set(5,{...verified(5),targetRowNumber:3});await h.click(statusBack);assert.ok(h.view.controller.state.error);
    }
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-correction-target-status]').length,0);assert.doesNotMatch(h.text(),/PRIVATE/);
    if(mode==='return')assert.equal(h.doc.activeElement,h.control(statusAction));
    if(['scope','forbidden'].includes(mode)){assert.equal(h.view.controller.state.error,'denied');assert.ok(!h.text().includes(targetBatch));}
  }
});
