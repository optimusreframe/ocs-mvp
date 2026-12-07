import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, summary, record, deferred, batchId, claimId, reviewerId } from './staff-import-center-test-fixture.js';
import { createStaffImportCenterView } from './staff-import-center-view.js';
import { sharedDocument, sharedText, waitShared, flushShared } from './staff-shared-view-dom-fixture.js';

const time='2026-11-20T07:35:42.987654-05:00';
const status=()=>({source:'ClaimWizard',status:'ready',checkpointVersion:4,snapshotGeneration:3,updatedAt:time,
  sourceChangedAt:null,restartRequest:null,attempt:{count:0,result:'never_run',startedAt:null,finishedAt:null}});
const proposal=(id=claimId,patch={})=>({id,source:'ClaimWizard',checkpointVersion:3,snapshotGeneration:2,
  itemCount:4,status:'pending_review',createdAt:time,conversion:null,...patch});
const conversion=()=>({batchId,status:'applied',version:3,itemCount:4,updatedAt:time,decidedAt:time});
async function setup(t,lang='en') {
  const f=fixture(),doc=sharedDocument(lang);
  const state={statuses:[status()],pages:[{items:[proposal()],nextCursor:'next'},{items:[proposal(reviewerId)],nextCursor:null}]};
  f.hooks.read=async(path,signal)=>{
    const url=new URL(path,'http://localhost');
    if(url.pathname.endsWith('/batch-summaries'))return {items:[summary()],nextCursor:null};
    if(url.pathname.endsWith('/reconciliation')){
      assert.equal(url.pathname,'/v1/import-center/provider-sync-proposals/'+reviewerId+'/reconciliation');
      assert.equal(url.searchParams.toString(),'batchId='+batchId);
      return state.readReconciliation(signal);
    }
    if(url.pathname.endsWith('/lineage')){
      if(state.holdLineage)await state.holdLineage(signal);
      return {items:state.records??[],nextCursor:null};
    }
    if(url.pathname.endsWith('/claimwizard-export-absences'))return state.readAbsences(url);
    if(url.pathname.endsWith('/provider-sync-status'))return {items:state.statuses};
    assert.equal(url.pathname,'/v1/import-center/provider-sync-proposal-summaries');
    assert.equal(url.searchParams.get('source'),'ClaimWizard');assert.equal(url.searchParams.get('limit'),'25');
    if(state.hold)await state.hold(signal,url);
    if(url.searchParams.has('selection')){
      assert.equal(url.searchParams.get('selection'),'partial');
      return state.partialPages[url.searchParams.has('cursor')?1:0];
    }
    return state.pages[url.searchParams.has('cursor')?1:0];
  };
  const view=createStaffImportCenterView({...f.options,document:doc}); t.after(()=>view.dispose());
  view.mount(doc.body);await waitShared(()=>!view.controller.state.busy);
  const control=k=>doc.body.querySelectorAll('[data-import-read-focus]').find(n=>n.dataset.importReadFocus===k);
  const click=async key=>{assert.ok(control(key));control(key).events.click();await waitShared(()=>!view.controller.state.busy);await flushShared();};
  return {f,doc,view,state,control,click,text:()=>sharedText(doc.body),rows:()=>doc.body.querySelectorAll('[data-claimwizard-proposal]')};
}

test('ClaimWizard distinguishes empty source and proposal history from a source which has never run in both languages',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);h.state.statuses=[{...status(),source:'Airtable'}];h.state.pages[0]={items:[],nextCursor:null};
    await h.click('mode-claimwizard');
    assert.ok(h.text().includes(lang==='en'?'No recorded source status':'Sin estado de origen registrado'));
    assert.ok(h.text().includes(lang==='en'?'There are no ClaimWizard proposals':'No hay propuestas de ClaimWizard'));
    assert.equal(h.doc.activeElement.dataset.importReadFocus,'result');assert.equal(h.control('source'),undefined);
    h.state.statuses=[status()];await h.click('refresh');
    const attempted=h.doc.body.querySelectorAll('[data-claimwizard-attempt]')[0];assert.equal(attempted.dataset.claimwizardAttempt,'never_run');
    assert.equal(attempted.textContent,lang==='en'?'No recorded runs':'Sin ejecuciones registradas');
  }
});

