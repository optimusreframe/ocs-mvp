import assert from 'node:assert/strict';
import test from 'node:test';
import {mountStaffEntryPortfolio} from './staff-entry-portfolio.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,sharedText,flushShared} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,batchId,reviewerId,deferred} from './staff-import-center-test-fixture.js';

test('portfolio status and search reset paging, retire superseded work and report loading and empty results',async t=>{
  const doc=sourceDocument('en'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const n=create(tag);n.ownerDocument=doc;n.removeAttribute=k=>delete n.attrs[k];return n;};
  const root=doc.createElement('div');doc.body.append(root);
  const session={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}}};
  const policy={claimScope:'agency_wide',clientScope:'agency_wide',taskScope:'agency_wide',documentAccess:'all',
    noteAccess:'all',mortgageVisibility:'visible',clientContactVisibility:'visible'};
  const calls=[],page={items:[],nextCursor:null},held=deferred();
  const row={id:claimId,clientId:reviewerId,clientName:'Synthetic',claimNumber:'SYN-002',propertyId:batchId,policyId:null,
    policyholderIds:[],stage:'closed',status:'closed',region:'FL',lossType:'water',lossDate:'2026-11-01',
    assigneeMembershipId:null,version:1,createdAt:'2026-11-01T12:00:00.000Z',customFields:{}};
  const reply=body=>({ok:true,status:200,json:async()=>body});
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(options.headers['x-ocs-expected-membership-id'],membershipId);assert.equal(options.headers['x-ocs-agency-id'],agencyId);
    const url=new URL(path,'http://localhost');if(url.pathname==='/v1/agency/my-capabilities')return reply({role:'adjuster',
      capabilities:['claims.read'],accessPolicyVersion:1,accessPolicy:policy});
    if(url.pathname==='/v1/claim-views')return reply({items:[]});
    assert.equal(url.pathname,'/v1/claims');const q=url.searchParams;calls.push(Object.fromEntries(q));
    if(q.get('status')==='closed'){
      if(q.get('cursor')==='after')return reply(await held.promise);
      return reply({items:[row],nextCursor:'after',customFieldColumns:[]});
    }
    return reply({...page,customFieldColumns:[]});
  });
  const host=mountStaffEntryPortfolio({workspace:root,session,current:()=>true,t:(_es,en)=>en,onSessionExpired:()=>assert.fail()});
  t.after(()=>host.dispose());
  const all=()=>root.querySelectorAll('*'),filter=()=>all().find(n=>Object.hasOwn(n.dataset,'staffPortfolioStatus')),
    nav=()=>all().find(n=>n.textContent==='Next page'),result=()=>all().find(n=>n.attrs.role==='region'),
    settled=()=>waitShared(()=>!result()?.attrs['aria-busy']);
  await waitShared(()=>calls.length===1);await settled();
  const input=all().find(n=>n.name==='q');input.value='Synthetic';filter().value='closed';filter().focus();filter().events.change();
  assert.equal(result().attrs['aria-busy'],'true');await waitShared(nav);
  assert.equal(doc.activeElement,filter());assert.equal(calls.at(-1).q,'Synthetic');assert.equal(calls.at(-1).cursor,undefined);
  nav().events.click();await waitShared(()=>calls.at(-1).cursor==='after');
  filter().value='open';filter().events.change();await waitShared(()=>calls.at(-1).status==='open');await settled();
  assert.equal(calls.at(-1).cursor,undefined);assert.equal(calls.at(-1).q,'Synthetic');
  assert.match(sharedText(root),/No claims match these filters/);assert.equal(nav(),undefined);
  held.resolve({items:[row],nextCursor:null,customFieldColumns:[]});await flushShared();assert.doesNotMatch(sharedText(root),/SYN-002/);
  filter().value='';all().find(n=>n.tagName==='form').events.submit({preventDefault(){}});await settled();
  assert.equal(calls.at(-1).status,undefined);assert.equal(calls.at(-1).cursor,undefined);assert.equal(doc.activeElement,result());
});

test('a held initial portfolio page preserves a typed query so a later status change applies both filters',async t=>{
  const doc=sourceDocument('en'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const n=create(tag);n.ownerDocument=doc;n.removeAttribute=k=>delete n.attrs[k];return n;};
  const root=doc.createElement('div');doc.body.append(root);
  const session={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}}};
  const policy={claimScope:'agency_wide',clientScope:'agency_wide',taskScope:'agency_wide',documentAccess:'all',
    noteAccess:'all',mortgageVisibility:'visible',clientContactVisibility:'visible'};
  const initial=deferred(),calls=[];let held=false;
  const row={id:claimId,clientId:reviewerId,clientName:'Synthetic',claimNumber:'SYN-002',propertyId:batchId,policyId:null,
    policyholderIds:[],stage:'intake',status:'open',region:'FL',lossType:'water',lossDate:'2026-11-01',
    assigneeMembershipId:null,version:1,createdAt:'2026-11-01T12:00:00.000Z',customFields:{}};
  const reply=body=>({ok:true,status:200,json:async()=>body});
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(options.headers['x-ocs-expected-membership-id'],membershipId);
    assert.equal(options.headers['x-ocs-agency-id'],agencyId);
    const url=new URL(path,'http://localhost');
    if(url.pathname==='/v1/agency/my-capabilities')return reply({role:'adjuster',capabilities:['claims.read'],accessPolicyVersion:1,accessPolicy:policy});
    if(url.pathname==='/v1/claim-views')return reply({items:[]});
    assert.equal(url.pathname,'/v1/claims');calls.push(url);
    if(calls.length===1){held=true;return reply(await initial.promise);}
    assert.equal(url.searchParams.get('q'),'Typed while loading');
    assert.equal(url.searchParams.get('status'),'open');
    return reply({items:[row],nextCursor:null,customFieldColumns:[]});
  });
  const host=mountStaffEntryPortfolio({workspace:root,session,current:()=>true,t:(_es,en)=>en,onSessionExpired:()=>assert.fail()});
  t.after(()=>host.dispose());
  const all=()=>root.querySelectorAll('*'),input=()=>all().find(n=>n.name==='q'),
    filter=()=>all().find(n=>Object.hasOwn(n.dataset,'staffPortfolioStatus')),
    result=()=>all().find(n=>n.attrs.role==='region');
  await waitShared(()=>held);
  input().value='Typed while loading';input().events.input();
  initial.resolve({items:[],nextCursor:null,customFieldColumns:[]});
  await waitShared(()=>!result().attrs['aria-busy']);
  assert.equal(input().value,'Typed while loading');
  filter().value='open';filter().events.change();
  await waitShared(()=>calls.length===2);
  assert.equal(calls[1].searchParams.get('q'),'Typed while loading');
  assert.equal(calls[1].searchParams.get('status'),'open');
  await waitShared(()=>all().some(n=>n.dataset.staffClaimOpen===claimId));
  assert.equal(input().value,'Typed while loading');assert.equal(filter().value,'open');
});
