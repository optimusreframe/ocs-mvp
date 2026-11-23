import {taskReadAssigneeLabel} from './task-read-reference.js';
import {projectLocalTaskReadPage} from './local-task-read-reference.js';
import {setTaskAssigneeChoiceLabel} from './task-assignee-reference.js';
import {loadLocalTaskAssigneesWithContext,localTaskAssigneeView,bindLocalTaskAssigneeForm,localTaskAssigneeFormCurrent,readLocalTaskAssigneeControl} from './local-task-assignee-reader.js';
import { taskDueDateFields, toDateTimeLocalValue } from './datetime-local-value.js';
import { createCustomerEntityCreateAttemptStore } from './customer-entity-create-attempt.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const bind=(code,deps)=>{const auth={mode:'demo',selectedAgency:{membershipId:'synthetic-member',role:'agency_admin',displayLabel:null}};const env={state:deps.localTasksIndex,captureAuth:deps.captureLocalTaskAuthContext||(()=>({isCurrent:()=>true})),auth:()=>auth,canWrite:deps.localApiCanWrite||(()=>true),request:deps.localCustomerRequest,render:deps.renderLocalTasksIndexPreservingFormDraft||(()=>{}),clearAuth:deps.clearLocalTasksForAuthorizationChange||(()=>{}),renderPlain:deps.renderLocalTasksIndex||(()=>{})};const context={taskReadAssigneeLabel,projectLocalTaskReadPage,setTaskAssigneeChoiceLabel,state:{uiLanguage:"es"},taskDueDateFields,toDateTimeLocalValue,loadLocalTaskAssigneesWithContext,localTaskAssigneeView,bindLocalTaskAssigneeForm,localTaskAssigneeFormCurrent,readLocalTaskAssigneeControl,localTaskAssigneeContext:()=>env,readAccessDenied:error=>[401,403,404].includes(error?.status),...deps};const fn=new Function(...Object.keys(context),`return (${code})`)(...Object.values(context));fn.bindForm=(form,parent)=>bindLocalTaskAssigneeForm(env,form,parent);return fn;};
class Node {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.value='';this.textContent='';this.classList={add(){}};}
  append(...nodes){this.children.push(...nodes)}replaceChildren(...nodes){this.children=nodes}setAttribute(){}addEventListener(){}querySelector(){return null}
}
const nodes=root=>[root,...root.children.flatMap(nodes)];
const document={createElement:tag=>new Node(tag),createTextNode:text=>Object.assign(new Node('#text'),{textContent:text})};
const task={id:'synthetic-task',claimId:null,title:'Synthetic administrative task',assigneeMembershipId:'synthetic-member',priority:'normal',status:'open',version:1,dueAt:null,checklistRequired:false};
function state(){return {form:'new',formGeneration:1,editing:null,checklists:{},claimsRequest:0,claims:[],assignees:{'':{items:[{membershipId:'synthetic-member',role:'assistant',displayLabel:null}],frame:{current:()=>true}}},taskFormClaimId:'',formAssigneeId:'',items:[task]}}

test('local task form offers agency scope and eligible assignees without claims.read',()=>{
  const run=bind(extract('function createLocalTaskForm(','\n  async function submitLocalTaskForm('),{document,localTasksIndex:state(),localApiHasCapability:()=>false,toDateTimeLocalValue:()=>''});
  const form=run();const fields=nodes(form);const claim=fields.find(x=>x.name==='claimId'),assignee=fields.find(x=>x.name==='assigneeMembershipId');
  assert.equal(claim.required,false);assert.equal(claim.disabled,true);assert.ok(claim.children.some(x=>x.value===''&&x.textContent==='Tarea de agencia (sin claim)'));assert.equal(assignee.disabled,false);assert.equal(fields.find(x=>x.type==='submit').disabled,false);
});

test('local task detail renders agency context with no null claim access',()=>{
  const run=bind(extract('function renderLocalTaskDetailPanel(','\n  function focusLocalTaskCancelTrigger'),{document,localApiHasCapability:()=>true,localApiDemoMembership:()=>task.assigneeMembershipId});
  const panel=run(task);assert.ok(nodes(panel).some(x=>x.textContent==='Tarea de agencia'));assert.ok(nodes(panel).every(x=>x.dataset.localApiTaskClaim===undefined),'agency detail must not offer a null claim link');
});

