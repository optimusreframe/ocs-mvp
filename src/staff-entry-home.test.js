import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStaffEntryHome} from './staff-entry-home.js';
import {homeSummary,homeTask,homeTaskId,homeMember,homeDeferred,homeAgency} from './staff-home-test-fixture.js';
import {sharedDocument,sharedText,waitShared,flushShared} from './staff-shared-view-dom-fixture.js';

const claimId='61111111-1111-4111-8111-111111111111',clientId='61111111-1111-4111-8111-111111111112';
const event=(kind,number,ref=true)=>({id:'71111111-1111-4111-8111-'+String(number).padStart(12,'0'),claimId,claimNumber:'SYNTHETIC',
  objectType:kind,eventType:kind+'.created',result:'success',occurredAt:'2026-11-14T10:00:00Z',sourceReference:ref?{kind,id:homeTaskId}:null});
async function setup(t,{lang='en',load=true}={}){
  const doc=sharedDocument(lang),root=doc.createElement('div');root.ownerDocument=doc;doc.body.append(root);
  const ctx={mode:'workspace-unavailable',selectedAgency:{role:'adjuster',membershipId:homeMember,agencyId:homeAgency}};
  const state={caps:['claims.read','activity.read','tasks.read'],version:1,calls:[],dest:[],auth:0,active:true};
  const task=homeTask({claimId}),direct=homeTask({id:clientId,title:'Direct task'}),events=[event('claim',1,false),event('task',2),event('task',3,false),
    ...['document','claim_note','calendar_event','portal_request'].map((kind,i)=>event(kind,4+i))];
  const sdk={readSummary:async()=>{state.calls.push('summary');await state.summaryGate?.promise;
    return {...homeSummary(),claims:{activeCount:1,items:[{id:claimId,clientName:'Synthetic claim'}]},
      activity:{visible:true,items:events},tasks:{visible:true,openCount:1,dueTodayCount:0,overdueCount:1,items:[task]}};},
    listPriorities:async()=>{state.calls.push('priority');await state.priorityGate?.promise;return {items:[task,direct],assignees:[],nextCursor:null};}};
  const client={readCapabilitiesSnapshot:async()=>({role:'adjuster',capabilities:[...state.caps],accessPolicyVersion:state.version,accessPolicy:{}}),
    home:async()=>sdk,readTask:async id=>{state.calls.push('task-'+id);await state.taskGate?.promise;return {...task,claimId:state.override??claimId};},
    read:async id=>{state.calls.push('claim-'+id);return {id,clientId};}};
  const view=mountStaffEntryHome({workspace:root,client,current:()=>state.active,getContext:()=>ctx,onSessionExpired:()=>state.auth++,
    onDestination:(ref,proof)=>{assert.ok(proof());state.dest.push(ref);}});
  t.after(()=>view.dispose());const by=key=>root.querySelectorAll('[data-home-focus]').find(n=>n.dataset.homeFocus===key);
  const wait=()=>waitShared(()=>root.querySelectorAll('[data-staff-home]')[0]?.attrs['aria-busy']==='false');
  if(load)await wait();return {root,state,doc,view,by,wait,events,sdk,client,ctx};
}
test('native home offers only exact, supported activity destinations and binds a task to its claim',async t=>{
  const h=await setup(t,{lang:'es'});assert.match(sharedText(h.root),/Inicio de agencia/);
  assert.ok(h.by('activity-'+h.events[0].id));assert.ok(h.by('activity-'+h.events[1].id));
  for(const row of h.events.slice(2)){assert.equal(h.by('activity-'+row.id),undefined);assert.ok(sharedText(h.root).includes(row.eventType));}
  assert.ok(h.by('priority-'+clientId));assert.ok(sharedText(h.root).includes('Direct task'));
  h.by('activity-'+h.events[1].id).events.click();await waitShared(()=>h.state.dest.length===1);
  assert.deepEqual([h.state.dest[0].claimId,h.state.dest[0].clientId,h.state.dest[0].taskId],[claimId,clientId,homeTaskId]);
  assert.deepEqual(h.state.calls.slice(-2),['task-'+homeTaskId,'claim-'+claimId]);
  h.state.override=clientId;h.by('priority-'+homeTaskId).events.click();await waitShared(()=>!h.by('priority-'+homeTaskId));
  assert.equal(h.state.dest.length,1);assert.doesNotMatch(sharedText(h.root),/Direct task/);
});
test('withdrawn scope while priority response is held retires both priority rows and summary, then a refreshed read uses current permissions',async t=>{
  const h=await setup(t);h.state.priorityGate=homeDeferred();h.by('refreshPriorities').events.click();
  await waitShared(()=>h.state.calls.filter(k=>k==='priority').length===2);h.state.version++;h.state.caps=[];
  h.state.priorityGate.resolve();await h.wait();assert.doesNotMatch(sharedText(h.root),/Direct task|Synthetic claim/);
  h.by('refresh').events.click();await h.wait();assert.equal(h.state.calls.filter(k=>k==='summary').length,1);
  assert.equal(h.state.calls.filter(k=>k==='priority').length,2);assert.equal(h.by('apply'),undefined);
});
test('leaving the home view discards a late target read',async t=>{
  const h=await setup(t);h.state.taskGate=homeDeferred();h.by('priority-'+homeTaskId).events.click();
  await waitShared(()=>h.state.calls.includes('task-'+homeTaskId));h.view.dispose();h.state.taskGate.resolve();await flushShared();
  assert.equal(h.state.dest.length,0);assert.ok(!h.state.calls.includes('claim-'+claimId));assert.equal(h.root.children.length,0);
});
test('a priority navigation in flight cannot open or clear the replacement filter page',async t=>{
  for(const reject of [false,true]){
    const h=await setup(t);h.state.taskGate=homeDeferred();h.by('priority-'+homeTaskId).events.click();
    await waitShared(()=>h.state.calls.includes('task-'+homeTaskId));h.sdk.listPriorities=async()=>({items:[homeTask({title:'Fresh filtering result'})],assignees:[],nextCursor:null});
    h.by('priority').value='high';h.root.querySelectorAll('form')[0].events.submit({preventDefault(){}});
    await waitShared(()=>sharedText(h.root).includes('Fresh filtering result'));
    if(reject)h.state.taskGate.reject(Object.assign(Error('Changed'),{status:404}));else h.state.taskGate.resolve();
    await flushShared();assert.match(sharedText(h.root),/Fresh filtering result/);assert.equal(h.state.dest.length,0);
    assert.ok(!h.state.calls.includes('claim-'+claimId));
  }
});
test('parent-specific priority navigation with tasks.read alone gates client references and never consults a claim',async t=>{
  const h=await setup(t);const agencyTask=homeTask({id:homeTaskId}),customerTask=homeTask({id:homeMember,clientId});
  h.sdk.listPriorities=async()=>({items:[agencyTask,customerTask],assignees:[],nextCursor:null});
  h.client.readTask=async id=>id===homeTaskId?agencyTask:customerTask;
  h.client.readClient=async id=>{assert.equal(id,clientId);h.state.calls.push('client');return {id};};
  h.state.caps=['tasks.read'];h.by('refresh').events.click();await h.wait();
  assert.ok(h.by('priority-'+homeTaskId));assert.ok(!h.by('priority-'+homeMember));h.by('priority-'+homeTaskId).events.click();
  await waitShared(()=>h.state.dest.length===1);assert.equal(h.state.dest[0].clientId,null);assert.equal(h.state.dest[0].claimId,null);
  h.state.caps.push('clients.read');h.by('refresh').events.click();await h.wait();h.by('priority-'+homeMember).events.click();
  await waitShared(()=>h.state.dest.length===2);assert.equal(h.state.dest[1].clientId,clientId);assert.equal(h.state.dest[1].claimId,null);
  assert.deepEqual(h.state.calls.filter(x=>x.startsWith('claim-')),[]);assert.equal(h.state.calls.filter(x=>x==='client').length,1);
});
test('return from a priority restores its visible UUID and filters only for the original membership and access scope',async t=>{
  const h=await setup(t),selected=homeTask({id:homeMember,clientId}),other=homeTask({id:homeTaskId,clientId});
  h.state.caps=['clients.read','tasks.read','tasks.write'];
  h.client.readClient=async id=>({id});h.client.readTask=async()=>selected;
  const queries=[];let rows=[other,selected];
  h.sdk.listPriorities=async q=>{queries.push(q);return {items:rows,assignees:[],nextCursor:null};};
  h.by('refresh').events.click();await h.wait();
  h.by('priority').value='urgent';h.by('reason').value='overdue';
  h.root.querySelectorAll('form')[0].events.submit({preventDefault(){}});await h.wait();
  h.by('priority-'+selected.id).events.click();await waitShared(()=>h.state.dest.length===1);
  const {returnState}=h.state.dest[0];h.view.dispose();
  for(const mode of ['same','completed','scope','membership','revoked']){
    h.state.version=mode==='scope'?2:1;
    rows=mode==='completed'?[other]:[selected,other];
    if(mode==='revoked')h.state.caps=['tasks.read'];
    const owner=mode==='membership'?{...h.ctx,selectedAgency:{...h.ctx.selectedAgency,membershipId:homeTaskId}}:h.ctx;
    const view=mountStaffEntryHome({workspace:h.root,client:h.client,current:()=>true,getContext:()=>owner,onSessionExpired:()=>{},onDestination:()=>{},returnState});
    await h.wait();const same=mode==='same'||mode==='completed';
    assert.equal(queries.at(-1).priority,same?'urgent':'all');assert.equal(queries.at(-1).reason,same?'overdue':'all');
    assert.equal(queries.at(-1).cursor,null);
    if(mode==='revoked'||mode==='completed')assert.ok(!h.by('priority-'+selected.id));
    const expected=mode==='same'?'priority-'+selected.id:mode==='completed'?'reason':'heading';
    assert.equal(h.doc.activeElement,h.by(expected),mode);view.dispose();
  }
});
test('late priority return keeps the operator’s focus after keyboard, pointer or focus interaction',async t=>{
  const h=await setup(t);h.by('priority-'+homeTaskId).events.click();await waitShared(()=>h.state.dest.length===1);
  const {returnState}=h.state.dest[0];h.view.dispose();
  const external=h.doc.createElement('button');h.doc.body.append(external);
  for(const type of ['keydown','pointerdown','focusin']){
    h.state.priorityGate=homeDeferred();const reads=h.state.calls.length;
    const view=mountStaffEntryHome({workspace:h.root,client:h.client,current:()=>true,getContext:()=>h.ctx,onSessionExpired:()=>{},onDestination:()=>{},returnState});
    await waitShared(()=>h.state.calls.slice(reads).includes('priority'));
    if(type==='focusin')external.focus();else h.doc.emit(type,h.by('heading'));
    h.state.priorityGate.resolve();await h.wait();assert.ok(h.by('priority-'+homeTaskId));
    assert.equal(h.doc.activeElement,type==='focusin'?external:h.by('heading'));view.dispose();
  }
});
test('document activity passes the exact parent/source/event and returns focus only to a visible authorized event',async t=>{
  const h=await setup(t);const row=h.events[3];h.state.caps.push('documents.read');
  h.client.readClaimDocument=async(parent,id)=>{assert.equal(parent,claimId);assert.equal(id,row.sourceReference.id);
    h.state.calls.push('document');return {id,claimId,classification:'internal',documentType:'photo'};};
  h.by('refresh').events.click();await h.wait();const source='activity-'+row.id;
  h.by(source).events.click();await waitShared(()=>h.state.dest.length===1);const ref=h.state.dest[0];assert.equal(h.state.calls.filter(k=>k==='document').length,1);
  assert.deepEqual(ref.source,{kind:'document',claimId,id:row.sourceReference.id,eventId:row.id});h.view.dispose();
  for(const available of [true,false]){
    if(!available)h.state.caps=h.state.caps.filter(k=>k!=='documents.read');
    const view=mountStaffEntryHome({workspace:h.root,client:h.client,current:()=>true,getContext:()=>h.ctx,onSessionExpired:()=>{},onDestination:()=>{},returnState:ref.returnState});
    await h.wait();assert.equal(h.doc.activeElement,h.by(available?source:'heading'));view.dispose();
  }
});
test('a document withdrawn between dashboard projection and its exact GET refreshes the dashboard and cannot open the stale source',async t=>{
  const h=await setup(t);h.state.caps.push('documents.read');h.by('refresh').events.click();await h.wait();
  const focus='activity-'+h.events[3].id,gate=homeDeferred();h.client.readClaimDocument=async()=>{await gate.promise;throw Object.assign(Error(),{status:404});};
  h.by(focus).events.click();await flushShared();h.state.caps=h.state.caps.filter(k=>k!=='documents.read');gate.resolve();
  await waitShared(()=>h.by('refresh')?.disabled===false&&!h.by(focus));assert.equal(h.state.dest.length,0);
});