test('Changed source, historical stale proposal and linked batch remain independent of each other across two pages',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);
    h.state.statuses=[{...status(),status:'source_changed',sourceChangedAt:time,
      attempt:{result:'source_changed',count:3,startedAt:time,finishedAt:time}}];
    h.state.pages[1]={items:[proposal(reviewerId,{status:'stale',conversion:{...conversion(),itemCount:1}})],nextCursor:null};
    await h.click('mode-claimwizard');
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-status]')[0].dataset.claimwizardStatus,'source_changed');
    assert.ok(h.text().includes(lang==='en'?'Source changed':'El origen cambió'));
    await h.click('claimwizard-more');assert.equal(h.rows().length,1);assert.equal(h.rows()[0].dataset.claimwizardProposal,reviewerId);
    assert.ok(h.text().includes(lang==='en'?'Stale proposal':'Propuesta obsoleta'));
    assert.ok(h.text().includes(lang==='en'?'Converted proposal':'Propuesta convertida'));
    assert.ok(h.text().includes(lang==='en'?'Linked batch':'Lote vinculado'));
    for(const counts of [['Filas propuestas 4','Proposed rows 4'],['Filas incluidas en el lote 1','Rows included in the batch 1'],
      ['Filas que quedaron fuera del lote 3','Rows left out of the batch 3']])assert.ok(h.text().includes(counts[lang==='en'?1:0]));
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-linked-batch]')[0].textContent,batchId);
    assert.equal(h.doc.activeElement.dataset.importReadFocus,'result');assert.equal(h.control('claimwizard-more'),undefined);
    await h.click('claimwizard-previous');assert.equal(h.rows()[0].dataset.claimwizardProposal,claimId);
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-linked-batch]').length,0);
    const calls=h.f.calls.filter(x=>x[0]==='read'&&x[1].includes('provider-sync'));
    assert.equal(calls.filter(call=>call[1].endsWith('/provider-sync-status')).length,3);
    assert.deepEqual(calls.filter(call=>call[1].includes('summaries')).map(call=>new URL(call[1],'http://localhost').searchParams.get('cursor')),[null,'next',null]);
  }
});

test('current converted proposal names the conversion and batch status while preserving the recorded proposal status',async t=>{
  for(const lang of ['en','es']){
    const h=await setup(t,lang);
    h.state.pages[0]={items:[proposal(claimId,{snapshotGeneration:3,conversion:conversion()})],nextCursor:null};
    await h.click('mode-claimwizard');
    const status=h.doc.body.querySelectorAll('[data-claimwizard-proposal-state]')[0];
    assert.equal(status.dataset.claimwizardProposalState,'pending_review');
    assert.equal(status.textContent,lang==='en'?'Converted proposal':'Propuesta convertida');
    assert.ok(h.text().includes(lang==='en'?'Batch status Applied':'Estado del lote Aplicado'));
    assert.equal(h.control('claimwizard-preview-'+claimId),undefined);
    assert.ok(!h.text().includes(lang==='en'?'Pending review':'Pendiente de revisión'));
  }
});

test('ClaimWizard declines payload fields, wrong sources, invalid shapes, duplicate identities and cyclic pages',async t=>{
  const h=await setup(t);await h.click('mode-claimwizard');
  for(const invalid of [
    {items:[proposal(claimId,{items:[{name:'PRIVATE'}]})],nextCursor:null},
    {items:[proposal(claimId,{source:'Google Sheets'})],nextCursor:null},
    {items:[proposal(claimId,{createdAt:'2026-02-30T00:00:00Z'})],nextCursor:null},
    {items:[proposal(claimId,{conversion:{...conversion(),pageKey:'PRIVATE'}})],nextCursor:null},
    {items:[proposal(claimId,{conversion:{...conversion(),itemCount:5}})],nextCursor:null},
    {items:[proposal(),proposal()],nextCursor:null},{items:[],nextCursor:'next'},
  ]){
    h.state.pages[0]=invalid;await h.click('refresh');
    assert.equal(h.rows().length,0);assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-status]').length,0);
    assert.ok(h.text().includes('ClaimWizard could not be read'));assert.equal(h.text().includes('PRIVATE'),false);
  }
  h.state.pages[0]={items:[proposal()],nextCursor:'next'};
  for(const invalid of [{items:[proposal()],nextCursor:null},{items:[proposal(reviewerId)],nextCursor:'next'}]){
    h.state.pages[1]=invalid;await h.click('refresh');await h.click('claimwizard-more');
    assert.equal(h.rows().length,0);assert.ok(h.text().includes('pagination changed'));
  }
  h.state.statuses=[{...status(),attempt:{...status().attempt,workerId:'PRIVATE'}}];await h.click('refresh');
  assert.equal(h.rows().length,0);assert.ok(h.text().includes('ClaimWizard could not be read'));
});

