import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {createCalendarCommandJournal} from '../../src/calendar-command-journal.js';
import {createCalendarCommandRecovery} from '../../src/calendar-command-recovery.js';
async function setup(t,kind='update'){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['adjuster-a'],eventId=randomUUID();h.setActor(actor);
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['calendar.read','calendar.write'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[h.agency]);
 await admin.query("INSERT INTO calendar_events(id,agency_id,title,event_type,starts_at,ends_at,created_by,assignee_membership_id) VALUES($1,$2,'T2098 Synthetic recovery','reminder','2026-11-16T12:00:00Z','2026-11-16T13:00:00Z',$3,$4)",[eventId,h.agency,actor.id,actor.membershipId]);
 const origin=await h.app.listen({host:'127.0.0.1',port:0}),wire=[],map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),key:i=>[...map.keys()][i]??null,get length(){return map.size}};
 const auth={mode:'workspace-unavailable',selectedAgency:{agencyId:h.agency,membershipId:actor.membershipId,role:'adjuster'}},options={getContext:()=>auth,getStorage:()=>storage,isCurrent:()=>true},journal=createCalendarCommandJournal(options),marker=journal.retain({eventId,claimId:null,kind,version:1,key:randomUUID(),digest:'a'.repeat(64)});
 let lose=false,read=true,write=true;const client=createStaffClaimsWorkspace({agencyId:h.agency,fetchImpl:async(path,opts={})=>{wire.push({path,method:opts.method??'GET'});const response=await fetch(new URL(path,origin),opts);if(lose&&['PATCH','DELETE'].includes(opts.method)){assert.equal(response.status,200);await response.arrayBuffer();throw Error('Synthetic lost acknowledgement after real commit')}return response}});
 const resolved=[],recoveryOptions={...options,client,current:()=>true,canRead:()=>read,canWrite:()=>write,captureAuthority:()=>({auth}),checkAuthority:async(proof,{write:w})=>proof.auth===auth&&read&&(!w||write),onResolved:async row=>resolved.push(row)};
 const facts=async()=>{const result={};for(const table of ['calendar_events','calendar_event_write_intents','audit_events','idempotency_records'])result[table]=(await admin.query('SELECT to_jsonb(t) row FROM '+table+' t WHERE agency_id=$1 ORDER BY to_jsonb(t)::text',[h.agency])).rows;return result};
 return{h,eventId,client,journal,marker,map,wire,resolved,recoveryOptions,facts,loseAck(){lose=true},readonly(){write=false},async execute(){return kind==='cancel'?client.cancelCalendarEvent(null,eventId,1,marker.key):client.completeCalendarReminder(null,eventId,1,marker.key)}};
}
for(const kind of ['update','cancel'])test('Calendar '+kind+' journal reload recovers a real lost acknowledgement with GETs only',async t=>{
 const f=await setup(t,kind);f.loseAck();await assert.rejects(f.execute);await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[f.h.agency]);
 const before=await f.facts(),reloaded=createCalendarCommandRecovery(f.recoveryOptions);assert.equal(reloaded.view().pending,true);assert.equal(await reloaded.recover(),true);assert.equal(f.map.size,0);assert.equal(f.resolved[0].version,2);assert.deepEqual(await f.facts(),before);assert.equal(f.wire.filter(v=>['PATCH','DELETE'].includes(v.method)).length,1);assert.equal(f.wire.filter(v=>v.method==='GET').length,2);
});
test('Calendar unknown recovery retains journal and explicit fence blocks the real late original',async t=>{
 const f=await setup(t),recovery=createCalendarCommandRecovery(f.recoveryOptions),before=await f.facts();assert.equal(await recovery.recover(),false);assert.equal(recovery.view().message,'unknown');assert.deepEqual(await f.facts(),before);assert.equal(f.map.size,1);assert.equal(await recovery.recover({cancel:true}),true);assert.equal(recovery.view().message,'cancelled');await assert.rejects(f.execute,{status:409});const after=await f.facts();assert.deepEqual(after.calendar_events,before.calendar_events);assert.equal(after.calendar_event_write_intents[0].row.state,'cancelled');assert.equal(after.idempotency_records.length,0);assert.equal(f.resolved.length,0);
});
test('Calendar legacy journal recovery neither promotes nor replays a real legacy snapshot',async t=>{
 const f=await setup(t);await f.execute();await admin.query('DELETE FROM calendar_event_write_intents WHERE agency_id=$1',[f.h.agency]);const before=await f.facts(),recovery=createCalendarCommandRecovery(f.recoveryOptions);assert.equal(await recovery.recover(),false);assert.equal(recovery.view().message,'legacy');assert.equal(await recovery.recover({cancel:true}),false);assert.deepEqual(await f.facts(),before);assert.equal(f.map.size,1);assert.equal(f.wire.filter(v=>v.method==='PATCH').length,1);
});
test('Calendar committed recovery reads a later current event without treating original status as current',async t=>{
 const f=await setup(t);await f.execute();await admin.query("UPDATE calendar_events SET status='scheduled',version=version+1 WHERE agency_id=$1 AND id=$2",[f.h.agency,f.eventId]);await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['calendar.read'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);f.readonly();const before=await f.facts(),recovery=createCalendarCommandRecovery(f.recoveryOptions);assert.equal(recovery.view().canFence,false);assert.equal(await recovery.recover(),true);assert.equal(f.resolved[0].version,3);assert.equal(f.resolved[0].status,'scheduled');assert.deepEqual(await f.facts(),before);
});
test('Calendar current backend denial preserves journal even if local capabilities have not refreshed',async t=>{
 const f=await setup(t);await f.execute();await admin.query("UPDATE agency_role_capabilities SET capabilities='{}',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.h.agency]);const before=await f.facts(),recovery=createCalendarCommandRecovery(f.recoveryOptions);assert.equal(await recovery.recover(),false);assert.equal(f.map.size,1);assert.equal(f.resolved.length,0);assert.deepEqual(await f.facts(),before);
});