test('local assignee loader omits claim query for agency mode and discards a stale scope response',async()=>{
  const workspace=state(),requests=[];const deps={localTasksIndex:workspace,captureLocalTaskAuthContext:()=>({isCurrent:()=>true}),localApiCanWrite:()=>true,renderLocalTasksIndexPreservingFormDraft(){},readAccessDenied:()=>false,localCustomerRequest:url=>new Promise(resolve=>requests.push({url,resolve})),URLSearchParams};
  const run=bind(extract('async function loadLocalTaskAssignees(','\n  async function loadLocalTaskChecklist('),deps);
  workspace.taskFormClaimId='claim-synthetic';const old=run('claim-synthetic');workspace.taskFormClaimId='';const current=run('');assert.equal(requests.length,2);assert.doesNotMatch(requests[1].url,/claimId=/);
  requests[1].resolve({body:{items:[{membershipId:'71111111-1111-4111-8111-111111111111',role:'agency_admin',displayLabel:null}],region:null,nextCursor:null,claimId:null}});await current;
  requests[0].resolve({body:{items:[{membershipId:'stale-member'}],region:'FL',nextCursor:null,claimId:'claim-synthetic'}});await old;
  assert.equal(workspace.taskFormClaimId,'');assert.deepEqual(workspace.assignees[''].items,[{membershipId:'71111111-1111-4111-8111-111111111111',role:'agency_admin',displayLabel:null}]);assert.ok(!workspace.assignees['claim-synthetic']?.items.some(x=>x.membershipId==='stale-member'));
});

test('local administrative create sends null claim and does not require claims capability',async()=>{
  const calls=[],workspace=state(),values={title:'Synthetic administrative task',claimId:'',assigneeMembershipId:'synthetic-member',dueAt:'',priority:'normal'};
  const deps={captureLocalTaskAuthContext:()=>({isCurrent:()=>true}),staffAuthSession:{snapshot:{selectedAgency:{agencyId:'synthetic-agency'}}},DEMO_AGENCY_ID:'synthetic-agency',localTasksIndex:workspace,FormData:class{get(k){return values[k]}},localApiCanWrite:()=>true,localApiHasCapability:()=>false,renderLocalTasksIndex(){},localCustomerRequest:async(url,options)=>{calls.push({url,options});return {body:{id:task.id,claimId:null,clientId:null}}},localTaskFormAttempts:createCustomerEntityCreateAttemptStore({createKey:()=> 'synthetic-idempotency'}),crypto:{randomUUID:()=> 'synthetic-idempotency'},reconcileTaskMutation:()=>({status:'stale'}),activeCommunicationMatchAgencyId:()=> 'synthetic-agency'};
  deps.persistLocalTaskFormMutation=bind(extract('async function persistLocalTaskFormMutation(','\nrenderLocalTasksIndex=function(){'),deps);
  const run=bind(extract('async function submitLocalTaskForm(','\nrenderLocalClaimsIndex='),deps);const form={reportValidity:()=>true,dataset:{localApiTaskForm:'new'},elements:{checklistRequired:{checked:false}}};run.bindForm(form,'');await run(form);
  assert.equal(calls.length,1);assert.equal(JSON.parse(calls[0].options.body).claimId,null);
  values.claimId='forged-claim';await run(form);assert.equal(calls.length,1,'task-only role cannot submit a forged claim association');
});

test('local task list and Kanban render agency tasks without claim links for either claim capability',()=>{
  const code=extract('renderLocalTasksIndex=function(){','\n  function createLocalTaskForm(').replace('renderLocalTasksIndex=','').trim().replace(/;$/,'');
  for(const view of ['list','kanban'])for(const claimsReadable of [false,true]){
    const panel=new Node('section'),head=new Node('header'),screen=new Node('main');screen.children=[head,panel];screen.querySelector=query=>query==='.screenhead'?head:query==='.local-api-tasks-panel'?panel:null;
    const deps={document:{...document,getElementById:()=>screen},syncLocalTasksAgencyContext:()=>false,localTasksIndex:{...state(),view},localApiHasCapability:name=>name==='claims.read'?claimsReadable:true,localApiCanWrite:()=>false,localApiDemoMembership:()=>task.assigneeMembershipId,renderLocalTaskCancellationDialog(){}};
    bind(code,deps)();assert.ok(nodes(panel).some(x=>x.textContent==='Tarea de agencia'||x.textContent.startsWith('Tarea de agencia ·')));assert.ok(nodes(panel).every(x=>x.dataset.localApiTaskClaim===undefined));
  }
});

