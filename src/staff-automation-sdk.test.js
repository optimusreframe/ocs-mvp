import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStaffAutomationSdk,projectAutomationRule,projectAutomationPreview} from './staff-automation-sdk.js';
const agencyId=randomUUID(),ruleId=randomUUID(),actorId=randomUUID(),instant='2026-11-18T12:00:00.000Z';
const rule=()=>({id:ruleId,name:'Synthetic <b>literal</b>',trigger:'claim.created',conditions:[{field:'stage',operator:'eq',value:'intake'}],actions:[{type:'create_task_draft',title:'Synthetic task',priority:'normal',dueInDays:0}],status:'draft',version:1,createdBy:actorId,updatedBy:actorId,createdAt:instant,updatedAt:instant});
const history=(n=1)=>{const {id,updatedBy,updatedAt,...v}=rule();return{ruleId:id,...v,version:n};};
const run=()=>({id:randomUUID(),ruleId,ruleName:'Synthetic',ruleVersion:1,eventType:'claim.created',matched:true,reason:'conditions_met',proposalCount:1,createdAt:instant});
test('Staff automation rule projection delegates to domain, freezes nested values and rejects wrong scope/metadata',()=>{
 const r=rule(),out=projectAutomationRule(r,agencyId);r.conditions[0].value='changed';assert.equal(out.conditions[0].value,'intake');assert.ok(Object.isFrozen(out.actions[0]));assert.equal(out.name,'Synthetic <b>literal</b>');assert.ok(projectAutomationRule(history(),agencyId,{ruleId,history:true}));
 for(const mutate of [v=>v.agencyId=agencyId,v=>v.id='bad',v=>v.version=0,v=>v.status='enabled',v=>v.createdAt='2026-02-30T00:00:00Z',v=>v.actions[0].type='send_email',v=>v.conditions[0].field='customerSecret',v=>v.conditions[0].value=['not eq'],v=>v.actions[0].delayMinutes=10081]){const v=rule();mutate(v);assert.throws(()=>projectAutomationRule(v,agencyId));}
 assert.throws(()=>projectAutomationRule(rule(),agencyId,{ruleId:randomUUID()}));assert.throws(()=>projectAutomationRule(history(),agencyId,{ruleId:randomUUID(),history:true}));
});
test('Staff automation projection never invokes getters and rejects symbols, hidden values, sparse arrays and inherited objects',()=>{
 let invoked=0;for(const at of ['top','action','condition','array']){const v=rule();if(at==='top')Object.defineProperty(v,'name',{enumerable:true,get(){invoked++;return'bad'}});if(at==='action')Object.defineProperty(v.actions[0],'title',{enumerable:true,get(){invoked++;return'bad'}});if(at==='condition')Object.defineProperty(v.conditions[0],'value',{enumerable:true,get(){invoked++;return'bad'}});if(at==='array')Object.defineProperty(v.actions,'0',{enumerable:true,get(){invoked++;return{}}});assert.throws(()=>projectAutomationRule(v,agencyId));}assert.equal(invoked,0);
 for(const mutate of [v=>v[Symbol()]=1,v=>Object.defineProperty(v.actions[0],'hidden',{value:true}),v=>v.actions=new Array(1),v=>v.conditions=Object.assign([],{extra:1}),v=>Object.setPrototypeOf(v,{})]){const v=rule();mutate(v);assert.throws(()=>projectAutomationRule(v,agencyId));}
});
test('Staff automation reader binds filters/cursors/limit and history target and emits only GET ports',async()=>{
 const calls=[];let response={items:[rule()],nextCursor:'cursor-2'};const sdk=createStaffAutomationSdk({agencyId,read:async path=>{calls.push(path);return response;}});
 const first=await sdk.list({status:'draft',limit:1});assert.equal(first.nextCursor,'cursor-2');assert.equal(calls[0],'/v1/agency/automation-rules?limit=1&status=draft');response={items:[{...rule(),id:randomUUID()}],nextCursor:null};await sdk.list({status:'draft',cursor:first.nextCursor,limit:1});assert.match(calls[1],/cursor=cursor-2/);
 response=rule();assert.equal((await sdk.get(ruleId)).id,ruleId);response={items:[history(2),history(1)],nextCursor:null};assert.equal((await sdk.versions(ruleId)).items.length,2);assert.match(calls.at(-1),new RegExp(ruleId+'/versions'));
 response={items:[run()],nextCursor:null};await sdk.previews({ruleId});assert.match(calls.at(-1),new RegExp('ruleId='+ruleId));const n=calls.length;for(const q of [{status:'all'},{limit:101},{cursor:''},{limit:1.5},{unexpected:true}])await assert.rejects(sdk.list(q));await assert.rejects(sdk.versions('invalid'));await assert.rejects(sdk.versions(ruleId,{status:'draft'}));assert.equal(calls.length,n);
});
test('Staff automation reader rejects duplicate/mismatched/stalled pages and non-descending history',async()=>{
 let response;const sdk=createStaffAutomationSdk({agencyId,read:async()=>response});
 for(const p of [{items:[rule(),rule()],nextCursor:null},{items:[],nextCursor:'notempty'},{items:[rule()],nextCursor:'same'},{items:[rule()],nextCursor:null,extra:true},{items:[{...rule(),status:'active'}],nextCursor:null}]){response=p;await assert.rejects(sdk.list({status:'draft',cursor:'same'}));}
 for(const items of [[history(1),history(2)],[history(1),history(1)],[{...history(),ruleId:randomUUID()}]]){response={items,nextCursor:null};await assert.rejects(sdk.versions(ruleId));}
 response={items:[{...run(),ruleId:randomUUID()}],nextCursor:null};await assert.rejects(sdk.previews({ruleId}));
});
test('Staff automation preview projection is minimal and consistent and never admits event payload or execution claims',()=>{
 assert.ok(Object.isFrozen(projectAutomationPreview(run(),ruleId)));for(const mutate of [v=>v.ruleId=randomUUID(),v=>v.eventPayload={pii:true},v=>v.executionEnabled=true,v=>v.proposalCount=6,v=>v.matched=false,v=>v.createdAt='invalid',v=>v.reason='executed',v=>v.eventType='email.sent']){const v=run();mutate(v);assert.throws(()=>projectAutomationPreview(v,ruleId));}
 assert.ok(projectAutomationPreview({...run(),matched:false,reason:'rule_not_active',proposalCount:0},ruleId));assert.throws(()=>projectAutomationPreview({...run(),matched:false,reason:'rule_not_active',proposalCount:1},ruleId));
});
