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
import {foreignAgency} from './staff-home-browser-pg-data.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Dedicated Home resolves general and direct Client tasks with current scope and independent task receipts',{timeout:120000},async t=>{
  const {origin,page,session,holdRead,events,hashes,bundle,fixture,errors,external}=await createStaffBrowserFixture(t,evidence);
  const caps=['clients.read','claims.read','tasks.read','tasks.write','activity.read'];
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  await access(caps);
  await admin.query("UPDATE agency_access_policies SET task_scope='assigned_or_created',claim_scope='assigned_or_created',client_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query('UPDATE clients SET created_by=$1 WHERE agency_id=$2 AND id=$3',[session.principalId,ids.agency,ids.client]);
  await admin.query('UPDATE claims SET assignee_membership_id=$1 WHERE agency_id=$2 AND id=$3',[session.membershipId,ids.agency,ids.claim]);
  const taskIds={};
  const other=(await admin.query("SELECT id,user_id FROM memberships WHERE agency_id=$1 AND role='agency_admin' ORDER BY id LIMIT 1",[ids.agency])).rows[0];
  const foreign=(await admin.query("SELECT id,user_id FROM memberships WHERE agency_id=$1 ORDER BY id LIMIT 1",[foreignAgency])).rows[0];
  for(const [kind,claim,client,agency,member,actor] of [
    ['general',null,null,ids.agency,session.membershipId,session.principalId],
    ['client',null,ids.client,ids.agency,session.membershipId,session.principalId],
    ['claim',ids.claim,null,ids.agency,session.membershipId,session.principalId],
    ['otherMember',null,null,ids.agency,other.id,other.user_id],
    ['foreign',null,null,foreignAgency,foreign.id,foreign.user_id],
  ]){
    const id=randomUUID();taskIds[kind]=id;
    await admin.query(`INSERT INTO tasks(id,agency_id,claim_id,client_id,title,priority,due_at,status,assignee_membership_id,created_by)
      VALUES($1,$2,$3,$4,$5,'urgent',now()-interval '3 days','open',$6,$7)`,[id,agency,claim,client,'Synthetic '+kind+' task',member,actor]);
  }
  const normal=randomUUID();
  await admin.query(`INSERT INTO tasks(id,agency_id,title,priority,due_at,status,assignee_membership_id,created_by)
    VALUES($1,$2,'Synthetic normal overdue task','normal',now()-interval '1 day','open',$3,$4)`,[normal,ids.agency,session.membershipId,session.principalId]);
  const press=async e=>{await e.focus();await e.press('Enter');};
  const control=key=>page.locator('[data-home-focus="'+key+'"]');
  const priority=kind=>control('priority-'+taskIds[kind]);
  const home=page.locator('[data-staff-home]'),back=page.locator('[data-staff-home-return]');
  const read=endpoint=>page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='GET');
  async function openOrRefresh(button,hasTasks=true){
    const summary=read('/v1/dashboard/summary'),priorities=hasTasks?read('/v1/dashboard/priorities'):null;
    await press(button);const response=await summary;assert.equal(response.status(),200);
    const p=priorities?await priorities:null;if(p)assert.equal(p.status(),200);
    const values=[await response.json(),p?await p.json():null];
    await page.locator('[data-staff-home][aria-busy=false]').waitFor();await control('refresh').waitFor();return [...values,p?new URL(p.url()).searchParams:null];
  }
  function present(priorities,want){
    const known=Object.entries(taskIds).filter(([,id])=>priorities.items.some(item=>item.id===id)).map(([kind])=>kind);
    assert.deepEqual(known,want);
  }
  await page.goto(origin);
  const [initial,initialPriorities]=await openOrRefresh(page.locator('[data-staff-home-open]'));
  assert.ok(initialPriorities.items.some(item=>item.id===normal));
  present(initialPriorities,['general','client','claim']);assert.ok(!JSON.stringify(initial).includes(taskIds.otherMember)&&!JSON.stringify(initial).includes(taskIds.foreign));
  for(const kind of ['otherMember','foreign'])assert.equal((await session.request('/v1/tasks/'+taskIds[kind])).status,404);
  await priority('client').waitFor();
  const held=holdRead('/v1/tasks/'+taskIds.client),oldRead=read('/v1/tasks/'+taskIds.client);
  await press(priority('client'));assert.equal(await held.received,200);
  try{await access(caps.filter(c=>c!=='clients.read'));}finally{held.release();}
  const previouslyPermitted=await (await oldRead).json();assert.equal(previouslyPermitted.id,taskIds.client);assert.equal(previouslyPermitted.clientId,ids.client);
  await page.waitForFunction(()=>!document.querySelector('[data-home-focus^="priority-"]'));
  const [clientDenied,withoutClient]=await openOrRefresh(control('refresh'));
  present(withoutClient,['general','claim']);assert.ok(!JSON.stringify(clientDenied).includes(taskIds.client));
  await priority('general').waitFor();assert.equal(await priority('client').count(),0);assert.equal(await page.locator('[data-staff-home-return]').count(),0);
  assert.equal((await session.request('/v1/tasks/'+taskIds.client)).status,404);
  const beforeTasksLoss=await admin.query('SELECT id,version,status FROM tasks WHERE id=ANY($1::uuid[]) ORDER BY id',[Object.values(taskIds)]);
  await access(caps.filter(c=>c!=='tasks.read'));const [noTasks]=await openOrRefresh(control('refresh'),false);assert.equal(noTasks.tasks.visible,false);
  await control('claim-'+ids.claim).waitFor();assert.equal(await home.locator('[data-home-focus^="task-"],[data-home-focus^="priority-"]').count(),0);
  assert.equal((await session.request('/v1/dashboard/priorities')).status,403);
  assert.deepEqual((await admin.query('SELECT id,version,status FROM tasks WHERE id=ANY($1::uuid[]) ORDER BY id',[Object.values(taskIds)])).rows,beforeTasksLoss.rows);
  assert.ok(events.every(e=>e.method==='GET'));
  await access(caps.filter(c=>c!=='claims.read'));
  const taskOnly=read('/v1/dashboard/priorities');await press(control('refresh'));const onlyPriorities=await (await taskOnly).json();
  present(onlyPriorities,['general','client','claim']);await priority('general').waitFor();
  assert.equal(await priority('claim').count(),0);assert.equal((await session.request('/v1/dashboard/summary')).status,403);
  await access(caps);const [,restored]=await openOrRefresh(control('refresh'));present(restored,['general','client','claim']);
  await control('reason').selectOption('overdue');await control('priority').selectOption('urgent');
  const filtered=read('/v1/dashboard/priorities');await press(home.locator('form button[type=submit]'));
  const applied=await filtered;const filters=new URL(applied.url()).searchParams;
  assert.equal(filters.get('priority'),'urgent');assert.equal(filters.get('reason'),'overdue');
  const viaKeyboard=async element=>{
    for(let i=0;i<80&&!await element.evaluate(n=>document.activeElement===n);i++)await page.keyboard.press('Tab');
    assert.equal(await element.evaluate(n=>document.activeElement===n),true);await page.keyboard.press('Enter');
  };
  const priorityId=taskIds.general;
  await page.locator('[data-staff-home][aria-busy=false] [data-home-focus="priority-'+priorityId+'"]:enabled').waitFor();
  await viaKeyboard(priority('general'));
  await page.locator('[data-staff-home-task-detail="'+priorityId+'"]').waitFor();
  await viaKeyboard(back);
  await page.waitForFunction(id=>document.activeElement?.dataset.homeFocus==='priority-'+id,priorityId);
  const audits=[];
  for(const kind of ['general','client']){
    const id=taskIds[kind],endpoint='/v1/tasks/'+id;
    await page.locator('[data-staff-home][aria-busy=false] [data-home-focus="priority-'+id+'"]:enabled').waitFor();
    const exact=read(endpoint);await press(priority(kind));const selected=await (await exact).json();
    assert.equal(selected.id,id);assert.equal(selected.claimId,null);assert.equal(selected.clientId,kind==='client'?ids.client:null);
    const title=page.locator('[data-staff-home-task-detail="'+id+'"]');await title.waitFor();
    assert.equal(await title.evaluate(n=>document.activeElement===n),true);
    await press(page.locator('[data-staff-task-transition=done]'));const confirm=page.locator('[data-staff-task-change-confirm]');
    await confirm.waitFor();const mutation=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='PATCH');
    const confirmationStart=events.length;
    await press(confirm);const updated=await mutation;assert.equal(updated.status(),200);assert.deepEqual(updated.request().postDataJSON(),{status:'done'});
    const confirmationWire=events.slice(confirmationStart);
    const patchIndex=confirmationWire.findIndex(e=>e.method==='PATCH'&&e.path===endpoint);
    assert.ok(patchIndex>0);
    const rereads=confirmationWire.slice(0,patchIndex).filter(e=>e.method==='GET'&&e.status===200);
    assert.ok(rereads.some(e=>e.path===endpoint));assert.ok(rereads.some(e=>e.path==='/v1/agency/my-capabilities'));
    if(kind==='client')assert.ok(rereads.some(e=>e.path==='/v1/clients/'+ids.client));
    await title.waitFor();
    const [summary,refreshed,returnedFilters]=await openOrRefresh(back);
    await page.waitForFunction(()=>document.activeElement?.dataset.homeFocus==='reason');
    assert.equal(returnedFilters.get('reason'),'overdue');assert.equal(returnedFilters.get('priority'),'urgent');
    assert.ok(!refreshed.items.some(item=>item.id===normal));assert.ok(!summary.tasks.items.some(item=>item.id===id));
    present(refreshed,kind==='general'?['client','claim']:['claim']);
    assert.equal(await control('reason').inputValue(),'overdue');assert.equal(await control('priority').inputValue(),'urgent');
    const rows=(await admin.query("SELECT actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='task.updated'",[ids.agency,id])).rows;
    assert.equal(rows.length,1);assert.equal(rows[0].actor_id,session.principalId);assert.equal(rows[0].changes.status,'done');audits.push({kind,id});
  }
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.method,e.path,e.status]),['general','client'].map(kind=>['PATCH','/v1/tasks/'+taskIds[kind],200]));
  const final=(await admin.query('SELECT id,version,status FROM tasks WHERE id=ANY($1::uuid[]) ORDER BY id',[Object.values(taskIds)])).rows;
  for(const [kind,id] of Object.entries(taskIds)){
    const done=['general','client'].includes(kind);assert.deepEqual(final.find(r=>r.id===id),{id,version:done?2:1,status:done?'done':'open'});
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'home-task-parents-verified.json'),JSON.stringify({bundle,hashes,taskIds,confirmed:audits,onePatchAndAuditPerCompletion:true,
    lateDirectClientResponseDiscarded:true,clientReadLossPreservedGeneralAndClaim:true,taskReadLossRemovedAllParents:true,
    filtersSurvivedReturn:true,summaryRequiresClaimsRead:true,excludedOtherMemberAndAgency:true,viewport:320},null,2));
});
