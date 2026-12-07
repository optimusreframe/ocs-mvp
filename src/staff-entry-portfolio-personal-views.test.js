import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryPortfolio} from './staff-entry-portfolio.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,flushShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,batchId,reviewerId} from './staff-import-center-test-fixture.js';

const viewId='33333333-3333-4333-8333-333333333333';
const policy={claimScope:'agency_wide',clientScope:'agency_wide',taskScope:'agency_wide',documentAccess:'all',
  noteAccess:'all',mortgageVisibility:'visible',clientContactVisibility:'visible'};
const column={fieldKey:'internal',label:'Synthetic internal label',fieldType:'text',options:[],required:false,version:1};
const viewRow=(name,configuration,version=1)=>({id:viewId,name,configuration,version,
  createdAt:'2026-12-06T12:00:00.000Z',updatedAt:'2026-12-06T12:00:00.000Z'});
const row=(id,claimNumber,customFields={})=>({id,clientId:reviewerId,clientName:'Synthetic client',claimNumber,propertyId:claimId,
  policyId:null,policyholderIds:[],lossType:'water',lossDate:'2026-11-01',region:'FL',stage:'intake',status:'closed',
  assigneeMembershipId:null,version:1,createdAt:'2026-11-01T12:00:00.000Z',customFields});
const detail=(id,claimNumber)=>({id,clientId:reviewerId,clientName:'Synthetic client',propertyLinked:true,lossType:'water',
  lossDate:'2026-11-01',region:'FL',stage:'intake',status:'closed',version:1});
const reply=(body,status=200)=>({status,ok:status>=200&&status<300,json:async()=>body});

