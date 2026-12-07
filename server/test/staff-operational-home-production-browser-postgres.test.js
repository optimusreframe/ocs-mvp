import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {foreignAgency,homeReadCaps,seedHome,homeBusiness,homeAudits} from './staff-home-browser-pg-data.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Dedicated Staff Home verifies authorized priorities and activity, resolves a task and purges a stale summary',{timeout:120000},async t=>{
  const {page,session,origin,bundle,hashes,events,errors,external,fixture,holdRead}=await createStaffBrowserFixture(t,evidence);
  const data=await seedHome(session),taskId=data.sources.task;
  const caps=[...homeReadCaps,'tasks.write'];
  async function permissions(values){
    assert.equal((await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency])).rowCount,1);
  }
  await permissions(caps);
  await admin.query("UPDATE tasks SET due_at=now()-interval '2 days',priority='urgent' WHERE agency_id=$1 AND (id=$2 OR title='PRIVATE hidden task')",[ids.agency,taskId]);
  const foreignTask=randomUUID();
  await admin.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,due_at,priority,status,created_by)
    SELECT $1,c.agency_id,c.id,'PRIVATE foreign urgent task',m.id,now()-interval '3 days','urgent','open',m.user_id
    FROM claims c JOIN memberships m ON m.agency_id=c.agency_id WHERE c.agency_id=$2 LIMIT 1`,[foreignTask,foreignAgency]);
  const beforeBusiness=await homeBusiness(),beforeAudits=await homeAudits();
  const read=path=>page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()==='GET');
  const view=page.locator('[data-staff-home]'),control=name=>page.locator('[data-home-focus="'+name+'"]');
  const click=async locator=>{await locator.focus();await locator.press('Enter');};
  const priority=control('priority-'+taskId),claimSummary=page.locator('[data-staff-claim-summary="'+ids.claim+'"]');
  const taskDetail=page.locator('[data-staff-claim-task-detail="'+taskId+'"]'),back=page.locator('[data-staff-home-return]');
  async function returnHome(){
    const summary=read('/v1/dashboard/summary'),priorities=read('/v1/dashboard/priorities');
    await click(back);await view.waitFor();const values=await Promise.all([summary,priorities]);await control('refresh').waitFor();
    return Promise.all(values.map(r=>{assert.equal(r.status(),200);return r.json();}));
  }
  await page.goto(origin);
  const initialSummary=read('/v1/dashboard/summary'),initialPriorities=read('/v1/dashboard/priorities');
  await click(page.locator('[data-staff-home-open]'));
  const summary=await (await initialSummary).json(),priorities=await (await initialPriorities).json();await priority.waitFor();
  assert.equal(summary.source,'tenant_api');assert.ok(summary.claims.items.some(item=>item.id===ids.claim));
  assert.ok(summary.claims.items.every(item=>item.id===ids.claim));assert.equal(summary.claims.activeCount,1);
  assert.ok(summary.tasks.items.some(item=>item.id===taskId));assert.ok(summary.priorities.items.some(item=>item.id===taskId));
  assert.ok(priorities.items.some(item=>item.id===taskId&&item.reason==='overdue'&&item.priority==='urgent'&&item.assigneeMembershipId===session.membershipId));
  const payload=JSON.stringify({summary,priorities});
  for(const value of [...data.hidden,foreignTask,'PRIVATE hidden task','PRIVATE foreign urgent task'])assert.ok(!payload.includes(value));
  assert.deepEqual(summary.activity.items.map(e=>e.id).sort(),data.events.map(e=>e.id).sort());
  assert.ok(summary.activity.items.every(item=>item.claimId===ids.claim));
  const opened=[];
  for(const entry of data.events){
    const article=page.locator('[data-home-record="'+entry.id+'"]');await article.waitFor();
    const item=summary.activity.items.find(row=>row.id===entry.id);assert.equal(item.objectType,entry.kind);
    assert.ok((await article.innerText()).includes(item.eventType));
    const action=control('activity-'+entry.id);
    if(['document','claim_note','calendar_event','portal_request'].includes(entry.kind)){
      assert.deepEqual(item.sourceReference,{kind:entry.kind,id:entry.sourceId});
      assert.equal(await action.count(),1);
      continue;
    }
    if(!['claim','task'].includes(entry.kind)){assert.equal(await article.getByRole('button').count(),0);continue;}
    const target=entry.kind==='claim'?claimSummary:taskDetail;
    const exact=read(entry.kind==='claim'?'/v1/claims/'+entry.sourceId+'/summary':'/v1/tasks/'+entry.sourceId);
    await click(action);assert.equal((await exact).status(),200);await target.waitFor();
    assert.ok(await target.evaluate(n=>document.activeElement===n||document.activeElement?.contains(n)));
    opened.push(entry.kind);await returnHome();await priority.waitFor();
  }
  await page.screenshot({path:path.join(evidence,'home-priorities-320.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.ok(events.every(e=>e.method==='GET'));assert.deepEqual(await homeAudits(),beforeAudits);assert.deepEqual(await homeBusiness(),beforeBusiness);
  await click(priority);await taskDetail.waitFor();assert.ok(await taskDetail.evaluate(n=>n===document.activeElement));
  const review=page.locator('[data-staff-task-transition="done"]'),confirm=page.locator('[data-staff-task-change-confirm]');
  await click(review);await confirm.waitFor();assert.ok(events.every(e=>e.method==='GET'));
  const write=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/tasks/'+taskId&&r.request().method()==='PATCH');
  await click(confirm);const updated=await write;assert.equal(updated.status(),200);
  assert.deepEqual(updated.request().postDataJSON(),{status:'done'});await taskDetail.waitFor();
  const [fresh,freshPriorities]=await returnHome();
  assert.ok(!fresh.tasks.items.some(item=>item.id===taskId));assert.ok(!freshPriorities.items.some(item=>item.id===taskId));
  assert.equal(fresh.tasks.openCount,summary.tasks.openCount-1);assert.equal(fresh.tasks.overdueCount,summary.tasks.overdueCount-1);
  const mutations=events.filter(e=>e.method!=='GET');assert.deepEqual(mutations.map(e=>[e.method,e.path,e.status]),[['PATCH','/v1/tasks/'+taskId,200]]);
  const changed=(await admin.query("SELECT id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='task.updated'",[ids.agency,taskId])).rows;
  assert.equal(changed.length,1);assert.equal(changed[0].actor_id,session.principalId);assert.equal(changed[0].changes.status,'done');
  assert.equal((await admin.query('SELECT status FROM tasks WHERE agency_id=$1 AND id=$2',[ids.agency,taskId])).rows[0].status,'done');
  assert.ok(fresh.activity.items.some(item=>item.id===changed[0].id));
  const oldActivity=control('activity-'+changed[0].id);await oldActivity.waitFor();
  const boundary=events.length,held=holdRead('/v1/dashboard/summary');
  const staleResponse=read('/v1/dashboard/summary');
  await click(control('refresh'));assert.equal(await held.received,200);
  try{await permissions(['clients.read','claims.read']);}finally{held.release();}
  const stale=await (await staleResponse).json();assert.ok(stale.activity.items.some(item=>item.id===changed[0].id));
  await page.waitForFunction(()=>!document.querySelector('[data-home-focus^="activity-"]')&&!document.querySelector('[data-home-focus="refresh"]')?.disabled);
  const freshSummary=read('/v1/dashboard/summary');await click(control('refresh'));const redacted=await (await freshSummary).json();
  assert.deepEqual(redacted.tasks.items,[]);assert.deepEqual(redacted.priorities.items,[]);assert.deepEqual(redacted.activity.items,[]);
  await control('claim-'+ids.claim).waitFor();
  assert.equal(await view.locator('[data-home-focus^="activity-"],[data-home-focus^="priority-"],[data-home-focus^="task-"]').count(),0);
  assert.ok(events.slice(boundary).every(e=>e.method==='GET'));assert.equal((await session.request('/v1/dashboard/priorities')).status,403);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'home-verified.json'),JSON.stringify({bundle,hashes,viewport:320,taskId,activityObjectTypes:data.events.map(e=>e.kind),
    exactActivityNavigation:opened,additionalSourceControls:['document','claim_note','calendar_event','portal_request'],displayOnlyActivity:[],
    visibleClaimCount:summary.claims.activeCount,foreignTaskAndForeignEventsExcluded:true,hiddenSameAgencyEventsExcluded:true,
    initialBusinessTablesUnchanged:true,lookupWrites:0,taskUpdateCount:1,taskAuditCount:changed.length,
    completionRemovedPriority:true,heldAuthorizedReadDiscarded:true,revokedPriorityStatus:403},null,2));
});