test('Navigation, membership change and capability loss retire held ClaimWizard reads and prior page data',async t=>{
  for(const kind of ['navigate','membership','capability','hide','dispose']){
    const h=await setup(t);await h.click('mode-claimwizard');
    const latch=deferred(),started=deferred();h.state.hold=signal=>{started.resolve(signal);return latch.promise;};
    h.control('claimwizard-more').events.click();const signal=await started.promise;
    assert.equal(h.rows().length,0);assert.ok(h.text().includes('Verifying access'));
    if(kind==='navigate'){
      assert.equal(h.control('mode-batches').disabled,false);await h.click('mode-batches');assert.equal(signal.aborted,true);
    } else if(kind==='membership')h.f.setAuth({...h.f.auth,selectedAgency:{...h.f.auth.selectedAgency,membershipId:claimId}});
    else if(kind==='capability')h.f.setCaps(['agency.access.manage','claims.read']);
    else if(kind==='hide'){h.doc.hidden=true;h.doc.emit('visibilitychange');}
    else h.view.dispose();
    latch.resolve();await flushShared();
    assert.equal(h.rows().length,0);assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-status]').length,0);
    assert.ok(!h.text().includes(reviewerId));
    if(kind==='capability')assert.ok(h.text().includes('Current import-center access is unavailable'));
    if(kind==='navigate')assert.equal(h.view.controller.state.mode,'batches');
    if(kind==='hide')assert.ok(h.text().includes('Data was hidden'));
    if(kind==='dispose')assert.equal(signal.aborted,true);
  }
});

test('ClaimWizard changes in source or policy between pages withdraw summaries before showing the continuation',async t=>{
  for(const kind of ['source','policy']){
    const h=await setup(t);
    let revision=4;h.f.hooks.caps=()=>({role:'agency_admin',capabilities:['agency.access.manage','clients.read','claims.read'],accessPolicyVersion:revision});
    await h.click('mode-claimwizard');if(kind==='source')h.state.statuses=[{...status(),checkpointVersion:5}];else revision++;
    await h.click('claimwizard-more');assert.equal(h.rows().length,0);assert.ok(h.text().includes('pagination changed'));
    await h.click('refresh');assert.equal(h.rows().length,1);
  }
});


test('A converted ClaimWizard proposal opens only its own batch records and returns to a fresh source page',async t=>{
  const h=await setup(t);
  for(const batchStatus of ['draft','pending','applied','rejected','cancelled','reversed']){
    const hasRecords=['applied','reversed'].includes(batchStatus);
    h.state.records=hasRecords?[record(batchStatus==='reversed'?{claimId:null,reversed:true}:{})]:[];
    h.state.pages[0]={items:[proposal(claimId,{status:'stale',conversion:{...conversion(),status:batchStatus}}),proposal(reviewerId)],nextCursor:null};
    await h.click('mode-claimwizard');
    assert.equal(h.control('claimwizard-records-'+reviewerId),undefined);
    const owned=h.view.controller.state.items[0],before=h.f.calls.length;
    assert.equal(await h.view.controller.showLinkedRecords({...owned}),false);
    assert.equal(h.f.calls.length,before);
    await h.click('claimwizard-records-'+claimId);
    assert.equal(h.view.controller.state.mode,'records');
    const reads=h.f.calls.slice(before).filter(([kind])=>kind==='read');
    assert.equal(reads.length,1);
    const url=new URL(reads[0][1],'http://localhost');
    assert.equal(url.pathname,'/v1/import-center/lineage');
    assert.deepEqual(Object.fromEntries(url.searchParams),{limit:'25',source:'ClaimWizard',sort:'newest',batchId});
    assert.equal(h.view.controller.state.items.length,hasRecords?1:0);
    assert.equal(h.control('source').disabled,true);
    assert.equal(h.doc.activeElement.dataset.importReadFocus,'result');
    if(!hasRecords)assert.ok(h.text().includes('No authorized records match the applied filters.'));
    assert.equal(await h.view.controller.showLinkedRecords(owned),false);
  }
});

