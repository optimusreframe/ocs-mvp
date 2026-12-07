import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {foreignAgency,homeReadCaps,seedHome,homeBusiness,homeAudits} from './staff-home-browser-pg-data.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Dedicated Staff opens exact activity sources by keyboard and withdraws document metadata after scope loss',{timeout:120000},async t=>{
  const {page,session,origin,bundle,hashes,events,errors,external,fixture,holdRead}=await createStaffBrowserFixture(t,evidence);
  const seeded=await seedHome(session);
  const documentId=seeded.sources.document;
  const parent='/v1/claims/'+ids.claim;
  const collection=parent+'/documents',exact=collection+'/'+documentId;
  const noteId=seeded.sources.claim_note,eventId=seeded.sources.calendar_event,notePath=parent+'/notes/'+noteId,calendarPath='/v1/calendar/events/'+eventId;
  const requestId=seeded.sources.portal_request,requestPath=parent+'/portal-requests/'+requestId,
    requestBody='Consulta sintética <b>literal</b>',publicResponse='Respuesta sintética <em>visible</em>';
  const linkedCalendar=(await admin.query(`INSERT INTO calendar_events(id,agency_id,claim_id,title,event_type,starts_at,ends_at,created_by)
    VALUES(gen_random_uuid(),$1,$2,'Synthetic linked appointment','appointment',now()+interval '5 days',now()+interval '5 days 1 hour',$3) RETURNING id`,
    [ids.agency,ids.claim,session.principalId])).rows[0].id;
  await admin.query(`UPDATE portal_requests SET category='appointment',status='closed',body=$3,public_response=$4,calendar_event_id=$5,
    created_at=now()-interval '2 days',version=version+1 WHERE agency_id=$1 AND id=$2`,[ids.agency,requestId,requestBody,publicResponse,linkedCalendar]);
  await admin.query(`INSERT INTO portal_requests(id,agency_id,claim_id,policyholder_id,category,title,body,status)
    SELECT gen_random_uuid(),$1,$2,$3,'general','Synthetic closed '||n,'Synthetic content','closed' FROM generate_series(1,26) n`,[ids.agency,ids.claim,ids.holder]);
  const closedPage=await session.request(parent+'/portal-requests?status=closed&limit=25');assert.equal(closedPage.status,200);
  const closed=await closedPage.json();assert.equal(closed.items.length,25);assert.ok(closed.nextCursor);assert.ok(!closed.items.some(r=>r.id===requestId));
  const timezone='America/Chicago',noteBody='Texto sintético <b>literal</b>',location='Ubicación sintética',description='Descripción sintética <i>literal</i>';
  await admin.query("UPDATE agencies SET time_zone=$2,settings_version=settings_version+1 WHERE id=$1",[ids.agency,timezone]);
  await admin.query("UPDATE claim_notes SET status='archived',body=$3,created_at=now()-interval '2 days',version=version+1 WHERE agency_id=$1 AND id=$2",[ids.agency,noteId,noteBody]);
  await admin.query(`INSERT INTO claim_notes(id,agency_id,claim_id,title,body,status,classification,created_by)
    SELECT gen_random_uuid(),$1,$2,'Synthetic archived '||n,'Synthetic content','archived','internal',$3 FROM generate_series(1,26) n`,[ids.agency,ids.claim,session.principalId]);
  await admin.query("UPDATE calendar_events SET description=$3, location=$4 WHERE agency_id=$1 AND id=$2",[ids.agency,eventId,description,location]);
  const notesPage=await session.request(parent+'/notes?status=archived&limit=25');assert.equal(notesPage.status,200);
  const archived=await notesPage.json();assert.equal(archived.items.length,25);assert.ok(archived.nextCursor);assert.ok(!archived.items.some(n=>n.id===noteId));
  const documentTitle='T2339 exact source.pdf';
  const first=await session.request(collection);
  assert.equal(first.status,200);
  const firstPage=await first.json();
  assert.equal(firstPage.items.length,25);
  assert.ok(firstPage.nextCursor);
  assert.ok(!firstPage.items.some(row=>row.id===documentId));
  const foreign=(await admin.query(`INSERT INTO calendar_events(id,agency_id,title,event_type,starts_at,ends_at,created_by)
    VALUES(gen_random_uuid(),$1,'Synthetic foreign calendar','call',now(),now()+interval '1 hour',gen_random_uuid()) RETURNING id`,[foreignAgency])).rows[0];
  const business=await homeBusiness(),audits=await homeAudits();
  const read=url=>page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname===url);
  const home=page.locator('[data-staff-home][aria-busy=false]');
  const control=key=>page.locator('[data-home-focus="'+key+'"]');
  const press=async locator=>{await locator.focus();await locator.press('Enter');};
  const focused=locator=>locator.evaluate(n=>document.activeElement===n);
  const summaryRequest=()=>read('/v1/dashboard/summary');
  await page.goto(origin);
  const loading=summaryRequest();
  await press(page.locator('[data-staff-home-open]'));
  const summary=await (await loading).json();
  await home.waitFor();
  const initial=summary.activity.items;
  assert.deepEqual(initial.map(row=>row.id).sort(),seeded.events.map(row=>row.id).sort());
  for(const hidden of [...seeded.hidden,documentTitle,noteBody,location,description,requestBody,publicResponse,linkedCalendar])assert.ok(!JSON.stringify(summary).includes(hidden));
  const sourcePaths={claim:parent+'/summary',task:'/v1/tasks/'+seeded.sources.task,document:exact,claim_note:notePath,calendar_event:calendarPath,portal_request:requestPath};
  const headings={claim:'[data-staff-claim-summary="'+ids.claim+'"]',task:'[data-staff-claim-task-detail="'+seeded.sources.task+'"]',document:'[data-document-source-heading][data-document-source-id="'+documentId+'"]',claim_note:'[data-note-source-heading][data-note-source-id="'+noteId+'"]',calendar_event:'[data-calendar-source-heading][data-calendar-source-id="'+eventId+'"]',portal_request:'[data-portal-request-source-heading][data-portal-request-source-id="'+requestId+'"]'};
  for(const row of seeded.events){
    const article=home.locator('[data-home-record="'+row.id+'"]');
    await article.waitFor();
    const item=initial.find(r=>r.id===row.id);
    assert.equal(item.objectType,row.kind);
    const localized=await page.evaluate(at=>new Date(at).toLocaleString('es-US'),item.occurredAt);
    assert.equal(await article.locator('strong').innerText(),item.eventType);
    const lines=await article.locator('p').allInnerTexts();
    assert.equal(lines[0],item.claimNumber+' · '+item.eventType+' · '+localized);
    if(row.kind==='portal_request'){
      assert.deepEqual(item.actorReference,{kind:'portal',policyholderId:ids.holder});
      assert.equal(lines[1],'Referencia actual del actor · Portal del cliente · '+ids.holder);
    }else{
      assert.equal(item.actorReference.membershipId,session.membershipId);
      assert.equal(item.actorReference.role,'adjuster');
      assert.equal(item.actorReference.displayLabel,'T2339 Synthetic reader');
      assert.equal(lines[1],'Referencia actual del actor · T2339 Synthetic reader · Ajustador · '+session.membershipId);
    }
    if(!Object.hasOwn(sourcePaths,row.kind)){
      assert.equal(await article.getByRole('button').count(),0);
      continue;
    }
    const key='activity-'+row.id;
    const request=read(sourcePaths[row.kind]);
    await press(control(key));
    const response=await request;assert.equal(response.status(),200);
    const title=page.locator(headings[row.kind]);await title.waitFor();
    await page.waitForFunction(({selector,kind})=>{
      const node=document.querySelector(selector),active=document.activeElement;
      return node===active||(kind==='claim'&&active?.matches('div[tabindex="-1"]')&&active===node.parentElement);
    },{selector:headings[row.kind],kind:row.kind});
    if(row.kind==='document'){
      const projection=initial.find(item=>item.id===row.id);
      assert.deepEqual(projection.sourceReference,{kind:'document',id:documentId});
      assert.notEqual(row.id,documentId);
      const record=await response.json();
      assert.equal(record.id,documentId);assert.equal(record.claimId,ids.claim);
      assert.equal(record.fileName,documentTitle);assert.equal(await title.textContent(),documentTitle);
    }
    if(['claim_note','calendar_event'].includes(row.kind)){
      const projection=initial.find(item=>item.id===row.id),record=await response.json();
      assert.deepEqual(projection.sourceReference,{kind:row.kind,id:row.sourceId});
      assert.equal(record.id,row.sourceId);assert.equal(record.claimId,ids.claim);assert.equal(await title.textContent(),record.title);
      const panel=page.locator('[data-staff-activity-source="'+row.kind+'"]'),content=await panel.innerText();
      if(row.kind==='claim_note'){
        assert.equal(record.status,'archived');assert.ok(content.includes(noteBody));assert.equal(await panel.locator('b').count(),0);
      }else{
        assert.ok(Date.parse(record.startsAt)>Date.now()+150*86400000);assert.ok(content.includes(timezone));
        const formatted=await page.evaluate(({start,zone})=>new Intl.DateTimeFormat(document.documentElement.lang==='en'?'en-US':'es-US',
          {timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(new Date(start)),{start:record.startsAt,zone:timezone});
        assert.ok(content.includes(formatted));assert.ok(content.includes(location)&&content.includes(description));assert.equal(await panel.locator('i').count(),0);
      }
      assert.equal(await panel.getByRole('button').count(),1);
    }
    if(row.kind==='portal_request'){
      const record=await response.json();assert.equal(record.id,requestId);assert.equal(record.claimId,ids.claim);
      assert.equal(record.status,'closed');assert.deepEqual(initial.find(r=>r.id===row.id).sourceReference,{kind:'portal_request',id:requestId});
      assert.equal(await title.textContent(),record.title);
      const source=page.locator('[data-staff-activity-source="portal_request"]');
      assert.equal(await source.locator('[data-portal-request-source-body]').textContent(),requestBody);
      assert.equal(await source.locator('[data-portal-request-source-response]').textContent(),publicResponse);
      assert.equal(await source.locator('em,b').count(),0);assert.equal(await source.getByRole('button').count(),1);
      assert.ok(!JSON.stringify(record).includes(linkedCalendar));assert.ok(!events.some(e=>e.path==='/v1/calendar/events/'+linkedCalendar));
    }
    let lateRefresh=null;
    if(row.kind==='document'){
      const heldRefresh=holdRead(exact);
      const delayedRefresh=page.waitForEvent('requestfinished',{predicate:req=>new URL(req.url()).pathname===exact}).then(()=> 'finished');
      const cancelledRefresh=page.waitForEvent('requestfailed',{predicate:req=>new URL(req.url()).pathname===exact&&req.failure()?.errorText==='net::ERR_ABORTED'}).then(()=> 'cancelled');
      const settled=Promise.race([delayedRefresh,cancelledRefresh]);
      await press(page.locator('[data-staff-home-source-refresh]'));
      assert.equal(await heldRefresh.received,200);
      lateRefresh={heldRefresh,settled};
    }
    const returning=summaryRequest();
    await press(page.locator('[data-staff-home-return]'));assert.equal((await returning).status(),200);
    await home.waitFor();
    if(['claim_note','calendar_event','portal_request'].includes(row.kind))await page.waitForFunction(key=>document.activeElement?.dataset.homeFocus===key,key);
    if(lateRefresh){
      await page.waitForFunction(key=>document.activeElement?.dataset.homeFocus===key,key);
      lateRefresh.heldRefresh.release();
      assert.ok(['finished','cancelled'].includes(await lateRefresh.settled));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await title.count(),0);assert.ok(await focused(control(key)));
    }
  }
  assert.equal(events.filter(e=>e.path===collection).length,0);
  assert.deepEqual(await homeBusiness(),business);assert.deepEqual(await homeAudits(),audits);
  const other=(await admin.query('SELECT id FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1',[foreignAgency])).rows[0].id;
  assert.equal((await session.request('/v1/claims/'+other+'/documents/'+documentId)).status,404);
  const docEvent=seeded.events.find(v=>v.kind==='document');
  const action=control('activity-'+docEvent.id),heading=page.locator(headings.document);
  const held=holdRead(exact),delayed=read(exact);
  await press(action);assert.equal(await held.received,200);
  const permissions=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,values]);
  try{await permissions(homeReadCaps.filter(c=>c!=='documents.read'));}finally{held.release();}
  assert.equal((await (await delayed).json()).fileName,documentTitle);
  await page.waitForFunction(id=>!document.querySelector('[data-home-focus="activity-'+id+'"]'),docEvent.id);
  assert.equal(await heading.count(),0);assert.ok(!(await page.locator('body').innerText()).includes(documentTitle));
  const refresh=async()=>{
    await home.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-home-focus="refresh"]')?.disabled===false);
    const request=summaryRequest();await press(control('refresh'));const result=await request;assert.equal(result.status(),200);
    const value=await result.json();await home.waitFor();return value.activity.items;
  };
  const reduced=await refresh();
  assert.ok(!reduced.some(r=>r.id===docEvent.id));
  assert.ok(reduced.some(r=>r.id===seeded.events.find(v=>v.kind==='task').id));
  assert.equal((await session.request(exact)).status,403);
  await permissions(homeReadCaps);await refresh();await action.waitFor();
  await admin.query("UPDATE documents SET classification='restricted',visibility_revision=visibility_revision+1 WHERE agency_id=$1 AND id=$2",[ids.agency,documentId]);
  const changed=await homeBusiness();
  const denied=read(exact);await press(action);assert.equal((await denied).status(),404);
  await page.waitForFunction(id=>!document.querySelector('[data-home-focus="activity-'+id+'"]'),docEvent.id);
  assert.equal(await heading.count(),0);assert.ok(!(await page.locator('body').innerText()).includes(documentTitle));
  assert.ok(!(await refresh()).some(row=>row.id===docEvent.id));
  assert.deepEqual(await homeBusiness(),changed);
  for(const [kind,cap,endpoint] of [['claim_note','notes.read',notePath],['calendar_event','calendar.read',calendarPath]]){
    const event=seeded.events.find(v=>v.kind===kind),key='activity-'+event.id,button=control(key),title=page.locator(headings[kind]);
    const pending=holdRead(endpoint),response=read(endpoint);
    await press(button);assert.equal(await pending.received,200);
    const reducedSummary=summaryRequest();
    try{await permissions(homeReadCaps.filter(c=>c!==cap));}finally{pending.release();}
    assert.equal((await response).status(),200);await page.waitForFunction(key=>!document.querySelector('[data-home-focus="'+key+'"]'),key);
    const reducedProjection=await(await reducedSummary).json();assert.ok(!reducedProjection.activity.items.some(r=>r.id===event.id));
    await home.waitFor();await control('activity-'+seeded.events.find(v=>v.kind==='task').id).waitFor();
    assert.equal(await title.count(),0);assert.equal((await session.request(endpoint)).status,403);
    await permissions(homeReadCaps);assert.ok((await refresh()).some(r=>r.id===event.id));await button.waitFor();
    if(kind==='calendar_event'){
      await admin.query('UPDATE calendar_events SET claim_id=NULL,version=version+1 WHERE agency_id=$1 AND id=$2',[ids.agency,eventId]);
      const removedProjection=summaryRequest(),moved=read(endpoint);await press(button);const response=await moved;assert.equal(response.status(),200);
      assert.equal((await response.json()).claimId,null);assert.ok(!(await(await removedProjection).json()).activity.items.some(r=>r.id===event.id));await home.waitFor();
      await page.waitForFunction(key=>!document.querySelector('[data-home-focus="'+key+'"]'),key);assert.equal(await title.count(),0);
      await admin.query('UPDATE calendar_events SET claim_id=$3,version=version+1 WHERE agency_id=$1 AND id=$2',[ids.agency,eventId,ids.claim]);await refresh();await button.waitFor();
    }
    if(kind==='claim_note')await admin.query("UPDATE claim_notes SET classification='restricted',version=version+1 WHERE agency_id=$1 AND id=$2",[ids.agency,noteId]);
    else await admin.query(`UPDATE calendar_events SET (created_by,assignee_membership_id)=(SELECT created_by,assignee_membership_id
      FROM calendar_events WHERE agency_id=$1 AND title='PRIVATE hidden calendar'),version=version+1 WHERE agency_id=$1 AND id=$2`,[ids.agency,eventId]);
    const before=await homeBusiness(),withoutSource=summaryRequest(),declined=read(endpoint);await press(button);assert.equal((await declined).status(),404);assert.ok(!(await(await withoutSource).json()).activity.items.some(r=>r.id===event.id));await home.waitFor();
    await page.waitForFunction(key=>!document.querySelector('[data-home-focus="'+key+'"]'),key);
    assert.equal(await title.count(),0);assert.deepEqual(await homeBusiness(),before);assert.ok(!(await refresh()).some(r=>r.id===event.id));
  }
  assert.equal((await session.request('/v1/claims/'+other+'/notes/'+noteId)).status,404);
  assert.ok(!events.some(e=>e.path===parent+'/notes'||e.path==='/v1/calendar/events'));
  const portalEvent=seeded.events.find(v=>v.kind==='portal_request'),portalKey='activity-'+portalEvent.id,portalAction=control(portalKey);
  const heldPortal=holdRead(requestPath),activePortal=read(requestPath),withoutPortal=summaryRequest();
  await press(portalAction);assert.equal(await heldPortal.received,200);
  try{await permissions(homeReadCaps.filter(c=>c!=='portal_requests.read'));}finally{heldPortal.release();}
  assert.equal((await activePortal).status(),200);assert.ok(!(await(await withoutPortal).json()).activity.items.some(r=>r.id===portalEvent.id));
  await home.waitFor();await control('activity-'+seeded.events.find(v=>v.kind==='task').id).waitFor();
  assert.equal(await page.locator(headings.portal_request).count(),0);assert.ok(!(await page.locator('body').innerText()).includes(publicResponse));
  assert.equal((await session.request(requestPath)).status,403);
  await permissions(homeReadCaps);assert.ok((await refresh()).some(r=>r.id===portalEvent.id));await portalAction.waitFor();
  assert.equal((await session.request('/v1/claims/'+other+'/portal-requests/'+requestId)).status,404);
  await admin.query(`UPDATE claims SET (created_by,assignee_membership_id)=(SELECT created_by,assignee_membership_id FROM claims
    WHERE agency_id=$1 AND id<>$2 ORDER BY id LIMIT 1),version=version+1 WHERE agency_id=$1 AND id=$2`,[ids.agency,ids.claim]);
  const revokedParent=read(parent+'/summary'),noClaim=summaryRequest();await press(portalAction);assert.equal((await revokedParent).status(),404);
  assert.ok(!(await(await noClaim).json()).activity.items.some(r=>r.id===portalEvent.id));await home.waitFor();
  assert.equal(await page.locator(headings.portal_request).count(),0);assert.equal((await session.request(requestPath)).status,404);
  assert.ok(!events.some(e=>e.path===parent+'/portal-requests'||e.path==='/v1/calendar/events/'+linkedCalendar));
  const foreignDenied=await session.request('/v1/calendar/events/'+foreign.id);
  assert.equal(foreignDenied.status,404);const {traceId}=await foreignDenied.json();assert.equal(typeof traceId,'string');
  let receipts=[];
  for(let i=0;i<100&&!receipts.length;i++){
    receipts=(await admin.query(`SELECT changes,result FROM audit_events WHERE agency_id=$1 AND actor_id=$2
      AND request_id=$3 AND event_type='authorization.denied' AND object_type='api_request'`,[ids.agency,session.principalId,traceId])).rows;
    if(!receipts.length)await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.deepEqual(receipts,[{result:'denied',changes:{method:'GET',route:'/v1/calendar/events/:eventId',statusCode:404}}]);
  const securityAudits=(await homeAudits()).filter(row=>!audits.some(before=>before.id===row.id));
  assert.ok(securityAudits.every(row=>row.event_type==='authorization.denied'));
  assert.ok(events.every(e=>e.method==='GET'));
  assert.ok(!events.some(e=>e.path.endsWith('/content')||e.path===collection));
  assert.equal(fixture.providerCalls,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await writeFile(path.join(evidence,'activity-sources-verified.json'),JSON.stringify({bundle,hashes,sourcePaths,
    rowId:docEvent.id,activityRowsWithTypeDateTimeActor:6,staffActorRows:5,portalActorRows:1,documentId,offPage:true,focusedDocumentAndReturn:true,revokedWhilePending:true,classificationDenied:true,closedRequestOffPage:true,portalResponseLiteral:true,portalReadRevoked:true,portalParentRevoked:true,linkedCalendarFollowed:false,
    noteId,eventId,archivedNoteOffPage:true,calendarOutOfRange:true,calendarTimeZone:timezone,notesAndCalendarRevokedWhilePending:true,
    noteClassificationDenied:true,calendarScopeDenied:true,movedEventRejected:true,foreignEventDenied:true,returnedRows:initial.map(row=>row.objectType),navigationReads:events.length,contentRequests:0,writes:0,viewport:320},null,2));
});