test('Calendar and Dashboard task context distinguish agency tasks from client-linked tasks',()=>{
  const calendar=source.match(/claim\.textContent=(item\.clientId\?[^;]+);/)?.[1];assert.ok(calendar);
  const priority=source.match(/copy\.textContent=(`\$\{priority\.title\} · [^;]+`);/)?.[1];assert.ok(priority);
  for(const readable of [false,true])assert.equal(new Function('item','localApiHasCapability',`return ${calendar}`)(task,()=>readable),'Tarea de agencia');
  const display=new Function('priority',`return ${priority}`)({...task,clientName:null});assert.ok(display.includes('Tarea de agencia'));assert.ok(!display.includes('null'));
});

test('background claim choices preserve an administrative form draft while loading',async()=>{
  const workspace=state();let preserved=0;const run=bind(extract('async function loadLocalTaskClaims(){','\n  async function loadMoreLocalTaskClaims(){'),{localTasksIndex:workspace,localTasksRequestContext:{version:1},localApiDemoActor:()=> 'synthetic-admin',localApiHasCapability:()=>true,isRequestContextCurrent:()=>true,renderLocalTasksIndexPreservingFormDraft(){preserved++},renderLocalTaskCalendar(){},localCustomerRequest:async()=>({body:{items:[],nextCursor:null}})});
  await run();assert.equal(preserved,2);assert.equal(workspace.claimsBusy,false);
});

test('local task read models identify direct client tasks without a fictitious claim link',()=>{
  const item={...task,clientId:'synthetic-client'};
  const detail=bind(extract('function renderLocalTaskDetailPanel(','\n  function focusLocalTaskCancelTrigger'),{document,localApiHasCapability:()=>true,localApiDemoMembership:()=>task.assigneeMembershipId})(item);
  assert.ok(nodes(detail).some(node=>node.textContent==='Tarea de cliente'));assert.ok(nodes(detail).every(node=>node.dataset.localApiTaskClaim===undefined));
  const code=extract('renderLocalTasksIndex=function(){','\n  function createLocalTaskForm(').replace('renderLocalTasksIndex=','').trim().replace(/;$/,'');
  for(const view of ['list','kanban']){
    const panel=new Node('section'),head=new Node('header'),screen=new Node('main');screen.children=[head,panel];screen.querySelector=query=>query==='.screenhead'?head:query==='.local-api-tasks-panel'?panel:null;
    bind(code,{document:{...document,getElementById:()=>screen},syncLocalTasksAgencyContext:()=>false,localTasksIndex:{...state(),items:[item],view},localApiHasCapability:()=>true,localApiCanWrite:()=>false,localApiDemoMembership:()=>task.assigneeMembershipId,renderLocalTaskCancellationDialog(){}})();
    assert.ok(nodes(panel).some(node=>node.textContent==='Tarea de cliente'||node.textContent.startsWith('Tarea de cliente ·')));assert.ok(nodes(panel).every(node=>node.dataset.localApiTaskClaim===undefined));assert.ok(nodes(panel).every(node=>!node.textContent.startsWith('Tarea de agencia')));
  }
});

test('local direct client assignees use client query and retain a distinct scope cache',async()=>{
  const workspace=state(),requests=[];
  const run=bind(extract('async function loadLocalTaskAssignees(','\n  async function loadLocalTaskChecklist('),{localTasksIndex:workspace,captureLocalTaskAuthContext:()=>({isCurrent:()=>true}),localApiCanWrite:()=>true,renderLocalTasksIndexPreservingFormDraft(){},readAccessDenied:()=>false,localCustomerRequest:async url=>{requests.push(url);return {body:{claimId:null,clientId:'synthetic-client',region:null,items:[{membershipId:'71111111-1111-4111-8111-111111111112',role:'adjuster',displayLabel:null}],nextCursor:null}}},URLSearchParams});
  workspace.taskFormClaimId='client:synthetic-client';await run('client:synthetic-client');assert.equal(new URL(requests[0],'http://localhost').searchParams.get('clientId'),'synthetic-client');assert.doesNotMatch(requests[0],/claimId=/);assert.deepEqual(workspace.assignees['client:synthetic-client'].items,[{membershipId:'71111111-1111-4111-8111-111111111112',role:'adjuster',displayLabel:null}]);assert.equal(workspace.assignees[''].items[0].membershipId,'synthetic-member');
});

