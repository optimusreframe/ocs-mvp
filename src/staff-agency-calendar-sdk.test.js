import test from 'node:test';import assert from 'node:assert/strict';
import {createStaffAgencyCalendarSdk} from './staff-agency-calendar-sdk.js';
import {createStaffClaimsWorkspace} from './staff-claims-workspace.js';
const id='a1111111-1111-4111-8111-111111111111',other='b1111111-1111-4111-8111-111111111111',agency='c1111111-1111-4111-8111-111111111111',at='2026-11-01T14:00:00.123456Z',end='2026-11-01T15:00:00.123456Z',range={from:'2026-11-01',to:'2026-12-01'};
const event=(patch={})=>({id,claimId:null,title:'Synthetic <b>literal</b>',description:'',eventType:'appointment',startsAt:at,endsAt:end,location:'',assigneeMembershipId:null,status:'scheduled',version:1,createdAt:at,updatedAt:at,...patch});
const task=(patch={})=>({id,claimId:null,clientId:null,title:'Synthetic Task',assigneeMembershipId:null,dueAt:at,priority:'normal',status:'open',checklistRequired:false,version:1,createdAt:at,...patch});
const page=items=>({items,nextCursor:null});
test('agency Calendar events/tasks are independent explicit bounded reads without claim filters, payload, mutation or directory fanout',async()=>{
 const paths=[],sdk=createStaffAgencyCalendarSdk({read:async p=>{paths.push(p);return page(p.includes('/tasks?')?[task()]:[event()])}});assert.deepEqual(Object.keys(sdk),['events','tasks','reminders','event','context']);assert.ok(Object.isFrozen(sdk));assert.equal((await sdk.events({...range,q:'  literal  ',status:'scheduled',eventType:'appointment'})).items.length,1);await sdk.tasks(range);assert.equal(paths.length,2);assert.equal(paths[0],'/v1/calendar/events?from=2026-11-01&to=2026-12-01&limit=25&q=literal&status=scheduled&eventType=appointment');assert.equal(paths[1],'/v1/calendar/tasks?from=2026-11-01&to=2026-12-01&limit=25');
});
test('Calendar lazy workspace factory reuses credentialed same-origin no-store redirect-error agency transport',async()=>{
 const wire=[],client=createStaffClaimsWorkspace({agencyId:agency,fetchImpl:async(path,options)=>{wire.push({path,...options});return new Response(JSON.stringify(page([event()])),{status:200,headers:{'content-type':'application/json'}})}});const sdk=await client.calendar();assert.equal(wire.length,0);await sdk.events(range);assert.equal(wire.length,1);assert.equal(wire[0].credentials,'same-origin');assert.equal(wire[0].cache,'no-store');assert.equal(wire[0].redirect,'error');assert.equal(wire[0].headers['x-ocs-agency-id'],agency);assert.ok(!wire[0].headers['x-ocs-demo-actor']);assert.ok(!wire[0].body);
});
test('real civil dates and closed queries reject bad ranges, privilege/scope injection, cursors and reminder/filter mixing before any GET',async()=>{
 let calls=0;const sdk=createStaffAgencyCalendarSdk({read:async()=>{calls++;return page([])}});
 for(const patch of[{from:'2026-02-30'},{from:'0000-01-01'},{to:'2026-11-01'},{from:'2026-12-02'},{actor:'admin-a'},{agencyId:agency},{claimId:id},{clientId:id},{limit:100},{q:'x'.repeat(101)},{cursor:''},{cursor:'x'.repeat(501)},{status:'deleted'},{eventType:'unknown'},{asOf:at}])await assert.rejects(sdk.events({...range,...patch}));
 await assert.rejects(sdk.tasks({...range,eventType:'reminder'}));await assert.rejects(sdk.reminders({...range}));await assert.rejects(sdk.reminders({cursor:'next'}));await assert.rejects(sdk.reminders({asOf:'2026-02-30T00:00:00.000000Z'}));let coercions=0;await assert.rejects(sdk.reminders({asOf:{toString(){coercions++;return '2026-11-02T00:00:00.000000Z'}}}));assert.equal(coercions,0);assert.equal(calls,0);
});
test('Calendar DTOs are copied deeply frozen literal closed records without privileged metadata',async()=>{
 const raw=event({claimId:other}),body=page([raw]),sdk=createStaffAgencyCalendarSdk({read:async()=>body}),dto=await sdk.events(range);raw.title='CHANGED';body.items.length=0;assert.equal(dto.items[0].title,'Synthetic <b>literal</b>');assert.ok(Object.isFrozen(dto)&&Object.isFrozen(dto.items)&&Object.isFrozen(dto.items[0]));assert.equal(dto.items[0].claimId,other);
});
test('event validation rejects unknown fields invalid dates identity status bounds and accessors without invoking getters',async()=>{
 for(const patch of[{id:'bad'},{claimId:'other'},{title:''},{title:'x'.repeat(201)},{description:'x'.repeat(2001)},{location:'x'.repeat(301)},{assigneeMembershipId:'bad'},{version:0},{status:'open'},{eventType:'sms'},{startsAt:'2026-02-30T00:00:00Z'},{startsAt:'2026-11-01T24:00:00Z'},{startsAt:'2026-11-01T14:00:00+01:00'},{endsAt:at},{createdAt:'invalid'},{updatedAt:'invalid'},{privateEmail:'PRIVATE'}])await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>page([event(patch)])}).events(range));
 let reads=0;const row=event();Object.defineProperty(row,'title',{enumerable:true,get(){reads++;return'PRIVATE'}});await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>page([row])}).events(range));assert.equal(reads,0);
});
test('Task calendar validates agency Claim and direct Client ownership without requiring an unrelated capability or owner directory',async()=>{
 for(const patch of[{claimId:null,clientId:null},{claimId:id,clientId:null},{claimId:null,clientId:other}]){const dto=await createStaffAgencyCalendarSdk({read:async()=>page([task(patch)])}).tasks(range);assert.equal(dto.items[0].claimId,patch.claimId)}
 for(const patch of[{claimId:id,clientId:other},{dueAt:null},{checklistRequired:'true'},{priority:'critical'},{assigneeReference:{email:'PRIVATE'}},{version:1.5},{createdAt:'bad'},{updatedAt:'bad'}])await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>page([task(patch)])}).tasks(range));
});
test('page validation rejects duplicates sparse arrays oversized pages stale cursor status mismatch and descending microseconds',async()=>{
 const bodies=[{...page([]),private:'x'},page([event(),event()]),page(new Array(1)),page(Array.from({length:26},(_,i)=>event({id:(i+1).toString(16).padStart(8,'0')+'-1111-4111-8111-111111111111'}))),{items:[],nextCursor:''},{items:[],nextCursor:'same'},page([event({status:'cancelled'})]),page([event({startsAt:'2026-11-01T14:00:00.123457Z'}),event({id:other,startsAt:'2026-11-01T14:00:00.123456Z'})])];
 for(const body of bodies)await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>body}).events({...range,status:'scheduled',cursor:'same'}));
 const dto=await createStaffAgencyCalendarSdk({read:async()=>page([event(),event({id:other,startsAt:'2026-11-01T14:00:00.123457Z'})])}).events(range);assert.equal(dto.items.length,2);
});
test('reminder backlog has original immutable cutoff across pagination and only scheduled due reminders',async()=>{
 const paths=[],cutoff='2026-11-02T00:00:00.000000Z',body={asOf:cutoff,items:[event({eventType:'reminder'})],nextCursor:'next'};const sdk=createStaffAgencyCalendarSdk({read:async p=>{paths.push(p);return body}});const dto=await sdk.reminders({q:' synthetic '});assert.equal(dto.asOf,cutoff);body.nextCursor=null;await sdk.reminders({q:'synthetic',cursor:'next',asOf:dto.asOf});assert.match(paths[1],/asOf=2026-11-02T00%3A00%3A00.000000Z/);assert.ok(Object.isFrozen(dto));
 for(const patch of[{asOf:at},{items:[event()]},{items:[event({eventType:'reminder',status:'completed'})]},{items:[event({eventType:'reminder',startsAt:'2026-11-03T00:00:00Z',endsAt:'2026-11-04T00:00:00Z'})]}])await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>({...body,...patch})}).reminders({asOf:cutoff}));
});
test('event source enforces exact identity; errors preserve status and never replay or fan out',async()=>{
 let calls=0;const sdk=createStaffAgencyCalendarSdk({read:async()=>{calls++;return event()}});assert.equal((await sdk.event(id.toUpperCase())).id,id);await assert.rejects(sdk.event(other));assert.equal(calls,2);for(const status of[401,403,404,429,503]){let reads=0;const error=Object.assign(Error('synthetic'),{status});await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>{reads++;throw error}}).events(range),e=>e===error);assert.equal(reads,1)}
});
test('calendar response validation uses its original frozen query while caller changes filters and cutoff in flight',async()=>{
 let release;const pending=new Promise(resolve=>release=resolve),input={...range,status:'scheduled',cursor:'original'},sdk=createStaffAgencyCalendarSdk({read:()=>pending}),response=sdk.events(input);input.status='cancelled';input.cursor='returned';release({items:[event()],nextCursor:'returned'});assert.equal((await response).items[0].status,'scheduled');
 const cutoff='2026-11-02T00:00:00.000000Z',filter={asOf:cutoff};let resolve;const delayed=new Promise(r=>resolve=r),reminders=createStaffAgencyCalendarSdk({read:()=>delayed}).reminders(filter);filter.asOf='2026-11-03T00:00:00.000000Z';resolve({items:[event({eventType:'reminder'})],nextCursor:null,asOf:cutoff});assert.equal((await reminders).asOf,cutoff);
});

