import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {canReplaceApprovalSource,prepareApprovalSourceReplacementAttempt,executeApprovalSourceReplacement,recoverApprovalSourceReplacement,REPLACEMENT_CAPABILITIES} from './approval-source-replacement.js';
import {synchronizeApprovalAgencyContext} from './approval-preview-cache.js';
const id='91111111-1111-4111-8111-111111111111',taskId='91111111-1111-4111-8111-222222222222',childId='91111111-1111-4111-8111-333333333333',clientId='21111111-1111-4111-8111-111111111111';
const source={taskId,version:1,currentVersion:2,state:'outdated',parentType:'agency',clientId:null};
const old={id,version:2,status:'cancelled',actionType:'ai_proposal',preview:{actionScope:'internalTask'},claimId:null,appliedTaskId:null,replacementApprovalId:null,taskSource:source};
const makeAttempt=(item=old)=>prepareApprovalSourceReplacementAttempt(item,{actor:'admin-a',context:'agency-a|admin-a',makeId:()=> 'synthetic-stable-key-t1869'});
const child={...old,id:childId,version:1,status:'draft',replacesApprovalId:id,taskSource:{...source,version:2,state:'current'}};
const allow=()=>true;
test('replacement affordance requires closed obsolete typed source observed versions and all current caps',()=>{
 for(const status of ['cancelled','approved','rejected'])assert.equal(canReplaceApprovalSource({...old,status},{hasCapability:allow}),true);
 for(const cap of REPLACEMENT_CAPABILITIES)assert.equal(canReplaceApprovalSource(old,{hasCapability:c=>c!==cap}),false);
 const client={...old,taskSource:{...source,parentType:'client',clientId}};assert.equal(canReplaceApprovalSource(client,{hasCapability:c=>c!=='clients.read'}),false);assert.equal(canReplaceApprovalSource(client,{hasCapability:allow}),true);
 for(const item of [{...old,status:'pending'},{...old,status:'draft'},{...old,appliedTaskId:childId},{...old,replacementApprovalId:childId},{...old,replacementApprovalId:undefined},{...old,taskSource:null},{...old,taskSource:{...source,currentVersion:0}},{...old,taskSource:{...source,currentVersion:1,state:'current'}}])assert.equal(canReplaceApprovalSource(item,{hasCapability:allow}),false);
});
test('attempt freezes exactly predecessor IfMatch current sourceVersion and key without copying private text or inventing an event',()=>{
 const attempt=makeAttempt({...old,title:'Synthetic private content',summary:'Synthetic internal notes'});
 assert.ok(Object.isFrozen(attempt));assert.ok(Object.isFrozen(attempt.init));assert.ok(Object.isFrozen(attempt.init.headers));assert.equal(attempt.init.headers['if-match'],'"2"');assert.equal(attempt.init.headers['idempotency-key'],'synthetic-stable-key-t1869');assert.equal(attempt.init.body,'{"sourceVersion":2}');assert.equal(attempt.actor,'admin-a');assert.equal(attempt.url,`/v1/approvals/${id}/replace-task-source`);assert.ok(!JSON.stringify(attempt).includes('private content'));assert.ok(!JSON.stringify(attempt).includes('task.created'));
 assert.throws(()=>prepareApprovalSourceReplacementAttempt(old,{actor:'admin-a',context:'a',makeId:()=> 'short'}));
});
test('committed response lost recovers renamed outdated successor with one POST and no title search',async()=>{
 const attempt=makeAttempt(),calls=[];let committed=false;
 const recoveredChild={...child,title:'Different title after review',taskSource:{...child.taskSource,currentVersion:3,state:'outdated'}};
 const request=async(url,init={},actor)=>{calls.push({url,init,actor});if(init.method==='POST'){committed=true;throw new Error('Synthetic response lost after commit')}
  if(url.endsWith('/'+id))return {status:200,body:committed?{...old,replacementApprovalId:childId,taskSource:{...source,currentVersion:3}}:old};return {status:200,body:recoveredChild};};
 const result=await executeApprovalSourceReplacement({attempt,request,hasCapability:allow});assert.equal(result.kind,'found');assert.equal(result.item.id,childId);assert.equal(result.item.taskSource.state,'outdated');assert.equal(result.recovered,true);assert.equal(calls.filter(x=>x.init.method==='POST').length,1);assert.ok(calls.every(x=>x.actor==='admin-a'));assert.ok(calls.every(x=>!x.url.includes('?')));
});
test('loss before commit retries the identical frozen key body and versions instead of preparing another mutation',async()=>{
 const attempt=makeAttempt(),posts=[];const request=async(url,init={})=>{if(init.method!=='POST')return {status:200,body:old};posts.push(init);if(posts.length===1)throw new Error('Synthetic disconnection before commit');return {status:201,body:child};};
 assert.equal((await executeApprovalSourceReplacement({attempt,request,hasCapability:allow})).kind,'uncertain');assert.equal((await executeApprovalSourceReplacement({attempt,request,hasCapability:allow})).kind,'found');assert.equal(posts.length,2);assert.equal(posts[0],posts[1]);assert.equal(posts[0].body,'{"sourceVersion":2}');
});
test('successor lookup precedes mutation and can return an already reviewed applied or cancelled current state',async()=>{
 for(const status of ['pending','approved','cancelled']){
  let posts=0;const item={...child,status,version:4,appliedTaskId:status==='approved'?taskId:null};const result=await executeApprovalSourceReplacement({attempt:makeAttempt(),hasCapability:allow,request:async(url,init={})=>{if(init.method==='POST')posts++;return {status:200,body:url.endsWith('/'+id)?{...old,replacementApprovalId:childId}:item}}});assert.equal(result.kind,'found');assert.equal(result.item.status,status);assert.equal(posts,0);
 }
});
test('changed source requires another explicit review and never sends a stale mutation',async()=>{
 let posts=0;const result=await executeApprovalSourceReplacement({attempt:makeAttempt(),hasCapability:allow,request:async(_url,init={})=>{if(init.method==='POST')posts++;return {status:200,body:{...old,taskSource:{...source,currentVersion:3}}}}});assert.equal(result.kind,'changed');assert.equal(result.predecessor.taskSource.currentVersion,3);assert.equal(posts,0);
});
test('denied unavailable malformed or other-parent successor lookups never authorize a POST or expose an unverified result',async()=>{
 for(const invalid of [{...child,replacesApprovalId:taskId},{...child,taskSource:{...child.taskSource,taskId:childId}},{...child,taskSource:{...child.taskSource,parentType:'client',clientId}}]){
  let posts=0;const result=await executeApprovalSourceReplacement({attempt:makeAttempt(),hasCapability:allow,request:async(url,init={})=>{if(init.method==='POST')posts++;return {status:200,body:url.endsWith('/'+id)?{...old,replacementApprovalId:childId}:invalid}}});assert.equal(result.kind,'uncertain');assert.equal(posts,0);assert.equal(result.item,undefined);
 }
 for(const status of [403,404,503]){
  let posts=0;const result=await executeApprovalSourceReplacement({attempt:makeAttempt(),hasCapability:allow,request:async(_url,init={})=>{if(init.method==='POST')posts++;throw Object.assign(new Error('Synthetic denied/unavailable read'),{status})}});assert.equal(result.kind,'uncertain');assert.equal(result.status,status);assert.equal(posts,0);
 }
});
test('context change during POST suppresses result insertion and requests current scoped invalidation',async()=>{
 let current=true,reads=0;const result=await executeApprovalSourceReplacement({attempt:makeAttempt(),isCurrent:()=>current,hasCapability:allow,request:async(_url,init={})=>{if(init.method==='POST'){current=false;return {status:201,body:child}}reads++;return {status:200,body:old}}});assert.equal(result.kind,'stale');assert.equal(result.mayHaveCommitted,true);assert.equal(reads,1);
 const early=await recoverApprovalSourceReplacement({attempt:makeAttempt(),isCurrent:()=>false,request:()=>assert.fail('No read in an obsolete context')});assert.equal(early.kind,'stale');
});
test('actual approval context includes automations.manage and clears attempts and protected hidden DOM on authorization changes',async()=>{
 const text=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');const declaration=text.match(/const localApprovalContext=\(\)=>[^\n]+;/)?.[0];assert.ok(declaration);const caps={};
 const context=vm.runInNewContext(declaration+'\nlocalApprovalContext',{localApprovalRequestActor:()=> 'admin-a',state:{roleDemo:'Admin'},staffAuthSession:{snapshot:{selectedAgency:{agencyId:id}}},DEMO_AGENCY_ID:id,localApprovals:{reviewerMode:false},localApiCapabilityDecision:key=>caps[key]??true,localActiveAccessPolicy:{taskScope:'agency_wide',clientScope:'agency_wide'}});
 const before=context();caps['automations.manage']=false;const after=context();assert.notEqual(before,after);const state={context:before,replacementState:{attempts:{[id]:makeAttempt()}}};synchronizeApprovalAgencyContext(state,null,after);assert.equal(state.replacementState,null);
 assert.match(text,/function refreshActiveApprovalWorkspaceAfterCapabilities\(\)\{\s+synchronizeLocalApprovalReplacementContext\(\)/);assert.match(text,/previous!==context\)document.querySelector\('#approvals \.local-api-approvals-panel'\)\?\.replaceChildren\(\)/);
});