test('local client task edit obtains assignees from its direct parent instead of the agency cache',()=>{
  const workspace={...state(),assignees:{...state().assignees,'client:synthetic-client':{items:[{membershipId:'client-member',role:'adjuster',displayLabel:null}],frame:{current:()=>true}}}},item={...task,clientId:'synthetic-client',assigneeMembershipId:'client-member'};
  const form=bind(extract('function createLocalTaskForm(','\n  async function submitLocalTaskForm('),{document,localTasksIndex:workspace,localApiHasCapability:()=>true,toDateTimeLocalValue:()=>''})(item);const options=nodes(form).filter(node=>node.tag==='option');assert.ok(options.some(node=>node.value==='client-member'));assert.ok(!options.some(node=>node.value==='synthetic-member'));
});


test('Calendar and Dashboard keep the context of a direct client task',()=>{
  const item={...task,clientId:'synthetic-client',clientName:'Synthetic customer'};
  const calendar=source.match(/claim\.textContent=(item\.clientId\?[^;]+);/)?.[1];assert.ok(calendar);
  for(const readable of [false,true])assert.equal(new Function('item','localApiHasCapability',`return ${calendar}`)(item,()=>readable),'Tarea de cliente');
  const priority=source.match(/copy\.textContent=(`\$\{priority\.title\} · [^;]+`);/)?.[1];assert.ok(priority);
  const display=new Function('priority',`return ${priority}`)(item);assert.ok(display.includes('Synthetic customer'));assert.ok(!display.includes('Tarea de agencia'));
});

test('local client assignee response from another parent is rejected without populating choices',async()=>{
  const workspace=state();
  const run=bind(extract('async function loadLocalTaskAssignees(','\n  async function loadLocalTaskChecklist('),{localTasksIndex:workspace,captureLocalTaskAuthContext:()=>({isCurrent:()=>true}),localApiCanWrite:()=>true,renderLocalTasksIndexPreservingFormDraft(){},readAccessDenied:()=>false,localCustomerRequest:async()=>({body:{claimId:null,clientId:'different-client',items:[{membershipId:'wrong-member'}],region:null,nextCursor:null}}),URLSearchParams});
  workspace.taskFormClaimId='client:synthetic-client';await run('client:synthetic-client');assert.deepEqual(workspace.assignees['client:synthetic-client'].items,[]);assert.match(workspace.assignees['client:synthetic-client'].error,/asociación/);
});

test('local create offers authorized clients without requiring claims.read',()=>{
  const workspace={...state(),clients:[{id:'synthetic-client',displayName:'Synthetic customer'}],taskFormClaimId:'client:synthetic-client',assignees:{'client:synthetic-client':{items:[{membershipId:'client-member',role:'adjuster',displayLabel:null}],frame:{current:()=>true}}}};
  const run=bind(extract('function createLocalTaskForm(','\n  async function submitLocalTaskForm('),{document,localTasksIndex:workspace,localApiHasCapability:name=>name==='clients.read',toDateTimeLocalValue:()=>''});
  const form=run(),fields=nodes(form),parent=fields.find(node=>node.name==='claimId');assert.equal(parent.disabled,false);assert.ok(parent.children.some(node=>node.value==='client:synthetic-client'));assert.ok(fields.some(node=>node.name==='taskClientSearch'));assert.ok(!parent.children.some(node=>node.value==='forged-claim'));
});

