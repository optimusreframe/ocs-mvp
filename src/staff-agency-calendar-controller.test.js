import test from 'node:test';import assert from 'node:assert/strict';
import {calendarSetup,calendarEvent,calId,calOther,calDeferred,calWait} from './staff-agency-calendar-test-fixture.js';
test('Calendar binds session agency membership and role before/after lazy reads without Client profile dependency',async()=>{
 const h=calendarSetup(),c=h.create();await c.verify();const s=c.view();assert.equal(s.verified,true);assert.equal(s.anchor,'2026-10-31');assert.deepEqual(s.range,{from:'2026-10-01',to:'2026-11-01'});assert.equal(s.lanes.events.page.items.length,1);assert.ok(!h.calls.some(x=>x[0]==='profile'));h.auth={...h.auth};assert.equal(c.view().lanes.events.page,null);assert.equal(c.view().message,'context');await c.verify();assert.equal(c.view().verified,false);
});
for(const cap of['calendar.read','tasks.read'])test('Calendar independently reads only '+cap+' lanes and keeps unknown distinct from denied',async()=>{
 const h=calendarSetup({caps:[cap]}),c=h.create();await c.verify();assert.equal(c.view().lanes.events.allowed,cap==='calendar.read');assert.equal(c.view().lanes.tasks.allowed,cap==='tasks.read');assert.equal(h.calls.some(x=>x[0]==='tasks'),cap==='tasks.read');assert.equal(h.calls.some(x=>x[0]==='events'),cap==='calendar.read');
});
test('Calendar opens an exact event by ID, selects its agency-local day and fences stale open after operator navigation',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create(),claimId='c1111111-1111-4111-8111-111111111111',event=calendarEvent({claimId,startsAt:'2026-12-01T18:00:00Z',endsAt:'2026-12-01T19:00:00Z'});h.hooks.event=async id=>{assert.equal(id,calId);return event};await c.verify();const loading=calDeferred();h.hooks.events=async query=>query.from==='2026-12-01'?loading.promise:{items:[calendarEvent({startsAt:query.from+'T12:00:00Z',endsAt:query.from+'T13:00:00Z'})],nextCursor:null};const opened=c.openExact(calId,claimId);await calWait(()=>h.calls.some(x=>x[0]==='events'&&x[1].from==='2026-12-01'));assert.equal(await c.date('2026-11-10','day'),true);loading.resolve({items:[event],nextCursor:null});assert.equal(await opened,false);assert.equal(c.view().range.from,'2026-11-10');assert.equal(c.view().detail,null);
 h.hooks.events=async()=>({items:[event],nextCursor:null});assert.equal(await c.openExact(calId,'d1111111-1111-4111-8111-111111111111'),false);assert.equal(c.view().detail,null);assert.equal(c.view().detailError,'changed');c.dispose();
});
test('Calendar exact event handoff aligns layout and period to day and yields to a later manual layout',async()=>{
 const claimId='c1111111-1111-4111-8111-111111111111',event=calendarEvent({claimId,startsAt:'2026-10-31T15:00:00Z',endsAt:'2026-10-31T16:00:00Z'});
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();h.hooks.event=async()=>event;h.hooks.events=async()=>({items:[event],nextCursor:null});
 await c.verify();assert.equal(await c.openExact(calId,claimId),true);
 assert.equal(c.view().layout,'day');assert.equal(c.view().period,'day');
 assert.deepEqual(c.view().range,{from:'2026-10-31',to:'2026-11-01'});assert.equal(c.view().detail.record.id,calId);
 c.dispose();

 const next=calendarSetup({caps:['calendar.read']}),controller=next.create(),held=calDeferred();
 next.hooks.event=async()=>event;next.hooks.events=async query=>query.from==='2026-10-31'?held.promise:{items:[event],nextCursor:null};
 await controller.verify();const opening=controller.openExact(calId,claimId);
 await calWait(()=>next.calls.some(call=>call[0]==='events'&&call[1].from==='2026-10-31'));
 assert.equal(controller.view().layout,'day');assert.equal(controller.view().period,'day');
 assert.equal(await controller.layout('week'),true);assert.equal(controller.view().layout,'week');assert.equal(controller.view().period,'week');
 const selectedRange=controller.view().range;assert.notEqual(selectedRange.from,'2026-10-31');
 held.resolve({items:[event],nextCursor:null});assert.equal(await opening,false);
 assert.equal(controller.view().layout,'week');assert.equal(controller.view().period,'week');assert.equal(controller.view().detail,null);
 controller.dispose();
});
test('Calendar matches civil context before/after page and rejects same-zone ABA revision before adoption',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();await c.verify();h.hooks.events=async()=>{h.civil={...h.civil,settingsVersion:3};return{items:[calendarEvent()],nextCursor:null}};await c.load('events');assert.equal(c.view().message,'zoneChanged');assert.equal(c.view().verified,false);assert.equal(c.view().lanes.events.page,null);assert.equal(c.view().lanes.reminders.page,null);
});
test('Calendar loses one permission without retiring the other, never regrants from a later raw snapshot until explicit verify',async()=>{
 const h=calendarSetup(),c=h.create();await c.verify();c.draft('events',{q:'PRIVATE unsent'});const tasks=c.view().lanes.tasks.page;h.snapshot={...h.snapshot,capabilities:['tasks.read']};await c.load('tasks');assert.equal(c.view().lanes.events.page,null);assert.equal(c.view().lanes.events.draft.q,'');assert.ok(c.view().lanes.tasks.page);h.snapshot={...h.snapshot,capabilities:['tasks.read','calendar.read']};await c.load('tasks');assert.equal(c.view().lanes.events.allowed,false);await c.verify();assert.equal(c.view().lanes.events.allowed,true);assert.ok(tasks);
});
test('Calendar policy revision change clears all authorized projections even when permissions and policy values restore',async()=>{
 const h=calendarSetup(),c=h.create();await c.verify();h.snapshot.accessPolicyVersion=2;await c.load('events');assert.equal(c.view().message,'changed');assert.equal(c.view().lanes.tasks.page,null);assert.equal(c.view().verified,false);
});
test('Calendar preserves unsent search and month draft during unrelated lane completion; month changes leave backlog cutoff intact',async()=>{
 const h=calendarSetup(),c=h.create();await c.verify();c.draft('events',{q:'  PRIVATE draft  '});c.monthDraft('2027-03');await c.load('tasks');assert.equal(c.view().lanes.events.draft.q,'  PRIVATE draft  ');assert.equal(c.view().monthDraft,'2027-03');const backlog=c.view().lanes.reminders.page,reads=h.calls.filter(x=>x[0]==='reminders').length;await c.month('2026-11');assert.equal(c.view().lanes.reminders.page,backlog);assert.equal(h.calls.filter(x=>x[0]==='reminders').length,reads);
});
test('Calendar late range and context responses cannot overwrite replacement range, refreshed owner or disposed state',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();await c.verify();const d=calDeferred();h.hooks.events=()=>d.promise;const old=c.load('events');await calWait(()=>h.calls.filter(x=>x[0]==='events').length===2);h.hooks.events=async q=>({items:[calendarEvent({id:calOther,startsAt:q.from+'T12:00:00Z',endsAt:q.from+'T13:00:00Z'})],nextCursor:null});await c.month('2026-12');d.resolve({items:[calendarEvent()],nextCursor:null});await old;assert.equal(c.view().lanes.events.page.items[0].id,calOther);c.dispose();assert.equal(c.view().lanes.events.page,null);
});
test('Calendar pagination preserves original reminder cutoff and rejects duplicates or repeated cursors',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();h.hooks.reminders=async()=>({items:[calendarEvent({eventType:'reminder'})],nextCursor:'next',asOf:'2026-11-15T12:00:00.000000Z'});await c.verify();let query;h.hooks.reminders=async q=>{query=q;return{items:[calendarEvent({id:calOther,eventType:'reminder'})],nextCursor:null,asOf:q.asOf}};await c.more('reminders');assert.equal(query.asOf,'2026-11-15T12:00:00.000000Z');assert.equal(c.view().lanes.reminders.page.items.length,2);h.hooks.events=async()=>({items:[calendarEvent()],nextCursor:'cycle'});await c.load('events');await c.more('events');assert.equal(c.view().lanes.events.page,null);assert.equal(c.view().lanes.events.error,'changed');
});
test('Calendar denied refresh redacts event/detail; 500 keeps authorized pages on More and permits explicit retry',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();h.hooks.events=async()=>({items:[calendarEvent()],nextCursor:'next'});await c.verify();h.hooks.events=async()=>{throw Object.assign(Error(),{status:503})};await c.more('events');assert.equal(c.view().lanes.events.page.items.length,1);assert.equal(c.view().lanes.events.error,'readError');h.hooks.events=async()=>{throw Object.assign(Error(),{status:403})};await c.load('events');assert.equal(c.view().lanes.events.page,null);assert.equal(c.view().lanes.reminders.page,null);assert.equal(c.view().lanes.events.allowed,false);
});
test('Calendar source opening uses current exact version and readonly context; stale row and retired source never navigate',async()=>{
 const h=calendarSetup(),opened=[],c=h.create({onOpenTask:async(id,proof)=>{if(proof())opened.push(id)}});await c.verify();const e=c.view().lanes.events.page.items[0];await c.open('events',e);assert.equal(c.view().detail.record.id,calId);const task=c.view().lanes.tasks.page.items[0];await c.open('tasks',task);assert.deepEqual(opened,[calOther]);h.hooks.event=async()=>calendarEvent({version:2});await c.open('events',e);assert.equal(c.view().detail,null);assert.equal(c.view().detailError,'changed');assert.equal(c.view().lanes.events.page,null);
});
test('Calendar 401 retires all data before invoking auth inspection and issues no implicit retries',async()=>{
 const h=calendarSetup(),seen=[],c=h.create({onAuthError:()=>seen.push(c.view().lanes.tasks.page)});await c.verify();h.hooks.caps=async()=>{throw Object.assign(Error(),{status:401})};const before=h.calls.length;await c.load('events');assert.deepEqual(seen,[null]);assert.equal(c.view().verified,false);assert.equal(h.calls.length,before+1);
});
test('Calendar rejects an otherwise valid event outside requested agency civil month and inverted cross-page ordering',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();h.hooks.events=async()=>({items:[calendarEvent({startsAt:'2026-11-01T04:00:00Z'})],nextCursor:null});await c.verify();assert.equal(c.view().lanes.events.page,null);assert.equal(c.view().lanes.events.error,'changed');h.hooks.events=async()=>({items:[calendarEvent()],nextCursor:'next'});await c.load('events');h.hooks.events=async()=>({items:[calendarEvent({id:calOther,startsAt:'2026-10-30T04:00:00Z'})],nextCursor:null});await c.more('events');assert.equal(c.view().lanes.events.page,null);
});
test('Calendar read arrival after a replaced auth scope or source action cancellation cannot repopulate old private data',async()=>{
 const h=calendarSetup(),c=h.create();await c.verify();const d=calDeferred();h.hooks.event=()=>d.promise;const pending=c.open('events',c.view().lanes.events.page.items[0]);await calWait(()=>h.calls.some(x=>x[0]==='event'));h.auth.selectedAgency.membershipId=calOther;d.resolve(calendarEvent());await pending;assert.equal(c.view().detail,null);assert.equal(c.view().message,'context');
});
test('Calendar completion of an obsolete month cannot clear the busy flag of the newer month request',async()=>{
 const h=calendarSetup({caps:['calendar.read']}),c=h.create();await c.verify();const first=calDeferred(),second=calDeferred();h.hooks.events=()=>first.promise;const old=c.load('events');await calWait(()=>h.calls.filter(x=>x[0]==='events').length===2);h.hooks.events=()=>second.promise;const next=c.month('2026-12');await calWait(()=>h.calls.filter(x=>x[0]==='events').length===3);first.resolve({items:[calendarEvent()],nextCursor:null});await old;assert.equal(c.view().lanes.events.busy,true);second.resolve({items:[calendarEvent({startsAt:'2026-12-01T12:00:00Z',endsAt:'2026-12-01T13:00:00Z'})],nextCursor:null});await next;assert.equal(c.view().lanes.events.busy,false);
});
