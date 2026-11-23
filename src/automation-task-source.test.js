import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { taskSourceSnapshot, buildTaskSourcePreview, canCreateTaskSourceProposal, createTaskSourcePicker, loadTaskSourcePage, readSelectedTaskSource } from './automation-task-source.js';
import { clearAutomationContextState } from './automation-actor-state.js';
const id='91111111-1111-4111-8111-111111111111', clientId='21111111-1111-4111-8111-111111111111',claimId='31111111-1111-4111-8111-111111111111';
const task={id,claimId:null,clientId:null,title:'Synthetic source',version:1,status:'open',priority:'normal'};
const rule={id:'41111111-1111-4111-8111-111111111111',version:2};
const proposal={action:{type:'create_task_draft'},deduplicationKey:'synthetic-key'};
const response=(body,status=200)=>({ok:status===200,status,json:async()=>body});

test('Task previews derive exactly one actual parent and canonical v1 creation without using rule conditions',()=>{
 for(const source of [task,{...task,clientId},{...task,claimId}]){
  const preview=buildTaskSourcePreview(source,'task.created');
  assert.equal(preview.event.eventId,`task-created:${id}`);assert.equal(preview.event.data.taskId,id);
  assert.equal(preview.event.data.status,'open');assert.equal(preview.event.data.priority,'normal');
  assert.equal(canCreateTaskSourceProposal(preview,proposal),true);
  if(source.claimId){assert.equal(preview.event.data.claimId,claimId);assert.equal(Object.hasOwn(preview.event.data,'parentType'),false)}
  else {assert.equal(Object.hasOwn(preview.event.data,'claimId'),false);assert.equal(preview.event.data.parentType,source.clientId?'client':'agency')}
 }
 for(const bad of [{...task,clientId,claimId},{...task,clientId:undefined},{...task,version:0},{...task,id:'foreign'},{...task,status:'unknown'}])assert.throws(()=>taskSourceSnapshot(bad));
});
test('later versions and simulated statuses cannot acquire creation authority or enable proposals',()=>{
 const changed=buildTaskSourcePreview({...task,version:2},'task.created',{makeId:()=> 'synthetic'});
 assert.equal(changed.event.eventId,'simulation:synthetic');assert.equal(canCreateTaskSourceProposal(changed,proposal),false);
 for(const source of [task,{...task,clientId},{...task,claimId}]){
  const simulated=buildTaskSourcePreview(source,'task.status_changed',{fromStatus:'blocked',makeId:()=> 'synthetic'});
  assert.equal(simulated.event.data.fromStatus,'blocked');assert.equal(simulated.event.data.toStatus,'open');
  assert.equal(Object.hasOwn(simulated.event.data,'status'),false);assert.equal(canCreateTaskSourceProposal(simulated,proposal),false);
 }
 assert.throws(()=>buildTaskSourcePreview(task,'task.status_changed',{fromStatus:'open'}));
 assert.throws(()=>buildTaskSourcePreview(task,'task.status_changed'));
});
test('authority binds event fields and caps; new parents permit only immediate internal drafts',()=>{
 const preview=buildTaskSourcePreview({...task,clientId},'task.created');
 for(const cap of ['automations.manage','tasks.read','tasks.write','approvals.read','approvals.write','clients.read'])assert.equal(canCreateTaskSourceProposal(preview,proposal,key=>key!==cap),false);
 for(const data of [{...preview.event.data,priority:'urgent'},{...preview.event.data,taskId:clientId},{...preview.event.data,claimId}])assert.equal(canCreateTaskSourceProposal({...preview,event:{...preview.event,data}},proposal),false);
 assert.equal(canCreateTaskSourceProposal(preview,{action:{type:'create_task_draft',delayMinutes:5}}),false);
 assert.equal(canCreateTaskSourceProposal(preview,{action:{type:'request_human_approval'}}),false);
 assert.equal(canCreateTaskSourceProposal(buildTaskSourcePreview({...task,claimId},'task.created'),{action:{type:'request_human_approval'}}),true);
});
test('paginated source lookup preserves scoped cursor and search; merges duplicate rows and never reads Clients or Claims',async()=>{
 const picker=createTaskSourcePicker(rule,'context','actor');picker.query='Synthetic & local';let page=0;const urls=[];
 const deps={isCurrent:()=>true,render:()=>{},request:async(url,init,actor)=>{urls.push(url);assert.equal(actor,'actor');return response(page++?{items:[task,{...task,id:clientId}],nextCursor:null}:{items:[task],nextCursor:'opaque+/='})}};
 await loadTaskSourcePage(picker,deps);picker.selectedId=id;await loadTaskSourcePage(picker,deps,true);
 assert.equal(picker.items.length,2);assert.equal(picker.selectedId,id);assert.equal(picker.cursor,null);
 const first=new URL(urls[0],'http://localhost');assert.equal(first.searchParams.get('q'),picker.query);assert.equal(first.searchParams.get('limit'),'25');assert.equal(first.pathname,'/v1/tasks');
 assert.equal(new URL(urls[1],'http://localhost').searchParams.get('cursor'),'opaque+/=');
});
test('scope change or closed picker drops delayed pages and source reads without rendering private data',async()=>{
 const picker=createTaskSourcePicker(rule,'old','actor');let current=true,resolve;let renders=0;
 const pending=new Promise(r=>resolve=r);
 const load=loadTaskSourcePage(picker,{isCurrent:()=>current,render:()=>renders++,request:()=>pending});
 current=false;resolve(response({items:[task],nextCursor:null}));await load;assert.deepEqual(picker.items,[]);assert.equal(renders,1);
 picker.items=[task];picker.selectedId=id;current=true;
 let finish;const detail=new Promise(r=>finish=r);const read=readSelectedTaskSource(picker,{isCurrent:()=>current,request:()=>detail});current=false;finish(response(task));assert.equal(await read,null);
});
test('selection is re-read before preview and rejects changed versions parents fields or access',async()=>{
 const picker=createTaskSourcePicker(rule,'context','actor');picker.items=[task];picker.selectedId=id;
 for(const changed of [{...task,version:2},{...task,clientId},{...task,priority:'high'},{...task,status:'done'},{...task,id:clientId}])await assert.rejects(readSelectedTaskSource(picker,{isCurrent:()=>true,request:async()=>response(changed)}),/changed/);
 for(const status of [403,404,503])await assert.rejects(readSelectedTaskSource(picker,{isCurrent:()=>true,request:async()=>response({},status)}),/unavailable/);
 let path;assert.deepEqual(await readSelectedTaskSource(picker,{isCurrent:()=>true,request:async url=>{path=url;return response(task)}}),taskSourceSnapshot(task));assert.equal(path,`/v1/tasks/${id}`);
});
test('failed source page has no selected authority and refresh clears earlier selection',async()=>{
 const picker=createTaskSourcePicker(rule,'context','actor');picker.items=[task];picker.selectedId=id;picker.cursor='cursor';
 await loadTaskSourcePage(picker,{isCurrent:()=>true,render:()=>{},request:async()=>response({},403)},true);
 assert.equal(picker.selectedId,'');assert.match(picker.error,/403/);
 await loadTaskSourcePage(picker,{isCurrent:()=>true,render:()=>{},request:async()=>response({items:[],nextCursor:null})});assert.deepEqual(picker.items,[]);assert.equal(picker.cursor,null);assert.equal(picker.error,'');
});
test('actual automation context fences Task/Client/Claim caps scopes and clears picker before display',async()=>{
 const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
 const declaration=source.match(/function localAutomationContext\(\)\{[^\n]+\}/)?.[0];assert.ok(declaration);
 const caps={},policy={taskScope:'assigned_or_created',clientScope:'assigned_or_created',claimScope:'assigned_or_created'};
 const context=vm.runInNewContext(`(${declaration})`,{localApiDemoActor:()=> 'admin-a',state:{roleDemo:'Admin'},staffAuthSession:{snapshot:{selectedAgency:{agencyId:id}}},DEMO_AGENCY_ID:id,localApiCapabilityDecision:key=>caps[key]??true,localActiveAccessPolicy:policy,localAutomationWorkspace:{accessEpoch:0}});
 for(const key of ['tasks.read','tasks.write','clients.read','claims.read','approvals.read','approvals.write']){
  const before=context();caps[key]=false;const after=context();assert.notEqual(after,before);const workspace={context:before,taskSourcePicker:{items:[task]},preview:{event:'private'}};assert.equal(clearAutomationContextState(workspace,after),true);assert.equal(workspace.taskSourcePicker,null);assert.equal(workspace.preview,null);delete caps[key];
 }
 for(const key of Object.keys(policy)){const before=context();policy[key]='agency_wide';assert.notEqual(context(),before);policy[key]='assigned_or_created'}
 assert.match(source,/if\(rule.trigger.startsWith\('task\.'\)\)\{await openLocalAutomationTaskSource\(rule\);return\}/);
});