test('Calendar context is closed frozen current timezone metadata, lane-bound and rejects unsupported zones or malformed revisions',async()=>{
 const paths=[],raw={timeZone:'America/New_York',settingsVersion:3},sdk=createStaffAgencyCalendarSdk({read:async path=>{paths.push(path);return raw}}),context=await sdk.context('events');assert.ok(Object.isFrozen(context));raw.timeZone='UTC';assert.equal(context.timeZone,'America/New_York');await sdk.context('tasks');assert.deepEqual(paths,['/v1/calendar/events/context','/v1/calendar/tasks/context']);await assert.rejects(sdk.context('reminders'));assert.equal(paths.length,2);
 for(const body of[{timeZone:'Mars/Olympus',settingsVersion:1},{timeZone:'UTC',settingsVersion:0},{timeZone:'UTC',settingsVersion:1,companyProfile:{email:'PRIVATE'}},{timeZone:'UTC'},{timeZone:'UTC',settingsVersion:1.5}])await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>body}).context('events'));let reads=0;const accessor={settingsVersion:1};Object.defineProperty(accessor,'timeZone',{enumerable:true,get(){reads++;return'UTC'}});await assert.rejects(createStaffAgencyCalendarSdk({read:async()=>accessor}).context('tasks'));assert.equal(reads,0);
});
