import test from 'node:test';import assert from 'node:assert/strict';import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
const agencyId='11111111-1111-4111-8111-111111111111',claimId='61111111-1111-4111-8111-111111111111',eventId='93333333-3333-4333-8333-333333333333',key='synthetic-calendar-intent-key';
const event={id:eventId,claimId,title:'Synthetic recovered Calendar',description:'Synthetic private body',eventType:'appointment',startsAt:'2026-11-13T12:00:00.654321Z',endsAt:'2026-11-13T13:00:00.654321Z',location:'Synthetic location',assigneeMembershipId:null,status:'scheduled',version:3};
const json=(status,body)=>({ok:status<300,status,json:async()=>body});
for(const method of ['readCalendarCreationIntent','cancelCalendarCreationIntent'])for(const state of ['unknown','created','cancelled'])test(`Calendar SDK ${method} ${state} validates minimal result and request transport`,async()=>{
 const calls=[],body={claimId,state,eventId:state==='created'?eventId:null},client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url,options)=>{calls.push({url,options});return json(200,body)}});
 const result=await client[method](claimId,key);assert.deepEqual(result,body);assert.ok(Object.isFrozen(result));const {url,options}=calls[0],u=new URL(url,'https://synthetic.invalid');assert.equal(u.pathname,'/v1/calendar/creation-intent'+(method.startsWith('cancel')?'/cancel':''));assert.equal(u.search,method.startsWith('read')?'?claimId='+claimId:'');assert.ok(!url.includes(key));assert.equal(options.headers['idempotency-key'],key);assert.equal(options.headers['x-ocs-agency-id'],agencyId);assert.ok(!Object.hasOwn(options.headers,'x-ocs-demo-actor'));assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');if(method.startsWith('cancel')){assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{claimId});}else assert.equal(options.body,undefined);
});
for(const method of ['readCalendarCreationIntent','cancelCalendarCreationIntent'])test(`Calendar SDK ${method} refuses malformed input and output`,async()=>{
 let calls=0,body={claimId,state:'created',eventId};const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>{calls++;return json(200,body)}});
 for(const [claim,nonce]of [['bad',key],[claimId,null],[claimId,'short'],[claimId,'x'.repeat(129)]])await assert.rejects(()=>client[method](claim,nonce),TypeError);assert.equal(calls,0);
 for(const bad of [null,[],{...body,claimId:agencyId},{...body,eventId:null},{...body,state:'unknown'},{...body,state:'cancelled'},{...body,eventId:'bad'},{...body,state:'scheduled'},{...body,title:'Synthetic private body'},{claimId,state:'unknown'}]){body=bad;await assert.rejects(()=>client[method](claimId,key),/validación/);}
});
for(const status of [401,403,404,409,429,503])test(`Calendar SDK recovery preserves HTTP ${status} without fallback`,async()=>{
 const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async()=>json(status,{title:'Synthetic denied'})});for(const method of ['readCalendarCreationIntent','cancelCalendarCreationIntent'])await assert.rejects(()=>client[method](claimId,key),e=>e.status===status);
});
test('Calendar SDK reads current event under exact Claim and ID with minimized immutable projection',async()=>{
 let body={...event,createdBy:'Synthetic private actor',unreviewed:'Synthetic extra'},calls=0;const client=createStaffClaimsWorkspace({agencyId,fetchImpl:async(url)=>{calls++;assert.equal(url,'/v1/calendar/events/'+eventId);return json(200,body)}});
 const result=await client.readCalendarEvent(claimId,eventId);assert.ok(Object.isFrozen(result));assert.equal(result.version,3);assert.equal(result.startsAt,event.startsAt);assert.ok(!Object.hasOwn(result,'createdBy'));assert.ok(!Object.hasOwn(result,'unreviewed'));
 for(const bad of [{...event,id:agencyId},{...event,claimId:agencyId},{...event,version:0},{...event,status:'unknown'},null]){body=bad;await assert.rejects(()=>client.readCalendarEvent(claimId,eventId),/validación/);}
 const before=calls;await assert.rejects(()=>client.readCalendarEvent('bad',eventId),TypeError);await assert.rejects(()=>client.readCalendarEvent(claimId,'bad'),TypeError);assert.equal(calls,before);
});