test('Linked batch navigation withdraws identifiers on changed access before and after the lineage read',async t=>{
  for(const kind of ['before','after','revoked','membership','foreignBatch']){
    const h=await setup(t);let revision=1,caps=['agency.access.manage','claims.read','clients.read'];
    h.f.hooks.caps=()=>({role:'agency_admin',capabilities:caps,accessPolicyVersion:revision});
    h.state.pages[0]={items:[proposal(claimId,{conversion:conversion()})],nextCursor:null};
    h.state.records=[record(kind==='foreignBatch'?{batchId:reviewerId}:{})];
    await h.click('mode-claimwizard');
    const before=h.f.calls.length;
    if(kind==='before')revision++;
    if(['before','foreignBatch'].includes(kind)){
      await h.click('claimwizard-records-'+claimId);
    }else{
      const gate=deferred(),started=deferred();
      h.state.holdLineage=()=>{started.resolve();return gate.promise;};
      h.control('claimwizard-records-'+claimId).events.click();
      await started.promise;
      if(kind==='after')revision++;
      if(kind==='revoked')caps=['agency.access.manage','claims.read'];
      if(kind==='membership')h.f.setAuth({...h.f.auth,selectedAgency:{...h.f.auth.selectedAgency,membershipId:reviewerId}});
      gate.resolve();await waitShared(()=>!h.view.controller.state.busy);await flushShared();
    }
    assert.equal(h.view.controller.state.items.length,0);
    assert.equal(h.text().includes('PRIVATE'),false);
    assert.equal(h.rows().length,0);
    if(kind!=='foreignBatch')assert.equal(h.text().includes(batchId.slice(0,8)),false);
    if(kind==='before')assert.equal(h.f.calls.slice(before).filter(([x])=>x==='read').length,0);
  }
});


const reconciledRow=()=>proposal(reviewerId,{status:'stale',itemCount:5,conversion:{...conversion(),itemCount:1,status:'reversed'}});
const reconciled=()=>({proposalId:reviewerId,batchId,source:'ClaimWizard',batchStatus:'reversed',batchVersion:3,evidence:'captured',
  proposalItemCount:5,includedCount:1,omittedCount:4,rows:[
    {rowNumber:1,status:'new_candidate',included:false},{rowNumber:2,status:'invalid',included:false},
    {rowNumber:3,status:'already_imported',included:false},{rowNumber:4,status:'conflict',included:false},
    {rowNumber:5,status:'new_candidate',included:true}]});
