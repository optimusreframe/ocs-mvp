import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStaffEntryPortfolio } from './staff-entry-portfolio.js';
import { createStaffImportCenterView } from './staff-import-center-view.js';
import { createStaffImportCenterController } from './staff-import-center-controller.js';
import { linkedImportReference, linkedImportFocus } from './staff-import-claim-reference.js';
import { agencyId, membershipId, batchId, claimId, reviewerId, fixture, record, deferred } from './staff-import-center-test-fixture.js';
import { sharedDocument, sharedText, waitShared, flushShared } from './staff-shared-view-dom-fixture.js';

const filters={source:'ClaimWizard',q:'CW-SYNTHETIC',sort:'oldest',batchId};
const origin=()=>linkedImportReference(record(),filters,'next',2);
const policy={claimScope:'agency_wide',clientScope:'agency_wide',documentAccess:'all',noteAccess:'all',taskScope:'agency_wide',
  mortgageVisibility:'visible',clientContactVisibility:'visible'};
const caps=['agency.access.manage','clients.read','claims.read'];
const report=(body,status=200)=>({status,ok:status===200,json:async()=>body});
function setupClaim(t,configure=()=>{}) {
  const doc=sharedDocument(),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const el=create(tag);el.ownerDocument=doc;el.removeAttribute=k=>delete el.attrs[k];return el;};
  const workspace=doc.createElement('section');doc.body.append(workspace);
  const state={caps:[...caps],scopeVersion:1,lineage:0,lineageStatus:200,summaryStatus:200,session:0};
  const summary={id:claimId,clientId:reviewerId,clientName:'Authorized current client',version:4,lossType:'water',lossDate:'2026-10-10',
    region:'FL',propertyLinked:true,stage:'review',status:'open'};
  const requests=[];
  configure(state,summary);
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    const url=new URL(path,'http://localhost');requests.push(url.pathname);
    assert.equal(options.headers['x-ocs-agency-id'],agencyId);assert.equal(options.headers['x-ocs-expected-membership-id'],membershipId);
    assert.equal(options.method??'GET','GET');
    if(url.pathname==='/v1/agency/my-capabilities')return report({role:'agency_admin',capabilities:state.caps,accessPolicy:policy,accessPolicyVersion:state.scopeVersion});
    if(url.pathname==='/v1/import-center/lineage'){
      state.lineage++;assert.equal(url.searchParams.get('cursor'),'next');assert.equal(url.searchParams.get('batchId'),batchId);
      const item=record({claimNumber:'Current authorized number '+state.lineage,...state.row?.(state.lineage)});
      return report({items:[item],nextCursor:null},state.lineageStatus);
    }
    if(url.pathname==='/v1/claims/'+claimId+'/summary'){
      await state.summary?.(options.signal);
      return report(summary,state.summaryStatus);
    }
    assert.fail('Unexpected route '+url.pathname);
  });
  const session={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'agency_admin'}}};
  const view=mountStaffEntryPortfolio({workspace,session,current:()=>true,t:(_es,en)=>en,
    onSessionExpired:()=>{state.session++;view.dispose();},importReference:origin()});
  t.after(()=>view.dispose());
  return {workspace,doc,state,view,requests,text:()=>sharedText(workspace)};
}

test('lineage opens the normal claim summary and panels with the current authorized client and latest claim number',async t=>{
  const f=setupClaim(t);
  await waitShared(()=>f.workspace.querySelectorAll('[data-staff-claim-summary]').length);
  assert.match(f.text(),/Current authorized number 2/);
  assert.ok(f.text().includes('Authorized current client'));assert.ok(f.text().includes('Claim tasks'));assert.ok(f.text().includes('Claim documents'));
  assert.ok(!f.text().includes('PRIVATE'));assert.ok(!f.text().includes('Back to portfolio'));
  assert.equal(f.workspace.querySelectorAll('input').length,0);
  assert.equal(f.doc.activeElement.getAttribute('role'),'region');
  assert.deepEqual(f.requests,['/v1/agency/my-capabilities','/v1/import-center/lineage','/v1/claims/'+claimId+'/summary','/v1/import-center/lineage','/v1/agency/my-capabilities']);
});

