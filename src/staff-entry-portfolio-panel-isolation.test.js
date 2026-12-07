import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryPortfolio} from './staff-entry-portfolio.js';
import {sourceDocument} from './staff-document-source-test-fixture.js';
import {waitShared,flushShared,sharedText} from './staff-shared-view-dom-fixture.js';
import {agencyId,membershipId,claimId,batchId,reviewerId,deferred} from './staff-import-center-test-fixture.js';

const matrix=[
  ['Claim tasks','/v1/tasks','tasks.read'],
  ['Claim documents','/documents','documents.read'],
  ['Claim workflow','/workflow','claims.write'],
  ['Edit claim','/summary','claims.write'],
  ['Reassign claim','/assignees','claims.assign'],
];
for(const [panel,route,permission] of matrix)test(panel+' drops the old claim read and focus, and revalidates the new claim independently',async t=>{
  const doc=sourceDocument('en'),create=doc.createElement.bind(doc);
  doc.createElement=tag=>{const n=create(tag);n.ownerDocument=doc;n.removeAttribute=k=>delete n.attrs[k];return n;};
  const root=doc.createElement('div');doc.body.append(root);
  const session={snapshot:{mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role:'adjuster'}}};
  const policy={claimScope:'agency_wide',clientScope:'agency_wide',taskScope:'agency_wide',documentAccess:'all',
    noteAccess:'all',mortgageVisibility:'visible',clientContactVisibility:'visible'};
  let caps=['claims.read','claims.assign','claims.write','tasks.read','documents.read'],block=false,held=false;
  const ids=[claimId,batchId],defer=deferred(),calls=[],writes=[];
  const rows=ids.map((id,i)=>({id,clientId:reviewerId,claimNumber:'SYN-'+i,clientName:'Synthetic '+(i?'B':'A'),propertyId:batchId,policyId:null,
    policyholderIds:[],stage:'intake',status:'open',region:'FL',lossType:'water',lossDate:'2026-11-01',version:1,
    assigneeMembershipId:null,createdAt:'2026-11-01T12:00:00.000Z',customFields:{},propertyLinked:true}));
  const reply=body=>({ok:true,status:200,json:async()=>body});
  const map=new Map();t.mock.method(globalThis,'fetch',async(path,opts)=>{
    if((opts.method??'GET')!=='GET')writes.push(path);
    const u=new URL(path,'http://localhost'),p=u.pathname;calls.push(p);
    if(block&&!held&&p.endsWith(route)){held=true;await defer.promise;}
    if(p==='/v1/agency/my-capabilities')return reply({role:'adjuster',capabilities:caps,accessPolicyVersion:1,accessPolicy:policy});
    if(p==='/v1/claim-views')return reply({items:[]});
    if(p==='/v1/claims')return reply({items:rows.map(({propertyLinked,...row})=>row),nextCursor:null,customFieldColumns:[]});
    const r=rows.find(r=>p.includes(r.id))??rows[0];
    if(p.endsWith('/summary')||p==='/v1/claims/'+r.id)return reply(r);
    if(p.endsWith('/assignees'))return reply({claimId:r.id,assigneeMembershipId:null,items:[{membershipId,role:'adjuster',displayLabel:'Only '+r.clientName}],nextCursor:null});
    if(p.endsWith('/workflow'))return reply({id:r.id,version:r.version,workflowId:agencyId,workflowVersion:1,stage:r.stage,status:r.status,
      transitions:[{key:'move',from:r.stage,to:'review',ready:true,requiredDocumentTypes:[],missingDocumentTypes:[]}]});
    return reply({items:[],nextCursor:null});
  });
  const storage={setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k)??null,removeItem:k=>map.delete(k)};
  const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'sessionStorage',original);else delete globalThis.sessionStorage;});
  const host=mountStaffEntryPortfolio({workspace:root,session,current:()=>true,t:(_es,en)=>en,onSessionExpired:()=>assert.fail()});
  t.after(()=>host.dispose());
  const nodes=()=>root.querySelectorAll('*'),byText=text=>nodes().find(n=>n.tagName==='button'&&n.textContent===text),
    data=(key,value)=>nodes().find(n=>Object.hasOwn(n.dataset,key)&&(value===undefined||n.dataset[key]===value));
  async function click(fn){await waitShared(fn);fn().events.click();}
  await click(()=>data('staffClaimOpen',claimId));await waitShared(()=>byText(panel));block=true;byText(panel).events.click();await waitShared(()=>held);
  await click(()=>data('staffClaimBackPortfolio'));await click(()=>data('staffClaimOpen',batchId));await waitShared(()=>data('staffClaimSummary',batchId));
  const focus=doc.activeElement;defer.resolve();await flushShared();assert.equal(doc.activeElement,focus);assert.ok(focus.isConnected);
  assert.doesNotMatch(sharedText(root),/Synthetic A/);assert.ok(!data('staffClaimSummary',claimId));assert.ok(data('staffClaimSummary',batchId));
  const before=calls.filter(p=>p.endsWith(route)).length;await click(()=>byText(panel));await waitShared(()=>calls.filter(p=>p.endsWith(route)).length>before);
  caps=caps.filter(cap=>cap!==permission);await click(()=>data('staffClaimRefresh'));await waitShared(()=>data('staffClaimSummary',batchId));await flushShared();
  assert.ok(!byText(panel==='Claim workflow'?'Edit claim':panel));assert.ok(!data('staffClaimAssignChoice'));assert.ok(byText('Claim workflow'));
  if(panel==='Claim workflow'){await click(()=>byText(panel));await waitShared(()=>data('staffWorkflowTransition'));assert.equal(data('staffWorkflowTransition').disabled,true);}
  assert.ok(data('staffClaimSummary',batchId));assert.deepEqual(writes,[]);
});