const reconcileAction='claimwizard-reconciliation-'+reviewerId;
async function convertedPage(t,lang='en'){
  const h=await setup(t,lang);
  h.state.pages[1]={items:[reconciledRow()],nextCursor:null};h.state.readReconciliation=()=>reconciled();
  await h.click('mode-claimwizard');await h.click('claimwizard-more');
  return h;
}
test('historical reconciliation preserves ordinals across filters, separates current batch state, and restores the originating page and focus',async t=>{
  for(const lang of ['es','en']){
    const h=await convertedPage(t,lang);await h.click(reconcileAction);
    assert.equal(h.doc.activeElement,h.control('claimwizard-reconciliation-result'));
    const rows=()=>h.doc.body.querySelectorAll('[data-claimwizard-reconciliation-row]');
    assert.deepEqual(rows().map(x=>x.dataset.claimwizardReconciliationRow),['1','2','3','4','5']);
    assert.ok(h.text().includes(lang==='es'?'Clasificación al crear el lote':'Classification when the batch was created'));
    assert.ok(h.text().includes(lang==='es'?'Estado del lote Revertido':'Batch status Reversed'));
    assert.ok(rows()[0].textContent.includes(lang==='es'?'Omitida · Candidato nuevo':'Omitted · New candidate'));
    assert.ok(rows()[4].textContent.includes(lang==='es'?'Incluida · Candidato nuevo':'Included · New candidate'));
    await h.click('claimwizard-reconciliation-included');assert.deepEqual(rows().map(x=>x.dataset.claimwizardReconciliationRow),['5']);
    await h.click('claimwizard-reconciliation-omitted');assert.deepEqual(rows().map(x=>x.dataset.claimwizardReconciliationRow),['1','2','3','4']);
    assert.equal(h.doc.activeElement,h.control('claimwizard-reconciliation-omitted'));
    await h.click('claimwizard-reconciliation-close');assert.equal(rows().length,0);
    assert.equal(h.doc.activeElement,h.control(reconcileAction));assert.equal(h.view.controller.state.providerPage,2);
  }
});
test('legacy reconciliation provides totals without inferred ordinals or reasons, including zero omitted',async t=>{
  for(const lang of ['es','en']){
    const h=await convertedPage(t,lang),row=h.state.pages[1].items[0];row.conversion.itemCount=5;
    h.state.readReconciliation=()=>({...reconciled(),evidence:'counts_only',includedCount:5,omittedCount:0,rows:[]});
    await h.click('refresh');await h.click('claimwizard-more');await h.click(reconcileAction);
    assert.ok(h.text().includes(lang==='es'?'El detalle por fila no está disponible.':'Individual row details are unavailable.'));
    assert.ok(h.text().includes(lang==='es'?'Filas que quedaron fuera del lote 0':'Rows left out of the batch 0'));
    assert.equal(h.control('claimwizard-reconciliation-included'),undefined);
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-reconciliation-row]').length,0);
  }
});
test('mismatched identities, version, counts, unknown or out-of-order classification never publish historical evidence',async t=>{
  const h=await convertedPage(t);
  for(const change of [v=>v.proposalId=claimId,v=>v.batchId=claimId,v=>v.source='Airtable',v=>v.batchVersion++,v=>v.batchStatus='draft',
    v=>v.includedCount++,v=>v.omittedCount--,v=>v.proposalItemCount--,v=>v.rows.pop(),v=>v.rows[0].rowNumber=2,v=>v.rows[1].status='missing',
    v=>v.rows[0].included=true,v=>v.rows[4].status='conflict',v=>v.rows[0].private='secret',v=>v.evidence='counts_only',v=>v.evidence='legacy']){
    h.state.readReconciliation=()=>{const result=reconciled();change(result);return result;};
    await h.click(reconcileAction);assert.ok(h.view.controller.state.error);
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-reconciliation]').length,0);
    assert.doesNotMatch(h.text(),/secret/);
    await h.click('refresh');await h.click('claimwizard-more');
  }
});
test('late reconciliation is discarded on close, navigation, hidden document, changed scope or lost read authority',async t=>{
  for(const mode of ['close','navigate','hide','membership','permission','scope','forbidden']){
    const h=await convertedPage(t),arrived=deferred(),held=deferred();
    h.state.readReconciliation=async signal=>{arrived.resolve(signal);await held.promise;
      if(mode==='forbidden')throw Object.assign(Error('PRIVATE'),{status:403});return reconciled();};
    h.control(reconcileAction).events.click();const signal=await arrived.promise;
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-reconciliation]').length,0);
    if(mode==='close')await h.click('claimwizard-reconciliation-close');
    if(mode==='navigate')await h.click('mode-records');
    if(mode==='hide'){h.doc.hidden=true;h.doc.emit('visibilitychange');}
    if(mode==='membership')h.f.setAuth({...h.f.auth,selectedAgency:{...h.f.auth.selectedAgency,membershipId:claimId}});
    if(mode==='permission')h.f.setCaps(['clients.read','agency.access.manage']);
    if(mode==='scope')h.f.hooks.caps=()=>({role:'agency_admin',capabilities:['clients.read','claims.read','agency.access.manage'],accessPolicyVersion:7});
    held.resolve();await waitShared(()=>!h.view.controller.state.busy);await flushShared();
    assert.equal(h.doc.body.querySelectorAll('[data-claimwizard-reconciliation]').length,0);assert.doesNotMatch(h.text(),/PRIVATE/);
    if(['close','navigate','hide','membership'].includes(mode))assert.equal(signal.aborted,true);
    else assert.equal(h.view.controller.state.error,'denied');
    if(mode==='close')assert.equal(h.doc.activeElement,h.control(reconcileAction));
  }
});