test('dedicated portfolio saves and applies a v2 personal view with server sort, custom columns, page cursor and exact-row return',async t=>{
  const doc=sourceDocument('en'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const node=create(tag);node.ownerDocument=doc;node.removeAttribute=key=>delete node.attrs[key];return node;};
  const workspace=doc.createElement('section');doc.body.append(workspace);
  const session={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}}};
  const storageMap=new Map(),storage={getItem:key=>storageMap.get(key)??null,setItem:(key,value)=>storageMap.set(key,value),removeItem:key=>storageMap.delete(key)};
  const originalStorage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});
  t.after(()=>originalStorage?Object.defineProperty(globalThis,'sessionStorage',originalStorage):delete globalThis.sessionStorage);
  let saved=null;const calls=[];
  const currentRows=[row(claimId,'SYN-001',{internal:'Synthetic authorized field value'})];
  const secondRows=[row(batchId,'SYN-002',{internal:'Synthetic page two value'})];
  t.mock.method(globalThis,'fetch',async(path,options={})=>{
    const url=new URL(path,'http://localhost'),method=options.method??'GET';
    calls.push({path:url.pathname,method,url,options});
    assert.equal(options.headers['x-ocs-agency-id'],agencyId);
    assert.equal(options.headers['x-ocs-expected-membership-id'],membershipId);
    if(url.pathname==='/v1/agency/my-capabilities')return reply({role:'adjuster',capabilities:['claims.read'],accessPolicyVersion:1,accessPolicy:policy});
    if(url.pathname==='/v1/claims'){
      const customFields=url.searchParams.get('customFields')==='internal'?{internal:'Synthetic authorized field value'}:{};
      const items=url.searchParams.has('cursor')?secondRows.map(item=>({...item,customFields})):currentRows.map(item=>({...item,customFields}));
      const nextCursor=url.searchParams.has('cursor')?null:'cursor-page-two';
      return reply({items,nextCursor,customFieldColumns:[column]});
    }
    if(url.pathname==='/v1/claim-views'&&method==='GET')return reply({items:saved?[saved]:[]});
    if(url.pathname==='/v1/claim-views/creation-intent')return reply({state:'unknown',viewId:null});
    if(url.pathname==='/v1/claim-views'&&method==='POST'){
      const body=JSON.parse(options.body);saved=viewRow(body.name,body.configuration);
      return reply(saved,201);
    }
    if(url.pathname===`/v1/claim-views/${viewId}`&&method==='GET')return reply(saved);
    if(url.pathname===`/v1/claims/${batchId}/summary`)return reply(detail(batchId,'SYN-002'));
    assert.fail(`Unexpected local request ${method} ${url.pathname}`);
  });
  const host=mountStaffEntryPortfolio({workspace,session,current:()=>true,t:(_es,en)=>en,onSessionExpired:()=>assert.fail('session expired')});
  t.after(()=>host.dispose());
  const all=()=>workspace.querySelectorAll('*');
  const byFocus=key=>all().find(node=>node.dataset.personalViewFocus===key);
  const byData=(key,value)=>all().find(node=>Object.hasOwn(node.dataset,key)&&(value===undefined||node.dataset[key]===value));
  const claimCalls=()=>calls.filter(call=>call.path==='/v1/claims');
  await waitShared(()=>byData('staffClaimOpen',claimId)&&byFocus('choose')&&!byFocus('refresh')?.disabled);
  assert.equal(workspace.querySelectorAll('[data-shared-view-open]').length,1,
    'the shared view launcher remains a separate, explicit control beside personal views');
  assert.equal(workspace.querySelectorAll('[data-shared-views]').length,0,
    'shared reads start only after opening the shared view panel');

  const sort=byData('staffPortfolioSort');sort.value='loss_date_asc';sort.events.change();
  await waitShared(()=>claimCalls().at(-1)?.url.searchParams.get('sort')==='loss_date_asc'&&claimCalls().length>=4);
  const search=all().find(node=>node.name==='q');search.value='Synthetic';
  const form=all().find(node=>node.tagName==='form'&&node.className==='ocs-staff-portfolio-controls');
  form.events.submit({preventDefault(){}});
  await waitShared(()=>claimCalls().at(-1)?.url.searchParams.get('q')==='Synthetic'&&claimCalls().length>=6);
  const status=byData('staffPortfolioStatus');status.value='closed';status.events.change();
  await waitShared(()=>claimCalls().at(-1)?.url.searchParams.get('status')==='closed'&&claimCalls().length>=8);
  for(const call of claimCalls().slice(-2)){
    assert.equal(call.url.searchParams.get('sort'),'loss_date_asc');
    assert.equal(call.url.searchParams.get('cursor'),null);
  }

  byFocus('new').events.click();
  await waitShared(()=>byFocus('name')&&!byFocus('create')?.disabled);
  const name=byFocus('name');name.value='Synthetic saved view';name.events.input();
  const custom=byFocus('column-custom:internal');assert.ok(custom);
  custom.checked=true;custom.events.change();
  byFocus('create').events.click();
  await waitShared(()=>saved&&byFocus('apply')&&!byFocus('apply').disabled);
  assert.equal(saved.name,'Synthetic saved view');
  assert.deepEqual(saved.configuration,{schemaVersion:2,q:'Synthetic',status:'closed',sort:'loss_date_asc',clientId:null,
    columns:[...saved.configuration.columns]});
  assert.ok(saved.configuration.columns.includes('lossDate'));
  assert.ok(saved.configuration.columns.includes('custom:internal'));
  assert.equal(calls.filter(call=>call.path==='/v1/claim-views'&&call.method==='POST').length,1);

  search.value='Unsaved query draft';search.events.input();
  byFocus('apply').events.click();
  await waitShared(()=>byData('staffClaimOpen',claimId)&&claimCalls().at(-1)?.url.searchParams.get('customFields')==='internal'
    &&claimCalls().at(-1)?.url.searchParams.get('cursor')===null&&byFocus('apply')&&!byFocus('apply').disabled);
  assert.match(sharedText(workspace),/Synthetic authorized field value/);
  assert.equal(search.value,'Synthetic','explicitly applying a saved view restores its persisted query over the unsaved draft');
  const next=all().find(node=>node.textContent==='Next page');assert.ok(next);
  next.events.click();
  await waitShared(()=>claimCalls().at(-1)?.url.searchParams.get('cursor')==='cursor-page-two'
    &&byData('staffClaimOpen',batchId));
  assert.ok(claimCalls().slice(-2).every(call=>call.url.searchParams.get('sort')==='loss_date_asc'));
  byData('staffClaimOpen',batchId).events.click();
  await waitShared(()=>byData('staffClaimSummary',batchId));
  const back=byData('staffClaimBackPortfolio');back.events.click();
  await waitShared(()=>byData('staffClaimOpen',batchId)&&doc.activeElement?.dataset?.staffClaimOpen===batchId);
  const finalPage=claimCalls().at(-1).url;
  assert.equal(finalPage.searchParams.get('cursor'),'cursor-page-two');
  assert.equal(finalPage.searchParams.get('q'),'Synthetic');
  assert.equal(finalPage.searchParams.get('status'),'closed');
  assert.equal(finalPage.searchParams.get('sort'),'loss_date_asc');
  assert.equal(status.value,'closed');assert.equal(sort.value,'loss_date_asc');assert.equal(search.value,'Synthetic');
  assert.equal(workspace.querySelectorAll('[data-shared-view-open]').length,1);
  await flushShared();
});

