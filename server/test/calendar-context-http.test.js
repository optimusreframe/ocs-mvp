import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,admin} from './staff-shared-view-api-fixture.js';import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
async function setup(t,{caps=['calendar.read'],who='adjuster-a'}={}){
 const f=await fixture(t,{seedViews:false}),actor=f.actors[who];f.setActor(actor);if(actor.role!=='agency_admin')await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.agency,actor.role,caps]);
 await admin.query("UPDATE agencies SET time_zone='America/New_York' WHERE id=$1",[f.agency]);
 const origin=await f.app.listen({host:'127.0.0.1',port:0}),wire=[],client=createStaffClaimsWorkspace({agencyId:f.agency,fetchImpl:async(path,options={})=>{const response=await fetch(new URL(path,origin),options);wire.push({path,method:options.method??'GET',status:response.status,cache:response.headers.get('cache-control')});return response}}),sdk=await client.calendar();
 const facts=async()=>{const rows={};for(const table of['agencies','calendar_events','tasks','audit_events','idempotency_records'])rows[table]=(await admin.query('SELECT to_jsonb(t) row FROM '+table+' t WHERE '+(table==='agencies'?'id':'agency_id')+'=$1 ORDER BY to_jsonb(t)::text',[f.agency])).rows;return rows};
 return{...f,actor,origin,wire,client,sdk,facts};
}
async function locked(){for(let i=0;i<250;i++){const q=await admin.query("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND backend_type='client backend'");if(q.rows[0].n)return;await new Promise(r=>setTimeout(r,10))}throw Error('Synthetic queued context lock was not observed')}
test('Calendar-only context works without Client profile authority and never grants Task context',async t=>{
 const f=await setup(t),before=await f.facts(),row=await f.sdk.context('events');assert.deepEqual(Object.keys(row).sort(),['settingsVersion','timeZone']);assert.equal(row.timeZone,'America/New_York');assert.ok(Object.isFrozen(row));assert.deepEqual(await f.facts(),before);assert.equal(f.wire[0].cache,'private, no-store');await assert.rejects(f.client.readAgencyProfile(),e=>e.status===403);await assert.rejects(f.sdk.context('tasks'),e=>e.status===403);assert.ok(f.wire.every(q=>q.method==='GET'));
});
test('Task-only context works without Client or Calendar authority and follows its current read capability',async t=>{
 const f=await setup(t,{caps:['tasks.read']}),before=await f.facts();assert.equal((await f.sdk.context('tasks')).timeZone,'America/New_York');assert.deepEqual(await f.facts(),before);await assert.rejects(f.sdk.context('events'),e=>e.status===403);await assert.rejects(f.client.readAgencyProfile(),e=>e.status===403);await admin.query("UPDATE agency_role_capabilities SET capabilities='{}',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.agency]);await assert.rejects(f.sdk.context('tasks'),e=>e.status===403);
});
test('Calendar context is tenant-local, strict and contains no company profile or record metadata',async t=>{
 const f=await setup(t,{who:'admin-a'}),g=await setup(t,{who:'admin-a'});await admin.query("UPDATE agencies SET time_zone='UTC',settings_version=settings_version+1 WHERE id=$1",[g.agency]);const before=await f.facts();assert.equal((await f.sdk.context('events')).timeZone,'America/New_York');assert.equal((await g.sdk.context('events')).timeZone,'UTC');assert.deepEqual(await f.facts(),before);for(const lane of['events','tasks']){const r=await fetch(f.origin+'/v1/calendar/'+lane+'/context?actor=admin-b&agencyId='+g.agency);assert.equal(r.status,400)}
});
for(const lane of['events','tasks'])test('Calendar '+lane+' context rechecks a queued revoked capability instead of trusting request metadata',async t=>{
 const f=await setup(t,{caps:[lane==='events'?'calendar.read':'tasks.read']}),db=await admin.connect();let pending;
 try{await db.query('BEGIN');await db.query("UPDATE agency_role_capabilities SET capabilities='{}',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[f.agency]);pending=f.sdk.context(lane).then(value=>({value}),error=>({error}));await locked();await db.query('COMMIT');const result=await pending;assert.equal(result.error?.status,403);assert.ok(!result.value)}finally{await db.query('ROLLBACK');db.release();await pending}
});
test('Calendar context SHARE lock returns one coherent revision while a timezone update waits; later reads adopt the new revision',async t=>{
 const f=await setup(t),before=await f.sdk.context('events'),hold=f.hold('SELECT time_zone AS "timeZone",settings_version AS "settingsVersion"');let pending,update;
 try{pending=f.sdk.context('events');await hold.ready;update=admin.query("UPDATE agencies SET time_zone='UTC',settings_version=settings_version+1 WHERE id=$1",[f.agency]);await locked();hold.release();assert.deepEqual(await pending,before);await update;const next=await f.sdk.context('events');assert.equal(next.timeZone,'UTC');assert.equal(next.settingsVersion,before.settingsVersion+1)}finally{hold.release();await Promise.allSettled([pending,update].filter(Boolean))}
});