test('authorization synchronization removes inactive automation DOM as well as scoped state',async()=>{
 const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
 const code=source.match(/function synchronizeLocalAutomationSourceContext\(\)\{[\s\S]*?\n\}/)?.[0].replace('import.meta.env.DEV','true');assert.ok(code);
 const workspace={context:'old-actor',actor:'old',taskSourcePicker:{items:[task]},preview:{private:true}};let cleared=0;
 const sync=vm.runInNewContext(`(${code})`,{clearAutomationContextState,localAutomationWorkspace:workspace,localAutomationContext:()=> 'new-actor',document:{querySelector:selector=>{assert.equal(selector,'#automations > .local-automation-api-workspace');return {replaceChildren:()=>cleared++}}}});
 assert.equal(sync(),true);assert.equal(cleared,1);assert.equal(workspace.taskSourcePicker,null);assert.equal(workspace.preview,null);assert.equal(sync(),false);assert.equal(cleared,1);
 assert.match(source,/localIntegrationInboxWorkspace\?\.authorizationChanged\(\);\s+synchronizeLocalAutomationSourceContext\(\)/);
 assert.match(source,/function refreshActiveAutomationWorkspaceAfterCapabilities\(\)\{\s+synchronizeLocalAutomationSourceContext\(\);\s+if\(document.querySelector/);
});

test('assignment preview re-reads current owner but never certifies the simulated previous membership',()=>{
 const from='71111111-1111-4111-8111-aaaaaaaaaaaa',to='71111111-1111-4111-8111-111111111111';
 for(const source of [task,{...task,claimId},{...task,clientId}]){const preview=buildTaskSourcePreview({...source,assigneeMembershipId:to},'task.assigned',{fromAssigneeMembershipId:from,makeId:()=> 'synthetic-assignment'});assert.equal(preview.event.data.fromAssigneeMembershipId,from);assert.equal(preview.event.data.toAssigneeMembershipId,to);assert.equal(preview.event.eventId,'simulation:synthetic-assignment');assert.equal(canCreateTaskSourceProposal(preview,proposal),false);}
 for(const fromAssigneeMembershipId of [to,'invented',''])assert.throws(()=>buildTaskSourcePreview({...task,assigneeMembershipId:to},'task.assigned',{fromAssigneeMembershipId}));
});

test('due-date preview canonicalizes visible dates without acquiring authority and handles explicit removal',()=>{
 for(const source of [task,{...task,claimId},{...task,clientId}]){
  const preview=buildTaskSourcePreview({...source,dueAt:'2026-12-01T10:00:00.123Z'},'task.due_date_changed',{fromDueAt:'none',makeId:()=> 'synthetic-due'});assert.equal(preview.event.data.fromDueAt,'none');assert.equal(preview.event.data.toDueAt,'2026-12-01T10:00:00.123000Z');assert.equal(preview.event.eventId,'simulation:synthetic-due');assert.equal(canCreateTaskSourceProposal(preview,proposal),false);
  const clear=buildTaskSourcePreview({...source,dueAt:null},'task.due_date_changed',{fromDueAt:'2026-12-01T10:00:00.123456Z'});assert.equal(clear.event.data.fromDueAt,'2026-12-01T10:00:00.123456Z');assert.equal(clear.event.data.toDueAt,'none');
 }
 for(const fromDueAt of ['','2026-02-30T10:00:00.000000Z','2026-12-01T05:00:00.123000-05:00','2026-12-01T10:00:00.123000Z'])assert.throws(()=>buildTaskSourcePreview({...task,dueAt:'2026-12-01T10:00:00.123Z'},'task.due_date_changed',{fromDueAt}));
 assert.throws(()=>buildTaskSourcePreview({...task,dueAt:null},'task.due_date_changed',{fromDueAt:'none'}));
});

test('Claim manual creation requires current Claim capability for internal and human review drafts',()=>{
 const preview=buildTaskSourcePreview({...task,claimId},'task.created');
 for(const action of [{type:'create_task_draft'},{type:'request_human_approval',actionType:'email_draft'},{type:'request_human_approval',actionType:'ai_proposal',actionScope:'internalTask'}]){
  assert.equal(canCreateTaskSourceProposal(preview,{action}),true);
  for(const denied of ['claims.read','tasks.read','tasks.write','automations.manage','approvals.read','approvals.write'])assert.equal(canCreateTaskSourceProposal(preview,{action},cap=>cap!==denied),false);
  assert.equal(canCreateTaskSourceProposal(preview,{action:{...action,delayMinutes:5}}),false);
 }
 assert.equal(canCreateTaskSourceProposal(buildTaskSourcePreview({...task,claimId,version:2},'task.created',{makeId:()=> 'synthetic'}),proposal),false);
});
