import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {createStaffAutomationScheduleController} from './staff-automation-schedule-controller.js';
import {createStaffAutomationScheduleJournal} from './staff-automation-schedule-journal.js';
function fixture(){const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},auth={mode:'workspace-unavailable',selectedAgency:{agencyId:randomUUID(),membershipId:randomUUID(),role:'agency_admin'}},row={id:randomUUID(),ruleId:randomUUID(),ruleName:'PRIVATE synthetic',ruleVersion:1,status:'queued',canCancel:true,expiresAt:'2099-01-01T00:00:00Z',approvalId:null};let current=true,capabilities=['automations.manage'],cut=false,denied=0,hold=null,pages=null;const writes=[],reads=[];
 const client={async readCapabilitiesSnapshot(){if(hold){const fn=hold;hold=null;await fn();}return{role:auth.selectedAgency.role,capabilities};},automationSchedules(){return{async list(input){reads.push(input);return pages?pages(input):{items:[{...row}],nextCursor:null};},async events(){return{items:[],nextCursor:null};},async metrics(){return{queued:1};},async cancel(command){writes.push(command);if(cut){cut=false;throw Object.assign(Error('ACK'),{status:503});}row.status='cancelled';return{id:row.id,status:'cancelled',terminalReason:'creator_cancelled'};}}}};
 const options={client,getContext:()=>auth,getStorage:()=>storage,isActive:()=>current,onDenied:()=>denied++};return{map,storage,auth,row,writes,reads,options,make:()=>createStaffAutomationScheduleController(options),set cut(v){cut=v},set current(v){current=v},set capabilities(v){capabilities=v},set hold(v){hold=v},set pages(v){pages=v},get denied(){return denied}};
}
test('Schedule cancellation journal pins storage context and role, retains only five fields and uses readback and CAS',()=>{
 const h=fixture(),j=createStaffAutomationScheduleJournal(h.options),marker=j.retain({key:randomUUID(),actionId:h.row.id});assert.deepEqual(Object.keys(marker).sort(),['v','key','actionId','role','createdAt'].sort());assert.doesNotMatch([...h.map.values()].join(),/PRIVATE|ruleName|source|eventData/);assert.ok(j.matches(marker));assert.throws(()=>j.retain({key:randomUUID(),actionId:h.row.id}));
 const s=j.scope();h.map.set(s.storageKey,JSON.stringify({...marker,key:randomUUID()}));assert.throws(()=>j.retire(marker));h.map.set(s.storageKey,JSON.stringify(marker));h.auth.selectedAgency.role='assistant';assert.ok(j.read().error);h.auth.selectedAgency.role='agency_admin';j.retire(marker);assert.equal(h.map.size,0);
 const broken=createStaffAutomationScheduleJournal({...h.options,getStorage:()=>({getItem:()=>null,setItem(){},removeItem(){}})});assert.throws(()=>broken.retain({key:randomUUID(),actionId:h.row.id}));
});
test('Schedule controller captures original cancellation, retries same branded command and removes marker only after verified ACK',async()=>{
 const h=fixture(),c=h.make();await c.load();h.cut=true;assert.equal(await c.cancel(h.row.id),false);assert.equal(c.snapshot().canRetry,true);assert.equal(h.map.size,1);assert.equal(await c.recover('retry'),true);assert.equal(h.writes[0],h.writes[1]);assert.equal(h.map.size,0);assert.equal(c.snapshot().selected.status,'cancelled');assert.equal(c.eligible(c.snapshot().selected),false);c.dispose();
});
test('Schedule reload only reads current state, preserves marker and explicit forgetting neither cancels nor confirms nonce',async()=>{
 const h=fixture();let c=h.make();await c.load();h.cut=true;await c.cancel(h.row.id);c.dispose();c=h.make();assert.equal(c.snapshot().canRetry,false);assert.equal(await c.recover('retry'),true);assert.equal(h.writes.length,1);assert.equal(c.snapshot().message,'current');assert.equal(h.map.size,1);assert.equal(c.forget(),true);assert.equal(h.map.size,0);assert.equal(h.row.status,'queued');assert.equal(h.writes.length,1);c.dispose();
});
test('Schedule cancellation rechecks current source eligibility before dispatch and ownership is not terminal eligibility',async()=>{
 const h=fixture(),c=h.make();await c.load();h.row.status='leased';assert.equal(await c.cancel(h.row.id),false);assert.equal(h.writes.length,0);assert.equal(h.map.size,0);assert.equal(c.snapshot().message,'changed');h.row.status='queued';h.row.canCancel=false;await c.load();assert.equal(await c.cancel(h.row.id),false);assert.equal(h.writes.length,0);c.dispose();
});
test('Schedule source disappearance redacts selected data and a deterministic rejection blocks retry without removing marker',async()=>{
 const h=fixture(),c=h.make();await c.load();h.cut=true;await c.cancel(h.row.id);h.pages=()=>({items:[],nextCursor:null});assert.equal(await c.recover('retry'),false);assert.equal(c.snapshot().selected,null);assert.deepEqual(c.snapshot().items,[]);assert.equal(c.snapshot().canRetry,false);assert.equal(h.map.size,1);assert.equal(h.writes.length,1);assert.equal(await c.recover(),false);assert.equal(c.snapshot().message,'unavailable');c.dispose();
});
test('Schedule current capability loss redacts private state and RAM but retains unresolved marker',async()=>{
 const h=fixture(),c=h.make();await c.load();h.cut=true;await c.cancel(h.row.id);h.capabilities=[];assert.equal(await c.recover(),false);assert.equal(h.denied,1);assert.equal(c.snapshot().items.length,0);assert.equal(c.snapshot().canRetry,false);assert.equal(h.map.size,1);c.dispose();
});
test('Schedule partial capability revocation invalidates the whole cached feed and RAM even while manage remains',async()=>{
 const h=fixture();h.capabilities=['automations.manage','tasks.write'];const c=h.make();await c.load();h.cut=true;await c.cancel(h.row.id);assert.equal(c.snapshot().canRetry,true);h.capabilities=['automations.manage'];await c.metrics();assert.equal(c.snapshot().items.length,0);assert.equal(c.snapshot().selected,null);assert.equal(c.snapshot().canRetry,false);assert.equal(h.map.size,1);assert.equal(h.denied,0);assert.equal(h.writes.length,1);c.dispose();
});
test('Schedule disposal suppresses late reads and new requests, and rejects repeated pages atomically',async()=>{
 const h=fixture(),c=h.make();let release,entered;const ready=new Promise(r=>entered=r),pending=new Promise(r=>release=r);h.hold=async()=>{entered();await pending;};const run=c.load();await ready;c.dispose();release();assert.equal(await run,false);assert.equal(h.reads.length,0);await c.metrics();await c.open(h.row.id);assert.equal(h.reads.length,0);
 const x=fixture(),v=x.make();x.pages=()=>({items:[{...x.row}],nextCursor:'next'});await v.load();assert.equal(await v.load({append:true}),false);assert.equal(v.snapshot().items.length,1);assert.equal(v.snapshot().error,'failed');v.dispose();
});
