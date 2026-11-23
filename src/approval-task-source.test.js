import test from 'node:test';
import assert from 'node:assert/strict';
import {approvalSourceState,approvalSourceMutationAllowed,approvalAssigneePath,approvalSourceLabel,canReviewPendingAiApproval} from './approval-task-source.js';
import {canApplyApprovedInternalTask} from './approved-internal-task.js';
const taskId='d1866000-1111-4111-8111-111111111111',clientId='21111111-1111-4111-8111-111111111111';
const caps=['approvals.read','approvals.write','approvals.decide','tasks.read','tasks.write','clients.read'];
const base={claimId:null,status:'approved',actionType:'ai_proposal',preview:{actionScope:'internalTask'},taskSource:{taskId,version:1,currentVersion:1,state:'current',parentType:'agency',clientId:null}};
test('typed approval source binds exclusive parent and current version before showing a task action',()=>{
  for(const item of [base,{...base,taskSource:{...base.taskSource,parentType:'client',clientId}}]){
    assert.equal(approvalSourceState(item),'current');assert.equal(canApplyApprovedInternalTask(item,{capabilities:caps}),true);
    const stale={...item,taskSource:{...item.taskSource,currentVersion:2,state:'outdated'}};
    assert.equal(approvalSourceMutationAllowed(stale),false);assert.equal(canApplyApprovedInternalTask(stale,{capabilities:caps}),false);assert.throws(()=>approvalAssigneePath(stale));
  }
  for(const taskSource of [{...base.taskSource,state:'current',currentVersion:2},{...base.taskSource,state:'outdated'},{...base.taskSource,clientId},{...base.taskSource,version:0},{...base.taskSource,taskId:'untrusted'}, {...base.taskSource,currentVersion:undefined}])assert.equal(approvalSourceState({...base,taskSource}),'unavailable');
  assert.equal(approvalSourceState({...base,claimId:clientId}),'unavailable');assert.equal(approvalSourceMutationAllowed(undefined),false);
  for(const missing of caps.filter(x=>x!=='clients.read'))assert.equal(canApplyApprovedInternalTask(base,{capabilities:caps.filter(x=>x!==missing)}),false);
  assert.equal(canApplyApprovedInternalTask({...base,taskSource:{...base.taskSource,parentType:'client',clientId}},{capabilities:caps.filter(x=>x!=='clients.read')}),false);
});
test('assignee scope selects exactly Claim agency or direct Client and never invents a Claim',()=>{
  assert.equal(approvalAssigneePath(base),'/v1/tasks/assignees?limit=100');
  assert.equal(approvalAssigneePath({...base,taskSource:{...base.taskSource,parentType:'client',clientId}}),`/v1/tasks/assignees?clientId=${clientId}&limit=100`);
  assert.equal(approvalAssigneePath({claimId:clientId}),`/v1/tasks/assignees?claimId=${clientId}&limit=100`);
  assert.throws(()=>approvalAssigneePath({claimId:null}));
});
test('authorized source labels show immutable and current versions without free text or a false agency parent',()=>{
  const item={...base,taskSource:{...base.taskSource,parentType:'client',clientId,currentVersion:2,state:'outdated'}};
  assert.match(approvalSourceLabel(item),/Cliente/);assert.match(approvalSourceLabel(item,{detail:true}),/versión propuesta 1 · versión actual 2/);
  assert.match(approvalSourceLabel(item,{english:true,detail:true}),/Source changed/);assert.match(approvalSourceLabel(item,{english:true}),/Client/);
  assert.equal(approvalSourceLabel({...item,taskSource:{taskId:'<script>'}}),'Fuente no disponible');
});

test('real approval context invalidates private previews and pending forms when Task or Client authority changes',async()=>{
  const {readFileSync}=await import('node:fs'),{runInNewContext}=await import('node:vm');
  const {synchronizeApprovalAgencyContext}=await import('./approval-preview-cache.js');
  const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
  const declaration=source.match(/^const localApprovalContext=\(\)=>.*;$/m)?.[0];assert.ok(declaration);
  for(const change of ['tasks.read','tasks.write','clients.read','claims.read','taskScope','clientScope','claimScope']){
    const capabilities={},policy={taskScope:'agency_wide',clientScope:'agency_wide'};
    const sandbox={localApprovalRequestActor:()=> 'admin-a',state:{roleDemo:'Admin'},staffAuthSession:{snapshot:{selectedAgency:{agencyId:'agency-a'}}},DEMO_AGENCY_ID:'agency-a',localApprovals:{reviewerMode:false},localApiCapabilityDecision:key=>capabilities[key]??'granted',localActiveAccessPolicy:policy};
    const context=runInNewContext(declaration+'\nlocalApprovalContext;',sandbox),before=context();
    const state={context:before,items:[{title:'private preview'}],confirmation:{id:'proposal'},taskFormId:'proposal',taskAssignees:[{id:'member'}]};
    if(change.includes('.'))capabilities[change]='denied';else policy[change]='assigned_or_created';
    const next=context();assert.notEqual(next,before,change);assert.equal(synchronizeApprovalAgencyContext(state,{},next),true);
    assert.deepEqual(state.items,[]);assert.deepEqual(state.taskAssignees,[]);assert.equal(state.confirmation,null);assert.equal(state.taskFormId,'');
  }
});

