import test from 'node:test';import assert from 'node:assert/strict';
import {agencyCommandSetup} from './agency-calendar-command-test-fixture.js';
import {calDeferred} from './staff-agency-calendar-test-fixture.js';
for(const action of ['edit','complete','cancel'])test('global Calendar '+action+' has review before any nonce and one confirmed dispatch',async()=>{
 const f=await agencyCommandSetup();await f.review(action);assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>['lookup','edit','complete','cancel'].includes(v[0])),false);f.controller.draft('tasks',{q:'Unsent Task filter'});const taskCalls=f.f.calls.filter(v=>v[0]==='tasks').length;
 assert.equal(await f.controller.commands.confirm(),true);assert.equal(f.wire.filter(v=>v[0]===action).length,1);assert.equal(f.record.version,2);assert.equal(f.map.size,0);assert.equal(f.controller.commands.view().message,'committed');assert.equal(f.controller.view().lanes.tasks.draft.q,'Unsent Task filter');assert.equal(f.f.calls.filter(v=>v[0]==='tasks').length,taskCalls);
});
test('Calendar unchanged edit preserves microseconds by omitting interval fields',async()=>{
 const f=await agencyCommandSetup();await f.review('edit');f.controller.commands.edit();f.controller.commands.draft({title:'Synthetic renamed'});await f.controller.commands.prepare();await f.controller.commands.confirm();const payload=f.wire.find(v=>v[0]==='edit')[4];assert.equal(Object.hasOwn(payload,'startsAt'),false);assert.equal(Object.hasOwn(payload,'endsAt'),false);assert.equal(f.record.startsAt,'2026-10-31T04:00:00.654321Z');
});
test('Calendar one edited civil endpoint preserves the other precise original instant',async()=>{
 const f=await agencyCommandSetup();await f.controller.commands.begin('edit',f.record);f.controller.commands.draft({endsAt:'2026-10-31T02:00'});assert.equal(await f.controller.commands.prepare(),true);const value=f.controller.commands.view().review.fields;assert.equal(value.startsAt,'2026-10-31T04:00:00.654321Z');assert.equal(value.endsAt,'2026-10-31T06:00:00.000Z');
});
for(const action of ['edit','complete','cancel'])test('Calendar '+action+' lost ack keeps opaque nonce and reload recovery never resends',async()=>{
 const f=await agencyCommandSetup();await f.review(action);f.hooks.write=()=>{throw Object.assign(Error('Synthetic ack lost'),{status:502})};assert.equal(await f.controller.commands.confirm(),false);assert.equal(f.controller.commands.view().pending,true);assert.equal(f.controller.commands.view().review,null);assert.equal(f.controller.commands.view().draft,null);assert.equal(f.map.size,1);const raw=[...f.map.values()][0];for(const value of ['title','description','location','T2094'])assert.ok(!raw.includes(value));f.controller.dispose();const fresh=f.newController();await fresh.verify();assert.equal(await fresh.commands.recover(),true);assert.equal(f.map.size,0);assert.equal(f.wire.filter(v=>v[0]===action).length,1);assert.equal(f.record.version,2);
});
test('Calendar storage denied reserves nonce in memory; restoring storage cannot mint another command',async()=>{
 const f=await agencyCommandSetup();await f.review();const set=f.store.setItem;f.store.setItem=()=>{throw Error('Synthetic quota')};await f.controller.commands.confirm();assert.equal(f.controller.commands.view().pending,true);assert.equal(f.controller.commands.view().canBegin,false);assert.equal(f.wire.some(v=>v[0]==='complete'),false);f.store.setItem=set;assert.equal(await f.controller.commands.recover(),false);const original=JSON.parse([...f.map.values()][0]).key;assert.equal(f.controller.commands.view().message,'unknown');assert.equal(await f.controller.commands.recover({cancel:true}),true);assert.ok(f.wire.filter(v=>v[0]==='lookup'||v[0]==='fence').every(v=>v[4]===original));assert.equal(f.record.version,1);
});
test('Calendar external marker loss after an applied command restores only its original nonce for lookup',async()=>{
 const f=await agencyCommandSetup(),held=calDeferred(),entered=calDeferred();await f.review();f.hooks.write=async row=>{entered.resolve();await held.promise;return row};const run=f.controller.commands.confirm();await entered.promise;const key=JSON.parse([...f.map.values()][0]).key;f.map.clear();held.resolve();assert.equal(await run,false);assert.equal(f.controller.commands.view().pending,true);assert.equal(f.controller.commands.view().canBegin,false);assert.equal(await f.controller.commands.recover(),true);assert.ok(f.wire.filter(v=>v[0]==='lookup').every(v=>v[4]===key));assert.equal(f.record.version,2);
});
test('Calendar replaced journal marker blocks explicit recovery without deleting replacement',async()=>{
 const f=await agencyCommandSetup();await f.review();f.hooks.write=()=>{throw Error('Synthetic lost')};await f.controller.commands.confirm();const key=[...f.map.keys()][0],marker=JSON.parse(f.map.get(key));f.map.set(key,JSON.stringify({...marker,key:crypto.randomUUID()}));assert.equal(await f.controller.commands.recover(),false);assert.equal(f.map.size,1);assert.equal(f.controller.commands.view().storageError,true);
});
for(const phase of ['before-review','after-review'])test('Calendar new event version '+phase+' cannot be overwritten',async()=>{
 const f=await agencyCommandSetup(),old=f.record;if(phase==='after-review')await f.review();f.record={...old,version:2};if(phase==='before-review')assert.equal(await f.controller.commands.begin('complete',old),false);else assert.equal(await f.controller.commands.confirm(),false);assert.equal(f.map.size,0);assert.equal(f.wire.some(v=>v[0]==='complete'),false);assert.equal(f.controller.commands.view().error,'changed');
});
test('Calendar current permission loss redacts review without nonce; raw restoration requires verify',async()=>{
 const f=await agencyCommandSetup();await f.review();f.f.snapshot={...f.f.snapshot,capabilities:['calendar.read','tasks.read']};assert.equal(await f.controller.commands.confirm(),false);assert.equal(f.map.size,0);assert.equal(f.controller.commands.view().review,null);f.f.snapshot={...f.f.snapshot,capabilities:['calendar.read','calendar.write','tasks.read']};assert.equal(await f.controller.commands.begin('complete',f.record),false);await f.controller.verify();assert.equal(await f.controller.commands.begin('complete',f.record),true);
});
test('Calendar civil revision change rejects a reviewed edit before nonce or write',async()=>{
 const f=await agencyCommandSetup();await f.review('edit');f.f.civil={timeZone:'UTC',settingsVersion:2};assert.equal(await f.controller.commands.confirm(),false);assert.equal(f.controller.view().message,'zoneChanged');assert.equal(f.map.size,0);assert.equal(f.controller.commands.view().review,null);
});
test('Calendar creation draft and command review mutually exclude each other',async()=>{
 const f=await agencyCommandSetup();assert.equal(f.controller.creation.begin(),true);assert.equal(await f.controller.commands.begin('complete',f.record),false);f.controller.creation.dismiss();await f.review();assert.equal(f.controller.creation.begin(),false);f.controller.commands.dismiss();assert.equal(f.controller.creation.begin(),true);
});
test('Calendar invalid edits cannot advance review or allocate nonce',async()=>{
 const f=await agencyCommandSetup();await f.controller.commands.begin('edit',f.record);f.controller.commands.draft({title:''});assert.equal(await f.controller.commands.prepare(),false);assert.equal(f.controller.commands.view().error,'invalid');assert.equal(f.map.size,0);
});
test('Calendar read-only authority can resolve a committed marker but cannot fence',async()=>{
 const f=await agencyCommandSetup();await f.review();f.hooks.write=()=>{throw Error('Synthetic lost')};await f.controller.commands.confirm();f.f.snapshot={...f.f.snapshot,capabilities:['calendar.read','tasks.read']};await f.controller.verify();assert.equal(f.controller.commands.view().canFence,false);assert.equal(await f.controller.commands.recover(),true);assert.equal(f.map.size,0);
});
test('Calendar legacy recovery retains marker without replay or guessed source payload',async()=>{
 const f=await agencyCommandSetup();await f.review();f.hooks.write=()=>{throw Error('Synthetic lost')};await f.controller.commands.confirm();const key=JSON.parse([...f.map.values()][0]).key;f.outcomes.set(key,'legacy');assert.equal(await f.controller.commands.recover(),false);assert.equal(f.controller.commands.view().message,'legacy');assert.equal(f.map.size,1);assert.equal(f.wire.filter(v=>v[0]==='complete').length,1);
});

test('a new reviewed command never inherits a previous committed message',async()=>{
 const f=await agencyCommandSetup();await f.review();await f.controller.commands.confirm();f.record={...f.record,status:'scheduled'};assert.equal(await f.controller.commands.begin('cancel',f.record),true);assert.equal(f.controller.commands.view().message,'');assert.ok(f.controller.commands.view().review);assert.equal(f.map.size,0);
});