const worklist=key=>'claimwizard-selection-'+key;
const summaryQueries=h=>h.f.calls.filter(c=>c[0]==='read'&&c[1].includes('provider-sync-proposal-summaries'))
  .map(c=>{const q=new URL(c[1],'http://localhost').searchParams;return [q.get('selection'),q.get('cursor')];});

test('partial worklist restarts paging and retains its filter and cursor when reading reconciliation and returning',async t=>{
  for(const lang of ['es','en']){
    const h=await setup(t,lang);
    h.state.partialPages=[
      {items:[proposal(claimId,{conversion:{...conversion(),itemCount:1}})],nextCursor:'partial-next'},
      {items:[reconciledRow()],nextCursor:null}
    ];
    h.state.readReconciliation=()=>reconciled();
    await h.click('mode-claimwizard');await h.click('claimwizard-more');
    assert.equal(h.control(worklist('all')).textContent,lang==='en'?'All proposals':'Todas las propuestas');
    assert.equal(h.control(worklist('partial')).textContent,lang==='en'?'With rows left out of the batch':'Con filas fuera del lote');
    await h.click(worklist('partial'));assert.equal(h.view.controller.state.providerPage,1);
    assert.equal(h.control(worklist('partial')).getAttribute('aria-pressed'),'true');assert.equal(h.doc.activeElement,h.control(worklist('partial')));
    await h.click('claimwizard-more');await h.click(reconcileAction);await h.click('claimwizard-reconciliation-omitted');
    await h.click('claimwizard-reconciliation-close');assert.equal(h.view.controller.state.providerPage,2);
    assert.equal(h.doc.activeElement,h.control(reconcileAction));assert.equal(h.control(worklist('partial')).getAttribute('aria-pressed'),'true');
    await h.click('claimwizard-previous');await h.click('refresh');await h.click(worklist('all'));
    assert.deepEqual(summaryQueries(h),[[null,null],[null,'next'],['partial',null],['partial','partial-next'],
      ['partial','partial-next'],['partial',null],['partial',null],[null,null]]);
  }
});

test('empty partial worklist and an invalid nonpartial result have distinct outcomes in both languages',async t=>{
  for(const lang of ['es','en']){
    const h=await setup(t,lang);h.state.partialPages=[{items:[],nextCursor:null}];
    await h.click('mode-claimwizard');await h.click(worklist('partial'));
    assert.ok(h.text().includes(lang==='en'?'No proposals have rows left out of the batch.':'No hay propuestas con filas fuera del lote.'));
    for(const wrong of [proposal(),proposal(claimId,{conversion:conversion()})]){
      h.state.partialPages[0]={items:[wrong],nextCursor:null};await h.click('refresh');
      assert.equal(h.rows().length,0);assert.equal(h.view.controller.state.error,'readError');
    }
    await h.click(worklist('all'));assert.equal(h.rows().length,1);assert.equal(h.view.controller.state.error,'');
  }
});

test('replacing an outstanding filtered request aborts its cursor and never repaints late rows or errors',async t=>{
  const h=await setup(t),arrived=deferred(),release=deferred();
  h.state.partialPages=[{items:[reconciledRow()],nextCursor:null}];await h.click('mode-claimwizard');
  h.state.hold=async(signal,url)=>{if(url.searchParams.has('selection')){arrived.resolve(signal);await release.promise;}};
  h.control(worklist('partial')).events.click();const signal=await arrived.promise;
  assert.equal(h.control(worklist('all')).disabled,false);assert.equal(h.rows().length,0);
  await h.click(worklist('all'));assert.equal(signal.aborted,true);release.resolve();await flushShared();
  assert.deepEqual(h.rows().map(x=>x.dataset.claimwizardProposal),[claimId]);assert.equal(h.view.controller.state.error,'');
  assert.equal(h.control(worklist('all')).getAttribute('aria-pressed'),'true');
  assert.deepEqual(summaryQueries(h),[[null,null],['partial',null],[null,null]]);
});

test('invalid SDK worklist filters are rejected without transport',async()=>{
  const {sdk,calls}=fixture();
  for(const selection of ['all','complete','',null,[],{}])
    assert.throws(()=>sdk.listClaimWizardProposals({selection}),TypeError);
  assert.equal(calls.length,0);
});

