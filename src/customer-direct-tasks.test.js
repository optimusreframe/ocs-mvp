import test from 'node:test';
import assert from 'node:assert/strict';
import { readCustomerDirectTasks, renderCustomerDirectTasks } from './customer-direct-tasks.js';
const agencyId='11111111-1111-4111-8111-111111111111',clientId='21111111-1111-4111-8111-111111111111';
const task={id:'31111111-1111-4111-8111-111111111111',claimId:null,clientId,title:'Synthetic direct task',assigneeMembershipId:null,dueAt:null,priority:'high',status:'open',checklistRequired:false,version:1};

test('Customer360 task page composes the strict staff client with the selected direct parent and cursor',async()=>{
  const calls=[];const page=await readCustomerDirectTasks({agencyId,clientId,cursor:'synthetic-cursor',fetchImpl:async(url)=>{calls.push(url);return {ok:true,status:200,json:async()=>({items:[task],nextCursor:null})}}});
  assert.equal(page.items[0].clientId,clientId);const query=new URL(calls[0],'http://localhost').searchParams;assert.equal(query.get('clientId'),clientId);assert.equal(query.get('claimId'),null);assert.equal(query.get('cursor'),'synthetic-cursor');assert.equal(query.get('limit'),'25');
  for(const item of [{...task,clientId:task.id},{...task,claimId:task.id}])await assert.rejects(()=>readCustomerDirectTasks({agencyId,clientId,fetchImpl:async()=>({ok:true,status:200,json:async()=>({items:[item],nextCursor:null})})}),/validación/);
});

class Node{constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.listeners={};this.textContent=''}append(...nodes){this.children.push(...nodes)}setAttribute(){}addEventListener(event,handler){this.listeners[event]=handler}}
const descendants=node=>[node,...node.children.flatMap(descendants)];
test('Customer360 direct tasks keep claim tasks separate and offer scoped open/create/pagination callbacks',()=>{
  const previous=globalThis.document;globalThis.document={createElement:tag=>new Node(tag)};
  try{
    const container=new Node('main'),calls=[];
    renderCustomerDirectTasks(container,{clientId,page:{items:[task,{...task,id:'claim-task',claimId:task.id,clientId:null}],nextCursor:'next'},canCreate:true,onOpen:id=>calls.push(['open',id]),onCreate:()=>calls.push(['create']),onMore:()=>calls.push(['more'])});
    assert.equal(descendants(container).filter(node=>node.dataset.customerDirectTask).length,1);
    const buttons=descendants(container).filter(node=>node.tag==='button');assert.ok(buttons.every(node=>Object.hasOwn(node.dataset,'customerTaskControl')));let prevented=0,stopped=0;const event={preventDefault:()=>{prevented++},stopPropagation:()=>{stopped++}};buttons.find(node=>node.textContent==='Abrir tarea').listeners.click(event);buttons.find(node=>node.textContent==='＋ Nueva tarea de cliente').listeners.click(event);buttons.find(node=>node.textContent==='Cargar siguientes').listeners.click(event);assert.equal(prevented,3);assert.equal(stopped,3);assert.deepEqual(calls,[['open',task.id],['create'],['more']]);
    const readonly=new Node('main');renderCustomerDirectTasks(readonly,{clientId,page:{items:[],nextCursor:null},canCreate:false});assert.ok(!descendants(readonly).some(node=>node.textContent==='＋ Nueva tarea de cliente'));
  }finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});

test('Customer360 create intent survives Tasks routing only in its current authorized context',async()=>{
  const {readFile}=await import('node:fs/promises');const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
  const code=source.match(/const syncClaimsRoute=(\(\)=>\{[\s\S]*?\});\s*const routeObserver=/)?.[1];assert.ok(code);
  for(const allowed of [true,false]){
    const workspace={form:'new',editing:{},browserDraft:{},routeCreateIntent:{clientId,context:{isCurrent:()=>allowed}}};let reads=0;
    const fn=new Function('document','lastObservedScreen','localTasksIndex','localCustomerWorkspace','localApiHasCapability','localApiCanWrite','loadLocalTasksIndex',`return (${code})`)({querySelector:()=>({id:'tasks'})},'customer',workspace,{clientId},()=>true,()=>true,()=>{reads++});
    fn();assert.equal(workspace.form,allowed?'new':'');assert.equal(workspace.routeCreateIntent,null);assert.equal(reads,1);
  }
});

test('direct task invalidation clears only the selected client task tab and advances its request fence',async()=>{
  const {readFile}=await import('node:fs/promises');const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');const code=source.match(/function invalidateLocalTaskMutationReadModels\([\s\S]*?\n  \}/)?.[0];assert.ok(code);
  for(const targetClient of [clientId,task.id]){
    const workspace={clientId,data:{tasks:{body:{items:[task]}}},pageErrors:{tasks:'previous page error'},claimDetail:{}},versions=new Map(),tasks={checklistRequest:0,activityRequest:0,checklists:{},activities:{}};
    const deps={taskMutationAgencyMatches:(expected,current)=>expected===current,activeCommunicationMatchAgencyId:()=>agencyId,localCustomerWorkspace:workspace,localCustomerTabRequestVersions:versions,localTasksIndex:tasks,localTaskCalendar:{request:0},localApiDemoActor:()=> 'synthetic-actor',invalidateLocalApprovalMutationReadModels(){},invalidateCustomerClaimReadModels(){}};
    const run=new Function(...Object.keys(deps),`return (${code})`)(...Object.values(deps));run(agencyId,{clientId:targetClient});
    assert.equal(workspace.data.tasks===null,targetClient===clientId);assert.equal(versions.has(`synthetic-actor:${clientId}:tasks`),targetClient===clientId);
  }
});

test('Customer360 opening an API task exits browser-only task mode without changing stored mock tasks',async()=>{
  const {readFile}=await import('node:fs/promises');const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');const code=source.match(/openLocalCustomerTask=(function\([\s\S]*?\n  \});/)?.[1];assert.ok(code);
  const workspace={browserDemo:true,browserItems:[{id:'mock-task'}],formGeneration:0},customer={clientId,data:{tasks:{body:{items:[task]}}}},routes=[];
  const deps={localCustomerWorkspace:customer,localCustomerTabAllowed:()=>true,customerClientAvailability:()=> 'available',localApiDemoActor:()=> 'synthetic-actor',localClientDirectory:{items:[{id:clientId}]},localApiCanWrite:()=>true,localTasksIndex:workspace,syncLocalTasksAgencyContext(){},window:{go:route=>routes.push(route)},renderLocalTasksIndex(){},captureLocalTaskAuthContext:()=>({isCurrent:()=>true})};
  const open=new Function(...Object.keys(deps),`return (${code})`)(...Object.values(deps));open(task.id);assert.equal(workspace.browserDemo,false);assert.equal(workspace.detailTaskId,task.id);assert.deepEqual(workspace.browserItems,[{id:'mock-task'}]);assert.deepEqual(routes,['tasks']);
});