test('a retained cursor 200 is revalidated, revoked catalog falls back to permitted columns and restarts page one',async t=>{
  const doc=sourceDocument('en'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const node=create(tag);node.ownerDocument=doc;node.removeAttribute=key=>delete node.attrs[key];return node;};
  const workspace=doc.createElement('section');doc.body.append(workspace);
  const session={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}}};
  const config={schemaVersion:2,q:'Synthetic',status:'closed',sort:'updated_desc',clientId:null,columns:['claimNumber','custom:internal']};
  const saved=viewRow('Synthetic old catalog view',config);let revoked=false,holdNext=false,held=false;
  let release;const pending=new Promise(resolve=>release=resolve);const calls=[];
  const reply=(body,status=200)=>({status,ok:status>=200&&status<300,json:async()=>body});
  const responsePage=(cursor,stale=false,requested=false)=>({
    items:[row(cursor?batchId:claimId,cursor?'SYN-002':'SYN-001',stale?{internal:'STALE PRIVATE VALUE'}:revoked||!requested?{}:{internal:'Authorized field value'})],
    nextCursor:cursor?null:'cursor-page-two',customFieldColumns:stale?[column]:revoked?[]:[column],
  });
  t.mock.method(globalThis,'fetch',async(path,options={})=>{
    const url=new URL(path,'http://localhost'),method=options.method??'GET';calls.push({url,method});
    assert.equal(options.headers['x-ocs-agency-id'],agencyId);
    assert.equal(options.headers['x-ocs-expected-membership-id'],membershipId);
    if(url.pathname==='/v1/agency/my-capabilities')return reply({role:'adjuster',capabilities:['claims.read'],accessPolicyVersion:1,accessPolicy:policy});
    if(url.pathname==='/v1/claim-views'&&method==='GET')return reply({items:[saved]});
    if(url.pathname===`/v1/claim-views/${viewId}`)return reply(saved);
    if(url.pathname==='/v1/claims'){
      const cursor=url.searchParams.get('cursor');
      const requested=url.searchParams.get('customFields')==='internal';
      if(holdNext&&cursor&&!held){held=true;return reply(await pending.then(()=>responsePage(cursor,true,requested)));}
      if(revoked&&cursor)return reply({error:'Catalog-bound cursor is stale.'},400);
      return reply(responsePage(cursor,false,requested));
    }
    assert.fail(`Unexpected local request ${method} ${url.pathname}`);
  });
  const host=mountStaffEntryPortfolio({workspace,session,current:()=>true,t:(_es,en)=>en,onSessionExpired:()=>assert.fail('session expired')});
  t.after(()=>host.dispose());
  const all=()=>workspace.querySelectorAll('*'),byFocus=key=>all().find(node=>node.dataset.personalViewFocus===key),
    byData=(key,value)=>all().find(node=>Object.hasOwn(node.dataset,key)&&(value===undefined||node.dataset[key]===value));
  const claimCalls=()=>calls.filter(call=>call.url.pathname==='/v1/claims');
  await waitShared(()=>byFocus('choose')&&byFocus('choose').children.some(option=>option.value===viewId));
  byFocus('choose').value=viewId;byFocus('choose').events.change();
  await waitShared(()=>byFocus('apply')&&!byFocus('apply').disabled);
  byFocus('apply').events.click();
  await waitShared(()=>all().find(node=>node.textContent==='Next page')&&claimCalls().at(-1)?.url.searchParams.get('customFields')==='internal');
  assert.match(sharedText(workspace),/Authorized field value/);
  holdNext=true;all().find(node=>node.textContent==='Next page').events.click();
  await waitShared(()=>held);
  const heldCall=claimCalls().at(-1);assert.equal(heldCall.url.searchParams.get('cursor'),'cursor-page-two');
  revoked=true;release();
  await waitShared(()=>claimCalls().some(call=>call.url.searchParams.get('cursor')===null&&revoked)
    &&byData('staffClaimOpen',claimId)&&!sharedText(workspace).includes('STALE PRIVATE VALUE'));
  await flushShared();
  const finalPage=claimCalls().at(-1).url;
  assert.equal(finalPage.searchParams.get('cursor'),null);
  assert.equal(finalPage.searchParams.get('q'),'Synthetic');
  assert.equal(finalPage.searchParams.get('status'),'closed');
  assert.equal(finalPage.searchParams.get('sort'),'updated_desc');
  assert.doesNotMatch(sharedText(workspace),/Synthetic internal label|Authorized field value|STALE PRIVATE VALUE/);
  assert.ok(!all().some(node=>node.dataset.staffClaimRow===batchId));
  assert.ok(byFocus('create'));
});
