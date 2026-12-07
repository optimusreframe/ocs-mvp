import assert from 'node:assert/strict';
import test from 'node:test';
import {mountStaffEntryPortfolio} from './staff-entry-portfolio.js';
import {createClientAssetJournal,hasPendingStaffClaim} from './staff-client-asset-journal.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared} from './staff-shared-view-dom-fixture.js';
import {claimFixture} from './staff-client-claim-test-fixture.js';

test('read-only Staff finds only its own pending claim through portfolio and opens its saved detail using GET exclusively',async t=>{
  const f=claimFixture(),snapshot=f.options.getContext(),agency=snapshot.selectedAgency;
  const session={snapshot},records=new Map(),doc=sourceDocument('en'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const n=create(tag);n.ownerDocument=doc;n.removeAttribute=k=>delete n.attrs[k];return n;};
  const workspace=doc.createElement('div');doc.body.append(workspace);
  const store={get length(){return records.size;},key:i=>[...records.keys()][i],getItem:k=>records.get(k)??null,
    setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)};
  const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{value:store,configurable:true});
  t.after(()=>original?Object.defineProperty(globalThis,'sessionStorage',original):delete globalThis.sessionStorage);
  const id=f.row.clientId,key='a1111111-1111-4111-8111-111111111111',current=()=>true;
  const retain=opts=>createClientAssetJournal({...agency,clientId:id,current,...opts}).retain({entity:'claim',kind:'create',
    targetId:null,expectedVersion:null,key,digest:'9'.repeat(64)});
  retain({membershipId:key});
  assert.equal(hasPendingStaffClaim(agency,current),false);
  const requests=[],client={id,displayName:'Synthetic customer',email:null,phone:null,status:'active',version:1};
  const response=body=>({ok:true,status:200,json:async()=>body});
  const policy={claimScope:'agency_wide',clientScope:'agency_wide',taskScope:'agency_wide',documentAccess:'all',
    noteAccess:'all',mortgageVisibility:'visible',clientContactVisibility:'visible'};
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    const url=new URL(path,'https://example.invalid');
    requests.push([options.method??'GET',url.pathname]);assert.equal(options.method??'GET','GET');
    assert.equal(options.headers['x-ocs-expected-membership-id'],agency.membershipId);
    if(url.pathname==='/v1/agency/my-capabilities')return response({role:agency.role,accessPolicy:policy,accessPolicyVersion:5,capabilities:['claims.read','clients.read']});
    if(url.pathname==='/v1/claims')return response({items:[],nextCursor:null,customFieldColumns:[]});
    if(url.pathname==='/v1/claim-views')return response({items:[]});
    if(url.pathname==='/v1/clients')return response({items:[client],nextCursor:null});
    if(url.pathname==='/v1/clients/'+id)return response(client);
    if(url.pathname==='/v1/clients/'+id+'/claim-creation-intent'){
      assert.equal(options.headers['idempotency-key'],key);return response({clientId:id,state:'created',claimId:f.row.id});
    }
    if(url.pathname==='/v1/claims/'+f.row.id)return response(f.row);
    if(url.pathname==='/v1/claims/'+f.row.id+'/summary')return response({...f.row,clientName:client.displayName,propertyLinked:true});
    assert.fail(url.pathname);
  });
  const mount=()=>mountStaffEntryPortfolio({workspace,session,current,t:(_es,en)=>en,onSessionExpired:()=>assert.fail()});
  let host=mount();t.after(()=>host.dispose());
  const all=()=>workspace.querySelectorAll('*'),by=key=>all().find(n=>Object.hasOwn(n.dataset,key));
  await waitShared(()=>all().find(n=>n.className==='ocs-staff-portfolio-results'));
  assert.equal(by('staffManualClaimRecoveryOpen'),undefined);host.dispose();retain({});host=mount();
  await waitShared(()=>by('staffManualClaimRecoveryOpen'));assert.equal(by('staffManualClaimOpen'),undefined);
  by('staffManualClaimRecoveryOpen').events.click();await waitShared(()=>by('staffClaimResume'));
  assert.equal(by('staffClaimClient'),undefined);by('staffClaimResume').events.click();
  const result=()=>all().find(n=>n.dataset.clientRelationFocus==='asset:result');
  await waitShared(result);assert.equal(by('clientAssetForm'),undefined);
  assert.equal(all().some(n=>['asset:fence','asset:retry','asset:confirm'].includes(n.dataset.clientRelationFocus)),false);
  result().events.click();await waitShared(()=>by('staffManualClaimDetail'));by('staffManualClaimDetail').events.click();
  await waitShared(()=>by('staffClaimSummary'));assert.equal(by('staffClaimSummary').dataset.staffClaimSummary,f.row.id);
  assert.equal(hasPendingStaffClaim(agency,current),false);assert.equal(records.size,1);
  assert.ok(requests.every(([method])=>method==='GET'));
});