test('typed Claim source validates the root parent and selects Claim assignees with current Claim capability',()=>{
 const item={...base,claimId:clientId,taskSource:{...base.taskSource,parentType:'claim'}};
 assert.equal(approvalSourceState(item),'current');assert.equal(approvalAssigneePath(item),`/v1/tasks/assignees?claimId=${clientId}&limit=100`);
 assert.match(approvalSourceLabel(item,{detail:true}),new RegExp(`Claim ${clientId}`));
 assert.equal(canApplyApprovedInternalTask(item,{capabilities:caps}),false);
 assert.equal(canApplyApprovedInternalTask(item,{capabilities:[...caps,'claims.read']}),true);
 for(const bad of [{...item,claimId:null},{...item,claimId:'invalid'},{...item,taskSource:{...item.taskSource,clientId}},{...item,taskSource:{...item.taskSource,parentType:'agency'}}])assert.equal(approvalSourceState(bad),'unavailable');
});

test('pending AI reviewer form permits an independent Admin and fences outdated sources or revoked decisions',()=>{
 const item={...base,status:'pending',createdBy:'requester'},options={role:'Admin',actorId:'reviewer',canDecide:true};
 assert.equal(canReviewPendingAiApproval(item,options),true);
 for(const changes of [{role:'Adjuster'},{actorId:'requester'},{actorId:''},{canDecide:false}])assert.equal(canReviewPendingAiApproval(item,{...options,...changes}),false);
 for(const changed of [{...item,status:'draft'},{...item,actionType:'call_note'},{...item,taskSource:{...item.taskSource,state:'outdated',currentVersion:2}}])assert.equal(canReviewPendingAiApproval(changed,options),false);
});
test('real typed Claim editor omits its disabled parent field and preserves source metadata at save',async()=>{
 const {readFileSync}=await import('node:fs');const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
 const start=source.indexOf('async function submitLocalApprovalForm('),end=source.indexOf('\nfunction requestLocalApprovalConfirmation(',start),calls=[];
 const editing={...base,id:taskId,claimId:clientId,status:'pending',taskSource:{...base.taskSource,parentType:'claim'}};
 const localApprovals={editing},values={actionType:'ai_proposal',title:'Synthetic revised Claim proposal',summary:'Synthetic independent review'};
 const deps={localApprovals,approvalSourceMutationAllowed,ensureLocalApprovalContext:()=> 'current',localApprovalContext:()=> 'current',staffAuthSession:{snapshot:{selectedAgency:{agencyId:'synthetic-agency'}}},localApprovalRequestActor:()=> 'admin-reviewer-demo',localApiCanWrite:()=>true,FormData:class{get(k){return values[k]??null}},renderLocalApprovals(){},crypto:{randomUUID:()=> 'synthetic-edit-key'},localCustomerRequest:async(url,init,actor)=>calls.push({url,init,actor}),reconcileCommittedScopedMutation:()=>true,loadLocalApprovals:async()=>{},invalidateLocalApprovalMutationReadModels(){}};
 const run=new Function(...Object.keys(deps),`return (${source.slice(start,end)})`)(...Object.values(deps));
 await run({dataset:{localApprovalForm:'edit',approvalId:taskId,version:'2'},reportValidity:()=>true});assert.equal(calls.length,1);assert.equal(calls[0].actor,'admin-reviewer-demo');
 const body=JSON.parse(calls[0].init.body);assert.equal(Object.hasOwn(body,'claimId'),false);assert.equal(body.title,values.title);assert.equal(body.preview.actionScope,'internalTask');assert.equal(localApprovals.error,'');
});

test('real approval form excludes hidden signature controls from validation and submission across proposal types',async()=>{
 const {readFileSync}=await import('node:fs');const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
 const code=source.match(/const syncProposalFields=\(\)=>\{[^\n]+\};/)?.[0];assert.ok(code);
 for(const type of ['email_draft','email_classification','sms_draft','call_note','document_generation','portal_update','ai_proposal','payment_proposal','signature_packet','workflow_change']){
  const names=['sourceWrap','sourceInput','claimSelect','claimLabel','scopeWrap','signatureNotice','recipientLabelField','recipientEmailField','subjectField','contentField','modelLabelField','docSelect','policyholderSelect','policyholderWrap','agencySignerSelect','agencySignerWrap','detailsField'];
  const make=()=>({required:true,disabled:false,closest(){return {firstChild:{textContent:''}}}}),deps=Object.fromEntries(names.map(n=>[n,make()]));deps.item={actionType:type};deps.actionTypeField=null;
  new Function(...Object.keys(deps),code+'syncProposalFields();')(...Object.values(deps));
  for(const field of ['docSelect','policyholderSelect','agencySignerSelect']){assert.equal(deps[field].required,type==='signature_packet',type+field);assert.equal(deps[field].disabled,type!=='signature_packet',type+field)}
 }
});