test('actual legacy click dispatcher leaves replacement controls to their own handler without a simulated storage mutation',async()=>{
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');const registration=html.split('\n').find(line=>line.startsWith("document.addEventListener('click',e=>"));assert.ok(registration);
 let listener;class Element {matches(selector){return selector==='[data-approval-replacement-tools]'}}
 const button={hasAttribute:()=>false,dataset:{},closest:()=>null};
 const target={closest:selector=>selector==='button'?button:null};
 vm.runInNewContext(registration,{document:{addEventListener:(_type,handler)=>listener=handler,body:{classList:{contains:()=>false}}},window:{matchMedia:()=>({matches:false})},Element});
 assert.doesNotThrow(()=>listener({target,composedPath:()=>[button,new Element()]}));
});

test('Claim replacement recovery binds the root Claim even for a matching Task and lineage',async()=>{
 const claim={...old,claimId:clientId,taskSource:{...source,parentType:'claim'}};
 assert.equal(canReplaceApprovalSource(claim,{hasCapability:c=>c!=='claims.read'}),false);
 const attempt=makeAttempt(claim);assert.equal(attempt.claimId,clientId);
 const wrong={...claim,claimId:id};let posts=0;
 const result=await executeApprovalSourceReplacement({attempt,hasCapability:allow,request:async(url,init={})=>{if(init.method==='POST')posts++;return {status:200,body:wrong}}});
 assert.equal(result.kind,'uncertain');assert.equal(posts,0);
});
