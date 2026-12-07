import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, summary, deferred, batchId, claimId, reviewerId } from './staff-import-center-test-fixture.js';
import { createStaffImportCenterView } from './staff-import-center-view.js';
import { sharedDocument, sharedText, waitShared, flushShared } from './staff-shared-view-dom-fixture.js';

const time='2026-11-20T07:35:42.987654Z';
const source=()=>({source:'ClaimWizard',status:'ready',checkpointVersion:14,snapshotGeneration:2,updatedAt:time,
  sourceChangedAt:null,restartRequest:null,attempt:{count:0,result:'never_run',startedAt:null,finishedAt:null}});
const row=(id=reviewerId)=>({id,source:'ClaimWizard',checkpointVersion:3,snapshotGeneration:2,
  itemCount:5,status:'pending_review',createdAt:time,conversion:null});
const conversion={batchId,status:'draft',version:1,itemCount:5,updatedAt:time,decidedAt:null};
const categories=['new_candidate','existing_match','conflict','invalid','already_imported'];
async function setup(t,{lang='en',second=false}={}) {
  const f=fixture(),doc=sharedDocument(lang);
  const state={source:source(),row:row(),calls:[],post:null,verify:null,revision:1};
  const caps=['agency.access.manage','clients.read','claims.read'];
  f.hooks.caps=()=>({role:'agency_admin',capabilities:state.caps??caps,accessPolicyVersion:state.revision});
  f.hooks.read=async(path,signal)=>{
    const url=new URL(path,'http://localhost');
    if(url.pathname.endsWith('batch-summaries'))return {items:[summary()],nextCursor:null};
    state.calls.push([url.pathname.endsWith('provider-sync-status')?'status':'summaries',url.searchParams.get('cursor')]);
    if(state.verify)await state.verify(path,signal);
    if(url.pathname.endsWith('/provider-sync-status'))return {items:state.source?[state.source]:[]};
    assert.ok(url.pathname.endsWith('provider-sync-proposal-summaries'));
    if(second && !url.searchParams.get('cursor'))return {items:[row(claimId)],nextCursor:'follow'};
    return {items:state.row?[state.row]:[],nextCursor:null};
  };
  const sdk=f.client.importCenter();f.client.importCenter=()=>({...sdk,async previewClaimWizardProposal({proposal,signal}){
    state.calls.push(['preview',proposal.id,proposal.checkpointVersion]);
    await state.post?.(signal);
    return {proposalId:proposal.id,source:'ClaimWizard',snapshotGeneration:proposal.snapshotGeneration,checkpointVersion:proposal.checkpointVersion,
      itemCount:5,mappingVersion:4,counts:Object.fromEntries(categories.map(k=>[k,1])),importableCount:1,requiresReview:3,
      rows:categories.map((status,i)=>({rowNumber:i+1,status,...(status==='already_imported'?{versionComparison:{relation:'changed',batchStatus:'applied'}}:{})})),...state.dto};
  }});
  const view=createStaffImportCenterView({...f.options,document:doc});t.after(()=>view.dispose());
  view.mount(doc.body);const ready=async()=>{await waitShared(()=>!view.controller.state.busy);await flushShared();};
  await ready();
  const control=id=>doc.body.querySelectorAll('[data-import-read-focus]').find(n=>n.dataset.importReadFocus===id);
  const press=id=>{const b=control(id);assert.ok(b,id);assert.equal(b.disabled,false);b.events.click();};
  const click=async id=>{press(id);await ready();};
  await click('mode-claimwizard');if(second)await click('claimwizard-more');
  return {f,doc,state,view,press,click,control,ready,open:'claimwizard-preview-'+reviewerId,text:()=>sharedText(doc.body),
    panels:()=>doc.body.querySelectorAll('[data-claimwizard-proposal-preview]')};
}

test('preview is explicit, tied to its selected page and displays only localized classification and aggregate counts',async t=>{
  for(const lang of ['es','en']){
    const h=await setup(t,{lang,second:true});
    assert.ok(h.control(h.open));assert.equal(h.state.calls.filter(([k])=>k==='preview').length,0);
    h.state.calls.length=0;await h.click(h.open);
    assert.deepEqual(h.state.calls,[['status',null],['summaries','follow'],['preview',reviewerId,3],['status',null],['summaries','follow']]);
    assert.equal(h.panels()[0].dataset.claimwizardProposalPreview,reviewerId);assert.equal(h.doc.activeElement.dataset.importReadFocus,'claimwizard-preview-result');
    const labels=lang==='es'?['Candidato nuevo','Coincidencia con expediente existente','Conflicto','Datos no válidos','Origen ya importado']:
      ['New candidate','Existing claim match','Conflict','Invalid data','Source already imported'];
    const rows=h.doc.body.querySelectorAll('[data-claimwizard-preview-row]');
    assert.deepEqual(rows.map(el=>el.textContent),labels.map((label,i)=>(lang==='es'?'Fila ':'Row ')+(i+1)+' · '+label));
    assert.ok(h.text().includes(lang==='es'?'Requieren revisión 3':'Require review 3'));
    assert.ok(h.text().includes(lang==='es'?'La versión declarada cambió · Lote anterior aplicado':'Declared version changed · Prior batch applied'));
    assert.doesNotMatch(h.text(),/new_candidate|sourceRecordId|mappingVersion|PRIVATE/);
    await h.click('claimwizard-preview-close');
    assert.equal(h.panels().length,0);assert.equal(h.doc.activeElement.dataset.importReadFocus,h.open);
    assert.deepEqual(h.state.calls.slice(-2),[['status',null],['summaries','follow']]);
    assert.equal(h.state.calls.filter(([k])=>k==='preview').length,1);
  }
});

