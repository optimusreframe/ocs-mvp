import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync}from 'node:fs';
import vm from 'node:vm';
import {invalidateApprovalPreviewCache,synchronizeApprovalAgencyContext}from './approval-preview-cache.js';
const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
const pick=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return source.slice(a,b).replaceAll('import.meta.env.DEV','true')};
const taskInvalidator=pick('function invalidateLocalTaskMutationReadModels(','\n  async function refreshLocalTaskMutationReadModels(');
const approvalInvalidator=pick('function invalidateLocalApprovalMutationReadModels(','\nfunction invalidateLocalApprovedIntakeReadModels(');
const approvalRead=pick('async function loadLocalApprovals(','\nfunction ');
const assigneeRead=pick('async function loadLocalApprovedTaskAssignees(','\nfunction createLocalApprovedTaskApplicationForm(');
const enterApprovals=pick('function refreshActiveApprovalWorkspaceAfterCapabilities(','\n}').split('\n}')[0]+'\n}';
function harness(){
 const current={agency:'agency-a',actor:'admin-a',active:'tasks',role:'Admin',canRead:true},stats={renders:0,hiddenClears:0,taskRefresh:0},requests=[];
 const approvals={context:'admin-a|agency-a',actor:'admin-a',items:[{id:'approval-a',taskSource:{taskId:'task-a',version:1,currentVersion:1,state:'current'}}],requestToken:1,claimsRequest:1,claimReferenceRequest:1,signatureDocsRequest:1,loaded:true,busy:false,q:'kept',status:'draft',selectedId:'approval-a',focusId:'approval-a',form:'edit',editing:{id:'approval-a'},confirmation:{id:'approval-a'},replacementState:{attempt:{id:'old'}},taskAssigneeRequest:1,taskAssignees:[{membershipId:'old'}],taskFormId:'approval-a',taskApplyBusy:true,view:'proposals',message:''};
 const email={request:1},customer={clientId:'other-client',claimDetail:{},data:{},pageErrors:{}},tasks={checklistRequest:0,activityRequest:0,checklists:{},activities:{}};
 const pending=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}};
 const deps={invalidateApprovalPreviewCache,synchronizeApprovalAgencyContext,localApprovals:approvals,localEmailApprovalDrafts:email,localDashboardSummary:{request:0},localTasksIndex:tasks,localTaskCalendar:{request:0},localCustomerWorkspace:customer,localCustomerTabRequestVersions:new Map(),staffAuthSession:{snapshot:{selectedAgency:{get agencyId(){return current.agency}}}},DEMO_AGENCY_ID:'agency-a',state:{get roleDemo(){return current.role}},document:{querySelector:q=>q==='.screen.active'?{id:current.active}:q==='#approvals > .local-api-approvals-panel'?{replaceChildren:()=>stats.hiddenClears++}:null},approvalMutationAgencyMatches:(a,b)=>a===b,taskMutationAgencyMatches:(a,b)=>a===b,activeCommunicationMatchAgencyId:()=>current.agency,localApiDemoActor:()=>current.actor,localApprovalRequestActor:()=>current.actor,localApprovalContext:()=>current.actor+'|'+current.agency,ensureLocalApprovalContext:()=>{const context=current.actor+'|'+current.agency;synchronizeApprovalAgencyContext(approvals,email,context);return context},localApiHasCapability:()=>current.canRead,localActiveCapabilitiesStatus:'ready',localActiveCapabilities:[],renderLocalApprovals:()=>stats.renders++,invalidateCustomerClaimReadModels(){},synchronizeLocalApprovalReplacementContext(){},renderEmailWorkspace(){},loadEmailApprovalDrafts(){},loadLocalDashboardSummary(){},loadLocalDashboardQueue(){},loadLocalClaimsIndex(){},loadLocalTaskCalendar(){},refreshLocalTaskMutationReadModels(){stats.taskRefresh++},readAccessDenied:()=>false,renderLocalApprovedTaskApplicationAssignees(){},approvalAssigneePath:()=>'/v1/tasks/assignees?claimId=claim-a&limit=100',canApplyApprovedInternalTask:()=>true,localApiCanWrite:()=>true,localCustomerRequest:(url,init,actor)=>{const d=pending();requests.push({url,actor,...d});return d.promise},URLSearchParams,Map};
 const context=vm.createContext(deps);vm.runInContext(approvalInvalidator+'\n'+taskInvalidator+'\n'+approvalRead+'\n'+assigneeRead+'\n'+enterApprovals,context);
 return {current,stats,requests,approvals,context,dirty:()=>{Object.assign(approvals,{loaded:true,form:'edit',editing:{id:'private'},confirmation:{id:'private'},taskFormId:'private',taskAssignees:[{membershipId:'private'}]})}};
}
test('real Task mutation invalidator clears hidden Approvals controls and rereads on entry without Refresh',{timeout:5000},async()=>{
 const h=harness();assert.equal(h.context.invalidateLocalTaskMutationReadModels('agency-a',{taskId:'task-a'}),true);
 assert.equal(h.approvals.loaded,false);assert.equal(h.approvals.form,'');assert.equal(h.approvals.editing,null);assert.equal(h.approvals.confirmation,null);assert.equal(h.approvals.replacementState,null);assert.equal(h.approvals.taskFormId,'');assert.equal(h.approvals.taskAssignees.length,0);assert.equal(h.stats.hiddenClears,1);assert.equal(h.requests.length,0);
 h.current.active='approvals';h.context.refreshActiveApprovalWorkspaceAfterCapabilities();assert.equal(h.requests.length,1);assert.match(h.requests[0].url,/^\/v1\/approvals\?/);assert.equal(h.requests[0].actor,'admin-a');
 h.requests[0].resolve({body:{items:[{id:'approval-a',taskSource:{version:1,currentVersion:2,state:'outdated'}}],nextCursor:null}});await new Promise(resolve=>setImmediate(resolve));assert.equal(h.approvals.loaded,true);assert.equal(h.approvals.items[0].taskSource.state,'outdated');assert.equal(h.approvals.items[0].taskSource.currentVersion,2);
});
test('a pre-mutation approvals response cannot restore its old source authority after Task invalidation',{timeout:5000},async()=>{
 const h=harness(),old=h.context.loadLocalApprovals();assert.equal(h.requests.length,1);const token=h.approvals.requestToken;
 h.context.invalidateLocalTaskMutationReadModels('agency-a',{taskId:'task-a'});assert.ok(h.approvals.requestToken>token);
 h.requests[0].resolve({body:{items:[{id:'stale-private',taskSource:{version:1,currentVersion:1,state:'current'}}],nextCursor:'stale-cursor'}});await old;
 assert.equal(h.approvals.items.length,0);assert.equal(h.approvals.nextCursor,null);assert.equal(h.approvals.loaded,false);assert.equal(h.approvals.form,'');
});
test('late Task commit while Approvals is active reloads only the current actor and drops an earlier actor response',{timeout:5000},async()=>{
 const h=harness(),old=h.context.loadLocalApprovals();h.current.actor='admin-reviewer-demo';h.current.active='approvals';
 h.context.invalidateLocalTaskMutationReadModels('agency-a',{taskId:'task-a',reloadCurrentView:true});assert.equal(h.requests.length,2);assert.equal(h.requests[1].actor,'admin-reviewer-demo');
 h.requests[1].resolve({body:{items:[{id:'current-authorized'}],nextCursor:null}});await new Promise(resolve=>setImmediate(resolve));h.requests[0].resolve({body:{items:[{id:'old-private'}],nextCursor:null}});await old;
 assert.equal(h.approvals.items[0].id,'current-authorized');assert.equal(h.approvals.actor,'admin-reviewer-demo');assert.equal(h.approvals.form,'');assert.equal(h.approvals.confirmation,null);
});
test('Task response from a previous agency leaves current approval data and pending reads untouched',{timeout:5000},async()=>{
 const h=harness();h.current.agency='agency-b';h.approvals.context='admin-a|agency-b';h.approvals.focusId='';h.current.active='approvals';const read=h.context.loadLocalApprovals(),token=h.approvals.requestToken;
 assert.equal(h.context.invalidateLocalTaskMutationReadModels('agency-a',{reloadCurrentView:true}),false);assert.equal(h.approvals.requestToken,token);assert.equal(h.stats.hiddenClears,0);assert.equal(h.requests.length,1);
 h.requests[0].resolve({body:{items:[{id:'agency-b-only'}],nextCursor:null}});await read;assert.equal(h.approvals.items[0].id,'agency-b-only');
});
test('pending Task assignees cannot repopulate an invalidated preparation form',{timeout:5000},async()=>{
 const h=harness();Object.assign(h.approvals,{taskApplyBusy:false,taskFormId:'approval-a',taskAssignees:[]});
 const read=h.context.loadLocalApprovedTaskAssignees('approval-a');assert.equal(h.requests.length,1);
 h.context.invalidateLocalTaskMutationReadModels('agency-a',{taskId:'task-a'});h.requests[0].resolve({body:{items:[{membershipId:'stale-private-member'}]}});await read;
 assert.equal(h.approvals.taskFormId,'');assert.equal(h.approvals.taskAssignees.length,0);assert.equal(h.approvals.taskAssigneesLoading,false);
});