test('closed export requires a fresh explicit confirmation, rejects changed head and ignores a second submit',async t=>{
  const h=await setup(t),head={...status(),exportClosed:true};
  h.state.statuses=[head];
  let posts=0;
  h.f.hooks.restartGeneration=async version=>{
    posts++;assert.equal(version,head.checkpointVersion);
    return {id:claimId,source:'ClaimWizard',expectedCheckpointVersion:version,status:'pending',completedGeneration:null,
      requestedAt:time,updatedAt:time,externalServices:false};
  };
  await h.click('mode-claimwizard');
  await h.click('cw-generation-prepare');assert.equal(h.doc.activeElement.dataset.importReadFocus,'cw-generation-confirm');
  await h.click('cw-generation-cancel');assert.equal(h.doc.activeElement.dataset.importReadFocus,'cw-generation-prepare');
  await h.click('cw-generation-prepare');h.state.statuses=[{...head,snapshotGeneration:4}];
  await h.click('cw-generation-confirm');assert.equal(posts,0);assert.equal(h.view.controller.state.error,'changed');
  await h.click('refresh');await h.click('cw-generation-prepare');
  const button=h.control('cw-generation-confirm');button.events.click();button.events.click();
  await waitShared(()=>!h.view.controller.state.busy);await flushShared();
  assert.equal(posts,1);assert.equal(h.doc.activeElement.dataset.importReadFocus,'cw-generation-receipt');
  assert.equal(h.control('cw-generation-confirm'),undefined);
  await h.click('refresh');await h.click('cw-generation-prepare');h.f.setCaps(['clients.read','claims.read']);
  await h.click('cw-generation-confirm');assert.equal(posts,1);assert.equal(h.view.controller.state.error,'denied');
});

test('Staff comparison pages disclose ordinal references, return focus and redact after head or Mortgage access changes',async t=>{
  const h=await setup(t),head={...status(),exportClosed:true};
  let visible=true;
  h.f.hooks.caps=()=>({role:'agency_admin',capabilities:['agency.access.manage','clients.read','claims.read'],
    accessPolicy:{mortgageVisibility:visible?'visible':'hidden'}});
  h.state.statuses=[head];
  const rows=Array.from({length:25},(_,i)=>({proposalId:claimId,rowNumber:i+1})),pages=[];
  const report={previousGeneration:2,currentGeneration:3,ambiguousMissing:1};
  h.state.readAbsences=url=>{
    pages.push(url.searchParams.toString());
    return {...report,items:url.searchParams.has('cursor')?[{proposalId:batchId,rowNumber:1}]:rows,nextCursor:url.searchParams.has('cursor')?null:'second'};
  };
  await h.click('mode-claimwizard');
  await h.click('cw-absences-open');assert.equal(h.view.controller.state.absences.items.length,25);
  assert.equal(h.doc.activeElement.dataset.importReadFocus,'cw-absences-result');
  await h.click('cw-absences-next');assert.equal(h.view.controller.state.absences.items.length,1);
  await h.click('cw-absences-previous');assert.equal(h.view.controller.state.absencePage,1);
  assert.equal(pages[0],pages[2]);assert.match(pages[1],/cursor=second/);
  await h.click('cw-absences-close');assert.equal(h.doc.activeElement.dataset.importReadFocus,'cw-absences-open');
  h.state.readAbsences=()=>({...report,items:[],nextCursor:null});await h.click('cw-absences-open');assert.match(h.text(),/No individual rows/);
  await h.click('cw-absences-close');
  h.state.readAbsences=()=>{h.state.statuses=[{...head,checkpointVersion:5}];return {...report,items:rows,nextCursor:null};};
  await h.click('cw-absences-open');assert.equal(h.view.controller.state.error,'changed');assert.equal(h.view.controller.state.absences,null);
  h.state.readAbsences=()=>{visible=false;return {...report,items:rows,nextCursor:null};};
  await h.click('refresh');await h.click('cw-absences-open');
  assert.equal(h.view.controller.state.error,'denied');assert.equal(h.view.controller.state.absences,null);
  await h.click('refresh');assert.equal(h.control('cw-absences-open'),undefined);
});