test('denial, cross-reference, reversal during a held summary and session expiry withdraw all private claim fields',async t=>{
  for(const fault of ['scopeBefore','403','404','401','mismatch','reversed','relinked','capsAfter']){
    await t.test(fault,async t=>{
      const f=setupClaim(t,(s,summary)=>{
        if(fault==='scopeBefore')s.lineageStatus=403;
        if(['403','404','401'].includes(fault))s.summaryStatus=Number(fault);
        if(fault==='mismatch')summary.id=reviewerId;
        if(fault==='reversed')s.row=count=>({reversed:count===2});
        if(fault==='relinked')s.row=count=>({claimId:count===2?reviewerId:claimId});
        if(fault==='capsAfter')s.summary=()=>{s.caps=['claims.read'];};
      });
      await waitShared(()=>fault==='401'?f.state.session>0:f.workspace.querySelectorAll('[data-staff-import-claim-unavailable]').length);
      assert.equal(f.workspace.querySelectorAll('[data-staff-claim-summary]').length,0);
      assert.doesNotMatch(f.text(),/Authorized current client|Current authorized number|PRIVATE|Claim tasks/);
      if(fault==='scopeBefore')assert.ok(!f.requests.some(x=>x.endsWith('/summary')));
    });
  }
});

test('closing the destination aborts the held summary and discards its response',async t=>{
  const entered=deferred(),release=deferred();
  const f=setupClaim(t,state=>{state.summary=signal=>{entered.resolve(signal);return release.promise;};});
  const signal=await entered.promise;f.view.dispose();
  assert.equal(signal.aborted,true);release.resolve();await flushShared();
  assert.equal(f.workspace.children.length,0);assert.equal(f.state.lineage,1);
});

test('return restores applied filters and preceding pages, then focuses the exact surviving source record or the result',async t=>{
  for(const result of ['present','removed','relinked','reversed','denied']){
    const f=fixture(),doc=sharedDocument('en'),calls=[];
    const first=record({sourceRecordId:'CW-SYNTHETIC-0',claimId:reviewerId});
    const later=()=>result==='removed'?[]:[record({claimId:result==='relinked'?reviewerId:claimId,reversed:result==='reversed'})];
    f.hooks.read=async path=>{
      const url=new URL(path,'http://localhost');assert.equal(url.pathname,'/v1/import-center/lineage');
      assert.equal(url.searchParams.get('batchId'),batchId);assert.equal(url.searchParams.get('sort'),'oldest');assert.equal(url.searchParams.get('q'),'CW-SYNTHETIC');
      calls.push(url.searchParams.get('cursor'));
      if(result==='denied')throw Object.assign(Error(),{status:403});
      return calls.length===1?{items:[first],nextCursor:'cursor-fresh'}:{items:later(),nextCursor:null};
    };
    const ref=origin(),view=createStaffImportCenterView({...f.options,document:doc,returnToRecord:ref,onOpenClaim:()=>{}});
    t.after(()=>view.dispose());view.mount(doc.body);
    await waitShared(()=>doc.activeElement?.dataset.importReadFocus);
    assert.equal(doc.activeElement.dataset.importReadFocus,result==='present'?linkedImportFocus(ref):'result');
    assert.deepEqual(calls,result==='denied'?[null]:[null,'cursor-fresh']);
    assert.equal(view.controller.state.mode,'records');
    if(result==='denied')assert.equal(view.controller.state.items.length,0);
  }
});

test('the original current row alone creates the transient return reference for later-page navigation',async()=>{
  const f=fixture(),c=createStaffImportCenterController(f.options);
  const first=record({sourceRecordId:'CW-SYNTHETIC-0'});
  f.hooks.read=async path=>new URL(path,'http://localhost').searchParams.has('cursor')
    ? {items:[record()],nextCursor:null}:{items:[first],nextCursor:'next'};
  await c.switchMode('records');c.edit(filters);await c.apply();await c.more();
  const row=c.state.items[1];let handoff;
  assert.equal(await c.openClaim({...row},()=>assert.fail('Cloned row')),false);
  assert.equal(await c.openClaim(row,async(id,proof,ref)=>{
    assert.equal(id,claimId);assert.equal(proof(),true);assert.equal(c.state.items.length,0);
    handoff=ref;
  }),true);
  assert.deepEqual(handoff,origin());assert.ok(!JSON.stringify(handoff).includes('PRIVATE'));
  c.dispose();
});