test('local client choices discard older searches and client scope is cleared on denied read',async()=>{
  const workspace={...state(),clients:[],clientsRequest:0,formGeneration:1,clientsQuery:'old'},pending=[];let preserved=0;
  const run=bind(extract('async function loadLocalTaskClients(','\n  async function loadLocalTaskClaims('),{localTasksIndex:workspace,captureLocalTaskAuthContext:()=>({isCurrent:()=>true}),localApiHasCapability:()=>true,renderLocalTasksIndexPreservingFormDraft(){preserved++},localCustomerRequest:url=>new Promise((resolve,reject)=>pending.push({url,resolve,reject})),loadLocalTaskAssignees:async()=>{},readAccessDenied:error=>error.status===403,URLSearchParams});
  const older=run();workspace.clientsQuery='new';const newer=run();assert.equal(pending.length,2);pending[1].resolve({body:{items:[{id:'new-client',displayName:'New synthetic customer'}],nextCursor:null}});await newer;pending[0].resolve({body:{items:[{id:'old-client'}],nextCursor:null}});await older;assert.equal(workspace.clients[0].id,'new-client');
  workspace.taskFormClaimId='client:new-client';workspace.formAssigneeId='member';const denied=run();pending[2].reject(Object.assign(new Error('Client scope revoked'),{status:403}));await denied;assert.deepEqual(workspace.clients,[]);assert.equal(workspace.taskFormClaimId,'');assert.equal(workspace.formAssigneeId,'');assert.ok(workspace.clientsError);assert.ok(preserved>0);
});

function taskFormHarness({respond,capability=()=>true,refresh=async()=>{}}={}){
  const workspace={...state(),clients:[{id:'synthetic-client'}],assignees:{...state().assignees,'client:synthetic-client':{items:[{membershipId:'synthetic-member',role:'assistant',displayLabel:null}],frame:{current:()=>true}}},checklists:{}},values={claimId:'client:synthetic-client',title:'Synthetic direct task',assigneeMembershipId:'synthetic-member',dueAt:'',priority:'normal'},requests=[];let current=true,key=0;
  const context={actor:'synthetic-actor',role:'adjuster',agencyContext:'synthetic-context',isCurrent:()=>current};
  const deps={document:{querySelector:()=>({id:'tasks'})},localTasksIndex:workspace,localApiCanWrite:()=>true,localApiHasCapability:capability,captureLocalTaskAuthContext:()=>context,staffAuthSession:{snapshot:{selectedAgency:{agencyId:'synthetic-agency'}}},DEMO_AGENCY_ID:'synthetic-agency',FormData:class{get(name){return values[name]}},localTaskFormAttempts:createCustomerEntityCreateAttemptStore({createKey:()=>`synthetic-key-${++key}`}),renderLocalTasksIndex(){},activeCommunicationMatchAgencyId:()=> 'synthetic-agency',invalidateLocalTaskMutationReadModels(){},refreshLocalTaskMutationReadModels:refresh,refreshLocalTaskConflict:async()=>{},reconcileTaskMutation:({apply})=>{apply();return {status:'applied'}},localCustomerRequest:async(url,options)=>{requests.push({url,options,payload:JSON.parse(options.body)});return respond?respond(requests.at(-1),requests.length):{body:{id:task.id,claimId:null,clientId:'synthetic-client'}}}};
  deps.persistLocalTaskFormMutation=bind(extract('async function persistLocalTaskFormMutation(','\nrenderLocalTasksIndex=function(){'),deps);
  const submit=bind(extract('async function submitLocalTaskForm(','\nrenderLocalClaimsIndex='),deps),form={dataset:{localApiTaskForm:'new'},reportValidity:()=>true,elements:{checklistRequired:{checked:false}}};
  workspace.taskFormClaimId='client:synthetic-client';submit.bindForm(form,workspace.taskFormClaimId);return {workspace,values,requests,submit:()=>submit(form),revokeContext:()=>{current=false}};
}

test('local direct create sends exclusive parents and rejects unknown or unauthorized client selections',async()=>{
  const h=taskFormHarness();await h.submit();assert.equal(h.requests.length,1);assert.equal(h.requests[0].payload.claimId,null);assert.equal(h.requests[0].payload.clientId,'synthetic-client');assert.equal(h.workspace.pendingFormMutation,null);
  h.values.claimId='client:unloaded-client';await h.submit();assert.equal(h.requests.length,1);
  const denied=taskFormHarness({capability:()=>false});await denied.submit();assert.equal(denied.requests.length,0);
});

test('ambiguous local client creation retries the original payload and key without a second effect',async()=>{
  let effects=0;const results=new Map();const h=taskFormHarness({respond:request=>{const key=request.options.headers['idempotency-key'];if(results.has(key))return results.get(key);effects++;const response={body:{id:'saved-synthetic-task',claimId:null,clientId:'synthetic-client'}};results.set(key,response);throw new Error('Synthetic response lost after commit')}});
  await h.submit();assert.equal(effects,1);assert.ok(h.workspace.pendingFormMutation);assert.match(h.workspace.error,/respuesta pudo perderse/);
  h.values.claimId='client:forged';h.values.title='Do not send changed fields';await h.submit();assert.equal(h.requests.length,2);assert.equal(effects,1);assert.deepEqual(h.requests[1].payload,h.requests[0].payload);assert.equal(h.requests[1].options.headers['idempotency-key'],h.requests[0].options.headers['idempotency-key']);assert.equal(h.workspace.pendingFormMutation,null);
});