test('preview is unavailable for converted, stale or different-generation proposals and nonready sources',async t=>{
  for(const change of [
    h=>h.state.row.conversion=conversion,h=>h.state.row.status='stale',h=>h.state.row.snapshotGeneration++,
    h=>Object.assign(h.state.source,{status:'source_changed',sourceChangedAt:time}),h=>h.state.source=null,
  ]){
    const h=await setup(t);const detached=h.control(h.open),old=h.view.controller.state.items[0];change(h);await h.click('refresh');
    assert.equal(h.control(h.open),undefined);detached.events.click();await h.ready();
    assert.equal(await h.view.controller.previewProviderProposal(old),false);
    assert.equal(h.state.calls.filter(([k])=>k==='preview').length,0);
  }
});

test('a proposal converted before confirmation, hidden from its page or changed after preview never publishes classifications',async t=>{
  for(const [stage,change] of [
    ['before',h=>h.state.row.conversion=conversion],['before',h=>h.state.row=null],['before',h=>h.state.revision++],
    ['after',h=>h.state.row.conversion=conversion],['after',h=>h.state.row.status='stale'],['after',h=>h.state.row.checkpointVersion++],
    ['after',h=>h.state.source.snapshotGeneration++],['after',h=>Object.assign(h.state.source,{status:'source_changed',sourceChangedAt:time})],
    ['after',h=>h.state.caps=['agency.access.manage']],['after',h=>h.state.revision++],['after',h=>h.state.dto={proposalId:claimId}],
  ]){
    const h=await setup(t);
    if(stage==='before')change(h);else h.state.post=()=>change(h);
    await h.click(h.open);
    assert.equal(h.panels().length,0);assert.equal(h.view.controller.state.providerPreview,null);assert.equal(h.view.controller.state.items.length,0);
    assert.doesNotMatch(h.text(),/Row 1|Fila 1/);assert.equal(h.state.calls.filter(([k])=>k==='preview').length,stage==='before'?0:1);
  }
});

test('close, navigation, losing the window or membership, and disposal suppress a late preview without repeating it',async t=>{
  for(const kind of ['close','navigate','hidden','membership','dispose']){
    const h=await setup(t),entered=deferred(),release=deferred();
    h.state.post=signal=>{entered.resolve(signal);return release.promise;};
    h.press(h.open);const signal=await entered.promise;
    assert.ok(h.text().includes('Checking the proposal'));
    if(kind==='close')await h.click('claimwizard-preview-close');
    if(kind==='navigate')await h.click('mode-batches');
    if(kind==='hidden'){h.doc.hidden=true;h.doc.emit('visibilitychange');}
    if(kind==='membership')h.f.setAuth({...h.f.auth,selectedAgency:{...h.f.auth.selectedAgency,membershipId:claimId}});
    if(kind==='dispose')h.view.dispose();
    release.resolve();await flushShared();assert.equal(signal.aborted,true);
    assert.equal(h.panels().length,0);assert.equal(h.state.calls.filter(([k])=>k==='preview').length,1);
    assert.doesNotMatch(h.text(),/Row 1|Fila 1/);
  }
});

test('the minimized result remains hidden while final source verification is held and after a late capability denial',async t=>{
  const h=await setup(t),entered=deferred(),release=deferred();
  h.state.post=()=>{
    h.state.verify=async(path)=>{
      if(path.includes('provider-sync-status')){entered.resolve();await release.promise;}
    };
  };
  h.press(h.open);await entered.promise;
  assert.equal(h.panels().length,0);assert.equal(h.view.controller.state.providerPreview,null);
  h.state.caps=['claims.read','clients.read'];release.resolve();await h.ready();
  assert.equal(h.panels().length,0);assert.equal(h.view.controller.state.items.length,0);
  assert.ok(h.text().includes('Current import-center access is unavailable'));
  assert.equal(h.state.calls.filter(([k])=>k==='preview').length,1);
});
