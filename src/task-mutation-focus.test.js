import test from 'node:test';import assert from 'node:assert/strict';import { readFileSync } from 'node:fs';
import { captureTaskMutationFocus } from './task-mutation-focus.js';
function harness(){
 const events=new Map(),body={},doc={body,activeElement:null,addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
 const origin={dataset:{taskId:'task-a',localApiTaskStatus:'blocked'},isConnected:true,closest:()=>panel,contains:()=>false};
 const node=(id,hidden=false)=>({dataset:{localTaskFocus:id},closest:()=>hidden?{}:null,focus(){doc.activeElement=this;events.get('focusin')?.({target:this})}});
 const target=node('task-a'),hidden=node('task-a',true),other=node('task-b'),fallback={closest:()=>null,focus(){doc.activeElement=this}};
 const panel={querySelectorAll:()=>[hidden,other,target],querySelector:()=>fallback};doc.querySelector=()=>panel;doc.activeElement=origin;
 return {doc,origin,target,fallback,panel,events,remove(){origin.isConnected=false;doc.activeElement=body}};
}

test('status rerender restores only the visible same Task anchor, then removes all listeners',()=>{
 const h=harness(),focus=captureTaskMutationFocus(h.doc,'task-a',()=>true);h.remove();assert.equal(focus.restore(),true);assert.equal(h.doc.activeElement,h.target);focus.dispose();assert.equal(h.events.size,0);
});
test('a filtered-out Task falls back to its current view toggle',()=>{
 const h=harness(),focus=captureTaskMutationFocus(h.doc,'task-a',()=>true);h.panel.querySelectorAll=()=>[];h.remove();assert.equal(focus.restore(),true);assert.equal(h.doc.activeElement,h.fallback);focus.dispose();
});
test('role/agency/navigation fences and user focus or pointer intent prevent focus stealing even if that control later disappears',()=>{
 for(const kind of ['stale','focus','pointer','connected','unrelatedActive']){
  const h=harness(),focus=captureTaskMutationFocus(h.doc,'task-a',()=>kind!=='stale');
  if(kind==='focus')h.events.get('focusin')({target:{}});if(kind==='pointer')h.events.get('pointerdown')({target:{}});
  h.remove();if(kind==='connected')h.origin.isConnected=true;if(kind==='unrelatedActive')h.doc.activeElement={};
  assert.equal(focus.restore(),false,kind);assert.notEqual(h.doc.activeElement,h.target);focus.dispose();assert.equal(h.events.size,0);
 }
});
test('non-status, different Task and absent focus do not install restoration listeners',()=>{
 for(const kind of ['nonstatus','different','absent']){const h=harness();if(kind==='nonstatus')delete h.origin.dataset.localApiTaskStatus;if(kind==='different')h.origin.dataset.taskId='task-b';if(kind==='absent')h.doc.activeElement=h.doc.body;const focus=captureTaskMutationFocus(h.doc,'task-a',()=>true);h.remove();focus.restore();focus.dispose();assert.equal(h.events.size,0);assert.notEqual(h.doc.activeElement,h.target)}
});
test('real Task mutation restores after the final renderer and disposes even when its context became stale',async()=>{
 const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');const start=source.indexOf('async function updateLocalTask(taskId,payload){'),end=source.indexOf('\n  async function refreshLocalTaskConflict(',start),code=source.slice(start,end).trim();
 for(const stale of [false,true]){
  const calls=[],state={busy:false,pendingFormMutation:null,items:[{id:'task-a',version:1}],actor:'actor',checklists:{}},context={version:1};let current=true;
  const deps={document:{querySelector:()=>({id:'tasks'})},localTasksIndex:state,localApiCanWrite:()=>true,staffAuthSession:{snapshot:{selectedAgency:{agencyId:'agency'}}},localApiDemoActor:()=> 'actor',state:{roleDemo:'Admin'},localTasksRequestContext:context,isRequestContextCurrent:()=>current,DEMO_AGENCY_ID:'agency',captureTaskMutationFocus:()=>({restore:()=>calls.push('focus'),dispose:()=>calls.push('dispose')}),renderLocalTasksIndex:()=>calls.push('render'),localCustomerRequest:async()=>{calls.push('request');if(stale)current=false},reconcileTaskMutation:({isCurrent,apply})=>{if(!isCurrent())return{status:'stale'};apply();return{status:'applied'}},activeCommunicationMatchAgencyId:()=> 'agency',invalidateLocalTaskMutationReadModels(){},refreshLocalTaskMutationReadModels:async()=>calls.push('refresh'),crypto:{randomUUID:()=> 'synthetic-key'}};
  await new Function(...Object.keys(deps),`return (${code})`)(...Object.values(deps))('task-a',{status:'blocked'});
  if(stale){assert.deepEqual(calls,['render','request','dispose'])}else{assert.deepEqual(calls.slice(-4),['refresh','render','focus','dispose'])}
  state.busy=true;const before=calls.length;await new Function(...Object.keys(deps),`return (${code})`)(...Object.values(deps))('task-a',{status:'blocked'});assert.equal(calls.length,before);
 }
});