test('pending local client mutations reject a replacement authorization context',async()=>{
  const h=taskFormHarness({respond:()=>{throw new Error('Synthetic response missing')}});await h.submit();assert.ok(h.workspace.pendingFormMutation);h.revokeContext();await h.submit();assert.equal(h.requests.length,1);
});

test('mismatched local task mutation responses stay locked to their original attempt',async()=>{
  const h=taskFormHarness({respond:(_request,count)=>({body:{id:'synthetic-task',claimId:null,clientId:count===1?'other-client':'synthetic-client'}})});await h.submit();assert.ok(h.workspace.pendingFormMutation);await h.submit();assert.equal(h.requests[0].options.headers['idempotency-key'],h.requests[1].options.headers['idempotency-key']);assert.equal(h.workspace.pendingFormMutation,null);
});


test('a confirmed local client save with a failed refresh is not misclassified as an ambiguous creation',async()=>{
  const h=taskFormHarness({refresh:async()=>{throw new Error('Synthetic read model unavailable')}});await h.submit();assert.equal(h.requests.length,1);assert.equal(h.workspace.pendingFormMutation,null);assert.match(h.workspace.error,/La tarea se guardó/);assert.doesNotMatch(h.workspace.error,/respuesta pudo perderse/);
});
for(const view of ['list','kanban'])test(`local ${view} shows distinct public owners with read permission alone`,()=>{const code=extract('renderLocalTasksIndex=function(){','\n  function createLocalTaskForm(').replace('renderLocalTasksIndex=','').trim().replace(/;$/,''),panel=new Node('section'),head=new Node('header'),screen=new Node('main');screen.children=[head,panel];screen.querySelector=query=>query==='.screenhead'?head:query==='.local-api-tasks-panel'?panel:null;const owners=['71111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111114'],items=owners.map((id,i)=>({...task,id:`synthetic-public-${i}`,assigneeMembershipId:id,assigneeReference:{membershipId:id,role:'agency_admin',displayLabel:i?'Synthetic Taylor':'<Synthetic Jordan & Public>',membershipVersion:2}}));bind(code,{document:{...document,getElementById:()=>screen},syncLocalTasksAgencyContext:()=>false,localTasksIndex:{...state(),view,items},localApiHasCapability:name=>name==='tasks.read',localApiCanWrite:()=>false,localApiDemoMembership:()=>owners[0],renderLocalTaskCancellationDialog(){}})();const publicNodes=nodes(panel).filter(n=>n.dataset.portalTranslate==='off'&&owners.some(id=>n.textContent.includes(id)));assert.equal(new Set(publicNodes.map(n=>n.textContent)).size,2);assert.equal(publicNodes.length,view==='kanban'?4:2);assert.ok(publicNodes.some(n=>n.textContent.includes('<Synthetic Jordan & Public>')));assert.ok(publicNodes.some(n=>n.textContent.includes('Synthetic Taylor')));assert.ok(!nodes(panel).some(n=>n.dataset.localApiTaskStatus))});
test('local detail uses public owner and explicit null fallback without inferring current member name',()=>{const run=bind(extract('function renderLocalTaskDetailPanel(','\n  function focusLocalTaskCancelTrigger'),{document,localApiHasCapability:()=>false,localApiDemoMembership:()=>task.assigneeMembershipId});for(const reference of[{membershipId:task.assigneeMembershipId,role:'assistant',displayLabel:'Synthetic named',membershipVersion:1},null]){const panel=run({...task,assigneeReference:reference}),owner=nodes(panel).find(n=>n.className==='local-api-task-detail-description'&&n.textContent.includes(task.assigneeMembershipId));assert.ok(owner);assert.equal(owner.dataset.portalTranslate,'off');assert.ok(owner.textContent.startsWith(reference?'Synthetic named · Asistente':'Miembro sin etiqueta'));assert.ok(!owner.textContent.includes('Miembro actual'))}});
