import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';
const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const pick=(a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start+a.length);assert.ok(start>=0&&end>start);return source.slice(start,end).trim()};
const helper=pick('async function redactLocalTaskAccessAfterDenial(','\n  function invalidateLocalTaskMutationReadModels(');
const update=pick('async function updateLocalTask(taskId,payload){','\n  async function refreshLocalTaskConflict(');
const read=pick('loadLocalTasksIndex=async function(append=false){','\n  async function loadLocalTaskClients(').replace('loadLocalTasksIndex=','').replace(/;$/,'');
const checklist=pick('async function loadLocalTaskChecklist(','\n  async function loadLocalTaskActivity(');
const bind=(code,deps)=>new Function(...Object.keys(deps),`return (${code})`)(...Object.values(deps));
const denied=error=>[401,403,404].includes(error?.status);
function harness(parent='agency'){
 const task={id:'task-a',version:3,claimId:parent==='claim'?'claim-a':null,clientId:parent==='client'?'client-a':null},state={items:[task],actor:'adjuster',request:0,checklistRequest:0,checklists:{},activities:{},form:'edit',editing:task,busy:false,pendingFormMutation:null},generation={version:1},events=[],current={active:'tasks',allowed:true};
 const deps={localTasksIndex:state,activeCommunicationMatchAgencyId:()=> 'agency-a',invalidateLocalTaskMutationReadModels:(agency,options)=>events.push(['invalidate',agency,options]),clearLocalTasksForAuthorizationChange(){generation.version++;state.request++;state.checklistRequest++;Object.assign(state,{actor:'',items:[],checklists:{},activities:{},form:'',editing:null,busy:false,pendingFormMutation:null})},renderLocalTasksIndex:()=>events.push(['render',state.items.length]),renderLocalTaskCalendar:()=>events.push(['calendar']),refreshLocalActiveCapabilitiesAfterDenial:async()=>events.push(['refresh-authority']),document:{querySelector:()=>({id:current.active})},localApiCapabilityDecision:()=>current.allowed?'allowed':'denied',loadLocalTasksIndex:async()=>events.push(['authorized-read',state.items.length]),readAccessDenied:denied};
 deps.redactLocalTaskAccessAfterDenial=bind(helper,deps);return{task,state,generation,events,current,deps};
}

test('Task denial clears parent projections and rows before any authorized collection retry, without retry loops',async()=>{
 for(const parent of ['agency','client','claim'])for(const status of [401,403,404])for(const active of ['tasks','customer']){
  const h=harness(parent);h.current.active=active;await h.deps.redactLocalTaskAccessAfterDenial(Object.assign(new Error('Denied'),{status}),{taskId:'task-a',reload:true});
  assert.deepEqual(h.events[0],['invalidate','agency-a',{taskId:'task-a',claimId:h.task.claimId,clientId:h.task.clientId}]);assert.equal(h.state.items.length,0);assert.equal(h.state.form,'');assert.equal(h.state.editing,null);assert.equal(h.generation.version,2);
  assert.equal(h.events.filter(e=>e[0]==='authorized-read').length,status===404&&active==='tasks'?1:0);assert.equal(h.events.filter(e=>e[0]==='refresh-authority').length,status===401?1:0);
 }
 const h=harness();h.current.allowed=false;await h.deps.redactLocalTaskAccessAfterDenial({status:404,message:'Denied'},{taskId:'task-a',reload:true});assert.ok(!h.events.some(e=>e[0]==='authorized-read'));
});

test('a real denied status mutation cannot restore focus or retain the inaccessible Task after redaction',async()=>{
 for(const status of [401,403,404]){
  const h=harness(),calls=[];Object.assign(h.deps,{localApiCanWrite:()=>true,staffAuthSession:{snapshot:{selectedAgency:{agencyId:'agency-a'}}},DEMO_AGENCY_ID:'agency-a',localApiDemoActor:()=> 'adjuster',state:{roleDemo:'Adjuster'},localTasksRequestContext:h.generation,isRequestContextCurrent:(context,version)=>context.version===version,captureTaskMutationFocus:()=>({restore:()=>calls.push('focus'),dispose:()=>calls.push('dispose')}),localCustomerRequest:async()=>{calls.push('write');throw Object.assign(new Error('No access'),{status})},crypto:{randomUUID:()=> 'synthetic'},refreshLocalTaskConflict:()=>calls.push('conflict')});
  await bind(update,h.deps)('task-a',{status:'open'});assert.deepEqual(calls,['write','dispose']);assert.equal(h.state.items.length,0);assert.equal(h.state.busy,false);
 }
});

test('an older successful list response cannot repopulate rows after checklist scope denial fences its generation',async()=>{
 const h=harness();let release;const pending=new Promise(resolve=>{release=resolve});
 Object.assign(h.deps,{syncLocalTasksAgencyContext(){},localTasksAgencyContext:'agency-a',currentLocalTasksAgencyContext:()=> 'agency-a',localApiDemoActor:()=> 'adjuster',localTasksRequestContext:h.generation,isRequestContextCurrent:(ctx,version)=>ctx.version===version,URLSearchParams,state:{roleDemo:'Adjuster'},captureLocalTaskAuthContext:()=>{const version=h.generation.version;return {isCurrent:()=>h.generation.version===version}},localApiHasCapability:()=>true,localCustomerRequest:url=>url.includes('/checklist')?Promise.reject(Object.assign(new Error('Scope revoked'),{status:404})):pending});
 const old=bind(read,h.deps)();await bind(checklist,h.deps)('task-a');assert.equal(h.state.items.length,0);release({body:{items:[{id:'private-stale'}],nextCursor:'stale'}});await old;
 assert.equal(h.state.items.length,0);assert.equal(h.state.actor,'');assert.equal(h.state.form,'');assert.ok(h.events.some(e=>e[0]==='authorized-read'));
});

test('all Task-specific subreads and write paths use the same denial redactor; ambiguous failures remain separate',()=>{
 for(const[a,b]of [['async function loadLocalTaskChecklist(','\n  async function loadLocalTaskActivity('],['async function loadLocalTaskActivity(','\n  async function redactLocalTaskAccessAfterDenial('],['async function updateLocalTaskChecklistItem(','\n  async function submitLocalTaskChecklistForm('],['async function submitLocalTaskChecklistForm(','\n  async function updateLocalTask('],['async function updateLocalTask(','\n  async function refreshLocalTaskConflict('],['async function persistLocalTaskFormMutation(','\nrenderLocalTasksIndex=function(){']])assert.match(pick(a,b),/readAccessDenied\(error\).*redactLocalTaskAccessAfterDenial/);
 assert.match(pick('function persistLocalTaskReopen(','\n  function submitLocalTaskReopen('),/deny:error=>\{void redactLocalTaskAccessAfterDenial/);
});
