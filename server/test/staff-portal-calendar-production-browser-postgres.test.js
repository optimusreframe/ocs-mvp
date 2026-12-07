import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {portalSessionForHolder,portalBrowser} from './staff-holder-removal-portal-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {calendarInputToUtc} from '../../src/calendar-time.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const contextClaim='d2315000-0000-4000-8000-000000000004';
const rows=async(sql,args=[]) => (await admin.query(sql,args)).rows;
const postgresUtc=value=>new Date(value).toISOString().replace(/\.(\d{3})Z$/,(_,digits)=>'.'+digits.padEnd(6,'0')+'Z');
const trafficMetrics=entries=>{
  const methods=Object.fromEntries(['GET','POST','PATCH','DELETE'].map(method=>[method,entries.filter(event=>event.method===method).length]));
  const ordered=entries.filter(event=>Number.isSafeInteger(event.at)).sort((a,b)=>a.at-b.at);let maxRequestsPerMinute=0,left=0;
  for(let right=0;right<ordered.length;right++){while(ordered[right].at-ordered[left].at>=60000)left++;maxRequestsPerMinute=Math.max(maxRequestsPerMinute,right-left+1);}
  return{total:entries.length,methods,rateLimited:entries.filter(event=>event.status===429).length,maxRequestsPerMinute};
};
test('Staff dedicated Portal inbox and Calendar schedule one exact appointment for its requesting holder and preserve scoped updates',{timeout:300000},async t=>{
  const staff=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,locale:'en-US',timezoneId:'America/Los_Angeles'});
  const {page,origin,fixture,session,events,errors,external,bundle,hashes,reserveReadWindow,loseWriteAcknowledgement}=staff;
  const timezoneId='America/Los_Angeles',agencyZone='America/Chicago',claimNumber='T1423-SYNTHETIC-CALENDAR',otherClaimNumber='T1423-SYNTHETIC-CONTEXT';
  const coHolderId=randomUUID(),requestTitle='T1423 Synthetic appointment request '+randomUUID(),requestBody='Private synthetic appointment request details '+randomUUID();
  const appointmentTitle='T1423 Synthetic approved appointment '+randomUUID(),appointmentLocation='T1423 Synthetic local room',appointmentDescription='Private internal appointment description';
  const capsRead=['claims.read','clients.read','portal_requests.read','calendar.read'];
  const capsRequestWrite=[...capsRead,'portal_requests.write'];
  const capsAll=[...capsRequestWrite,'calendar.write'];
  await admin.query("UPDATE agencies SET time_zone=$2,settings_version=settings_version+1 WHERE id=$1",[ids.agency,agencyZone]);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,capsRead]);
  await admin.query('UPDATE claims SET claim_number=CASE WHEN id=$2 THEN $3 ELSE claim_number END,assignee_membership_id=$4 WHERE agency_id=$1 AND id=$2',[ids.agency,ids.claim,claimNumber,session.membershipId]);
  await admin.query('UPDATE claims SET claim_number=$3,assignee_membership_id=$4 WHERE agency_id=$1 AND id=$2',[ids.agency,contextClaim,otherClaimNumber,session.membershipId]);
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic appointment co-holder','active')",[coHolderId,ids.agency,ids.client]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,ids.claim,coHolderId]);
  const originalPortal=await portalSessionForHolder({admin,agencyId:ids.agency,holderId:ids.holder,app:fixture.app,origin});
  const coPortal=await portalSessionForHolder({admin,agencyId:ids.agency,holderId:coHolderId,app:fixture.app,origin});
  const owner=await portalBrowser(t,{staffPage:page,session:originalPortal,origin,errors,external,timezoneId});
  const co=await portalBrowser(t,{staffPage:page,session:coPortal,origin,errors,external,timezoneId});
  const ownerPage=owner.page,coPage=co.page;
  const coPublicRows=[];
  coPage.on('response',async response=>{
    const url=new URL(response.url());
    if(response.request().method()!=='GET'||!['/v1/portal/claims/'+ids.claim+'/requests','/v1/portal/claims/'+ids.claim+'/appointments'].includes(url.pathname))return;
    try{coPublicRows.push({path:url.pathname,status:response.status(),body:await response.json()});}catch{}
  });
  await page.goto(origin);await page.locator('[data-staff-portal-inbox-open]').waitFor();
  const staffTimezoneObserved=await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(staffTimezoneObserved,timezoneId);
  assert.equal(await page.locator('[data-staff-agency-calendar-open]').count(),1);

  const card=(target,number)=>target.locator('article').filter({has:target.getByRole('heading',{name:number,exact:true})});
  const waitPortalParts=async panel=>{
    for(const kind of['welcome','requests','appointments']){
      const part=panel.locator(`[data-portal-claim-part="${kind}"]`);
      if(await part.count())await part.locator('[role="status"]').waitFor({state:'hidden'});
    }
    return panel;
  };
  const openPortal=async(target,number)=>{
    const item=card(target,number);await item.getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();
    const panel=target.locator('[data-portal-claim-workspace]');await panel.waitFor();return waitPortalParts(panel);
  };
  let normalTrafficStart=events.length,normalTrafficEnd=null;
  await ownerPage.goto(origin+'/#portal');
  const ownerPanel=await openPortal(ownerPage,claimNumber);
  await ownerPanel.getByLabel('Categoría',{exact:true}).selectOption('appointment');
  await ownerPanel.getByLabel('Asunto',{exact:true}).fill(requestTitle);
  await ownerPanel.getByLabel('Descripción',{exact:true}).fill(requestBody);
  const creationPath=`/v1/portal/claims/${ids.claim}/requests`;
  const creationResponse=ownerPage.waitForResponse(response=>new URL(response.url()).pathname===creationPath&&response.request().method()==='POST');
  await ownerPanel.getByRole('button',{name:'Enviar solicitud',exact:true}).click();
  const createdResponse=await creationResponse;assert.equal(createdResponse.status(),201);
  const created=await createdResponse.json(),requestId=created.id;assert.ok(requestId);
  await ownerPanel.getByText(requestTitle,{exact:true}).waitFor();
  const requestCreated=(await rows('SELECT id,claim_id,policyholder_id,category,status,version FROM portal_requests WHERE agency_id=$1 AND id=$2',[ids.agency,requestId]))[0];
  assert.deepEqual(requestCreated,{id:requestId,claim_id:ids.claim,policyholder_id:ids.holder,category:'appointment',status:'new',version:1});

  const portfolioEntry=page.locator('[data-staff-portfolio-open]');await portfolioEntry.focus();
  assert.equal(await page.evaluate(()=>document.activeElement?.dataset?.staffPortfolioOpen!==undefined),true,'keyboard traversal begins at the visible portfolio action');
  const portalKeyboardPath=[];let reachedPortalInbox=false;
  for(let step=0;step<16;step++){
    await page.keyboard.press('Tab');
    const focused=await page.evaluate(()=>{
      const node=document.activeElement,rect=node?.getBoundingClientRect(),style=node?getComputedStyle(node):null;
      return{tag:node?.tagName??'',label:(node?.textContent??'').trim(),visible:Boolean(rect&&rect.width>0&&rect.height>0&&style?.visibility!=='hidden'&&style?.display!=='none'),disabled:Boolean(node?.disabled),portalInbox:node?.dataset?.staffPortalInboxOpen!==undefined};
    });
    assert.equal(focused.visible,true,'each Tab step lands on a visible control');
    assert.equal(focused.disabled,false,'each Tab step lands on an enabled control');
    assert.equal(focused.tag,'BUTTON','the traversal follows visible Staff menu actions');
    portalKeyboardPath.push(focused.label);
    if(focused.portalInbox){reachedPortalInbox=true;break;}
  }
  assert.equal(reachedPortalInbox,true,`Portal requests is reachable from Portfolio within 16 Tab steps: ${portalKeyboardPath.join(' → ')}`);
  await page.keyboard.press('Enter');
  const inbox=page.locator('[data-staff-portal-inbox]');await inbox.waitFor();
  const selectInbox=async status=>{
    await inbox.locator('[data-portal-inbox-focus="claim"]').selectOption(ids.claim);
    await inbox.locator('[data-portal-inbox-focus="status"]').selectOption(status);
    await inbox.locator('[data-portal-inbox-focus="apply"]').click();
    await inbox.locator(`[data-portal-inbox-focus="request:${requestId}"]`).waitFor();
  };
  await selectInbox('new');
  assert.equal(await inbox.locator('[data-portal-inbox-focus="write-edit"]').count(),0,'read permission alone does not expose writes');
  assert.equal(await inbox.locator('[data-portal-inbox-focus="write-schedule"]').count(),0);
  await inbox.locator(`[data-portal-inbox-focus="request:${requestId}"]`).focus();await page.keyboard.press('Enter');
  await inbox.locator(`[data-portal-inbox-detail="${requestId}"]`).waitFor();
  const requestDetail=inbox.locator(`[data-portal-inbox-detail="${requestId}"]`);
  await requestDetail.locator('[data-portal-inbox-body]').waitFor();
  assert.ok((await requestDetail.innerText()).includes(requestBody));

  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,capsRequestWrite]);
  await inbox.locator('[data-portal-inbox-focus="refresh"]').click();
  await inbox.locator('[data-portal-inbox-focus="claim"]').waitFor();
  await selectInbox('all');await inbox.locator(`[data-portal-inbox-focus="request:${requestId}"]`).focus();await page.keyboard.press('Enter');
  await inbox.locator('[data-portal-inbox-focus="write-edit"]').waitFor();
  assert.equal(await inbox.locator('[data-portal-inbox-focus="write-schedule"]').count(),0,'portal request write does not grant calendar write');
  await inbox.locator('[data-portal-inbox-focus="write-edit"]').focus();await page.keyboard.press('Enter');
  await inbox.locator('[data-portal-inbox-focus="write-field:status"]').selectOption('in_review');
  await inbox.locator('[data-portal-inbox-focus="write-review"]').click();
  await inbox.locator('[data-portal-inbox-focus="write-confirm"]').waitFor();
  await inbox.locator('[data-portal-inbox-focus="write-confirm"]').focus();await page.keyboard.press('Enter');
  await inbox.locator('[data-portal-write-message="saved"]').waitFor();
  assert.equal((await rows('SELECT status,version FROM portal_requests WHERE agency_id=$1 AND id=$2',[ids.agency,requestId]))[0].status,'in_review');
  assert.equal(await inbox.locator('[data-portal-inbox-focus="write-schedule"]').count(),0);

  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,capsAll]);
  await inbox.locator('[data-portal-inbox-focus="refresh"]').click();
  await inbox.locator('[data-portal-inbox-focus="claim"]').waitFor();
  await selectInbox('all');await inbox.locator(`[data-portal-inbox-focus="request:${requestId}"]`).focus();await page.keyboard.press('Enter');
  await inbox.locator('[data-portal-inbox-focus="write-schedule"]').waitFor();

  const day=(delta)=>new Date(Date.now()+delta*86400000).toISOString().slice(0,10);
  const startsLocal=`${day(45)}T09:30`,endsLocal=`${day(45)}T10:15`,movedStartsLocal=`${day(45)}T14:45`,movedEndsLocal=`${day(45)}T15:30`;
  const startsUtc=calendarInputToUtc(startsLocal,agencyZone),endsUtc=calendarInputToUtc(endsLocal,agencyZone);
  const movedStartsUtc=calendarInputToUtc(movedStartsLocal,agencyZone),movedEndsUtc=calendarInputToUtc(movedEndsLocal,agencyZone);
  const startsUtcDb=postgresUtc(startsUtc),endsUtcDb=postgresUtc(endsUtc),movedStartsUtcDb=postgresUtc(movedStartsUtc),movedEndsUtcDb=postgresUtc(movedEndsUtc);
  await inbox.locator('[data-portal-inbox-focus="write-schedule"]').focus();await page.keyboard.press('Enter');
  await inbox.locator('[data-portal-inbox-focus="write-field:title"]').fill(appointmentTitle);
  await inbox.locator('[data-portal-inbox-focus="write-field:startsAt"]').fill(startsLocal);
  await inbox.locator('[data-portal-inbox-focus="write-field:endsAt"]').fill(endsLocal);
  await inbox.locator('[data-portal-inbox-focus="write-field:location"]').fill(appointmentLocation);
  await inbox.locator('[data-portal-inbox-focus="write-field:description"]').fill(appointmentDescription);
  await inbox.locator('[data-portal-inbox-focus="write-review"]').click();
  const review=inbox.locator('[data-portal-write-form="schedule"]');await review.waitFor();
  const reviewText=await review.innerText();assert.match(reviewText,/Agency time zone.*America\/Chicago/s);
  assert.ok(reviewText.includes(startsUtc));assert.ok(reviewText.includes(endsUtc));assert.ok(reviewText.includes(appointmentLocation));
  const reviewShot=path.join(evidence,'portal-schedule-review-320.png');await page.screenshot({path:reviewShot,fullPage:true});
  const preScheduleAuditIds=(await rows('SELECT id FROM audit_events WHERE agency_id=$1 AND object_id=$2',[ids.agency,requestId])).map(row=>row.id);

  const schedulePath=`/v1/claims/${ids.claim}/portal-requests/${requestId}/schedule`;
  const lostScheduleAcknowledgement=loseWriteAcknowledgement(schedulePath);
  await inbox.locator('[data-portal-inbox-focus="write-confirm"]').focus();await page.keyboard.press('Enter');
  const actualSchedule=await lostScheduleAcknowledgement;assert.equal(actualSchedule.statusCode,201);
  const scheduleReceipt=JSON.parse(actualSchedule.body.toString('utf8'));
  await inbox.locator('[data-portal-inbox-focus="write-result"]').waitFor();
  const markerKey=`ocs.staff-portal-write.v1:${ids.agency}:${session.membershipId}`;
  const marker=await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),markerKey);
  assert.equal(marker.kind,'schedule');assert.equal(marker.requestId,requestId);assert.equal(marker.expectedVersion,2);
  assert.ok(!JSON.stringify(marker).includes(requestBody));assert.ok(!JSON.stringify(marker).includes(appointmentDescription));
  assert.ok(scheduleReceipt?.id);const eventId=scheduleReceipt.id;
  const initialEvent=(await rows(`SELECT id,claim_id,event_type,status,version,title,location,
      to_char(starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "startsAtUtc",
      to_char(ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "endsAtUtc"
    FROM calendar_events WHERE agency_id=$1 AND id=$2`,[ids.agency,eventId]))[0];
  assert.equal(initialEvent.id,eventId);assert.equal(initialEvent.claim_id,ids.claim);assert.equal(initialEvent.event_type,'appointment');
  assert.equal(initialEvent.status,'scheduled');assert.equal(initialEvent.version,1);assert.equal(initialEvent.title,appointmentTitle);
  assert.equal(scheduleReceipt.startsAt,startsUtcDb);assert.equal(scheduleReceipt.endsAt,endsUtcDb);
  assert.equal(initialEvent.startsAtUtc,startsUtcDb);assert.equal(initialEvent.endsAtUtc,endsUtcDb);
  const scheduledRequest=(await rows('SELECT status,version,calendar_event_id AS "eventId",public_response AS response FROM portal_requests WHERE agency_id=$1 AND id=$2',[ids.agency,requestId]))[0];
  assert.equal(scheduledRequest.status,'answered');assert.equal(scheduledRequest.version,3);assert.equal(scheduledRequest.eventId,eventId);
  const scheduleAuditAll=await rows(`SELECT id,event_type,object_type,object_id,occurred_at FROM audit_events WHERE agency_id=$1 AND object_id=ANY($2::uuid[]) AND event_type IN('calendar_event.created','portal_request.updated') ORDER BY event_type`,[ids.agency,[eventId,requestId]]);
  const scheduleAudit=scheduleAuditAll.filter(item=>!preScheduleAuditIds.includes(item.id));
  assert.equal(scheduleAudit.length,2);assert.deepEqual(scheduleAudit.map(v=>v.event_type).sort(),['calendar_event.created','portal_request.updated']);
  assert.equal(scheduleAudit.find(item=>item.event_type==='calendar_event.created').object_id,eventId);
  assert.equal(scheduleAudit.find(item=>item.event_type==='portal_request.updated').object_id,requestId);
  assert.equal(scheduleAudit[0].occurred_at.getTime(),scheduleAudit[1].occurred_at.getTime(),'the event and request audit rows share the transaction timestamp');
  const appointmentCount=async()=>(await admin.query("SELECT count(*)::int n FROM calendar_events WHERE agency_id=$1 AND claim_id=$2 AND event_type='appointment'",[ids.agency,ids.claim])).rows[0].n;
  assert.equal((await appointmentCount()),2,'exactly one appointment was added beside the seeded one');

  const intentPath=`/v1/claims/${ids.claim}/portal-requests/${requestId}/write-intent`;
  const intentResponse=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname===intentPath&&url.searchParams.get('kind')==='schedule'&&response.request().method()==='GET';});
  await inbox.locator('[data-portal-inbox-focus="write-result"]').focus();await page.keyboard.press('Enter');
  const recovered=await (await intentResponse).json();assert.equal(recovered.state,'committed');assert.equal(recovered.recordId,eventId);
  await inbox.locator('[data-portal-write-message="saved"]').waitFor();
  const keyHash=createHash('sha256').update(marker.key).digest('hex');
  const schedulePosts=events.filter(event=>event.method==='POST'&&event.path===schedulePath);
  const intentGets=events.filter(event=>event.method==='GET'&&event.path===intentPath);
  assert.equal(schedulePosts.length,1);assert.equal(schedulePosts[0].status,201);assert.equal(schedulePosts[0].keyHash,keyHash);assert.equal(schedulePosts[0].lostAcknowledgement,true);
  assert.equal(intentGets.length,1);assert.equal(intentGets[0].keyHash,keyHash);
  assert.equal(await page.locator('[data-staff-portal-inbox]').evaluate(node=>getComputedStyle(node).display!=='none'),true);

  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,capsRead]);
  await inbox.locator('[data-portal-inbox-focus="refresh"]').click();
  await inbox.locator('[data-portal-inbox-focus="claim"]').waitFor();await selectInbox('all');
  await inbox.locator(`[data-portal-inbox-focus="request:${requestId}"]`).focus();await page.keyboard.press('Enter');
  const retainedRequestDetail=inbox.locator(`[data-portal-inbox-detail="${requestId}"]`);
  await retainedRequestDetail.locator('[data-portal-inbox-body]').waitFor();
  assert.ok((await retainedRequestDetail.innerText()).includes(requestTitle));
  assert.equal(await inbox.locator('[data-portal-inbox-focus="write-edit"]').count(),0,'revoking write retains the authorized request read');
  assert.equal(await inbox.locator('[data-portal-inbox-focus="write-schedule"]').count(),0);

  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency,capsAll]);
  await inbox.locator('[data-portal-inbox-focus="refresh"]').click();
  await inbox.locator('[data-portal-inbox-focus="claim"]').waitFor();await selectInbox('all');
  await inbox.locator(`[data-portal-inbox-focus="request:${requestId}"]`).focus();await page.keyboard.press('Enter');
  await inbox.locator('[data-portal-inbox-focus="write-calendar-source"]').waitFor();
  await page.waitForFunction(()=>{const node=document.querySelector('[data-portal-inbox-focus="write-calendar-source"]');return Boolean(node&&!node.disabled)});
  await reserveReadWindow(120);
  await inbox.locator('[data-portal-inbox-focus="write-calendar-source"]').focus();await page.keyboard.press('Enter');
  const calendar=page.locator('[data-staff-agency-calendar]');await calendar.waitFor();
  const source=calendar.locator('[data-cal-detail]');await source.waitFor();
  assert.ok((await source.evaluate(node=>node.parentElement.innerText)).includes(appointmentTitle));
  assert.ok(events.some(event=>event.path==='/v1/calendar/events/'+eventId&&event.method==='GET'&&event.status===200));
  assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),timezoneId);

  const openEvent=async()=>{
    const exact=calendar.locator(`[data-cal-focus="open:events:${eventId}"]`);
    await exact.waitFor();assert.equal(await exact.count(),1,'the agenda exposes the exact persisted event ID');
    const exactRead=page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/calendar/events/'+eventId&&response.request().method()==='GET');
    await exact.focus();await page.keyboard.press('Enter');
    const exactResponse=await exactRead;assert.equal(exactResponse.status(),200);
    const exactDto=await exactResponse.json();assert.equal(exactDto.id,eventId);assert.equal(exactDto.claimId,ids.claim);
    assert.equal(exactDto.version,2);assert.equal(exactDto.location,'T1423 Synthetic updated local room');
    await calendar.locator('[data-cal-detail]').waitFor();
    const detailText=await calendar.locator('[data-cal-detail]').evaluate(node=>node.parentElement.innerText);
    assert.ok(detailText.includes(appointmentTitle));
    assert.ok(detailText.includes('T1423 Synthetic updated local room'),'the exact event row reopens the reprogrammed event after the list refresh');
    return exactDto;
  };
  await calendar.locator('[data-cal-focus="command:edit"]').focus();await page.keyboard.press('Enter');
  await calendar.locator('[name="command-startsAt"]').fill(movedStartsLocal);
  await calendar.locator('[name="command-endsAt"]').fill(movedEndsLocal);
  await calendar.locator('[name="command-location"]').fill('T1423 Synthetic updated local room');
  await calendar.locator('[data-cal-focus="command:review"]').click();
  const editReview=calendar.locator('[data-cal-focus="command:confirm"]');await editReview.waitFor();
  const editReviewText=await calendar.locator('.agency-calendar-command').innerText();
  assert.ok(editReviewText.includes(movedStartsUtc));assert.ok(editReviewText.includes(movedEndsUtc));
  const editWrite=page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/calendar/events/'+eventId&&response.request().method()==='PATCH');
  await editReview.focus();await page.keyboard.press('Enter');
  assert.equal((await editWrite).status(),200);
  await calendar.getByText('The change was confirmed. Do not submit it again.',{exact:true}).waitFor();
  const movedEvent=(await rows(`SELECT id,status,version,location,
      to_char(starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "startsAtUtc",
      to_char(ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "endsAtUtc"
    FROM calendar_events WHERE agency_id=$1 AND id=$2`,[ids.agency,eventId]))[0];
  assert.deepEqual(movedEvent,{id:eventId,status:'scheduled',version:2,location:'T1423 Synthetic updated local room',startsAtUtc:movedStartsUtcDb,endsAtUtc:movedEndsUtcDb});
  const requestAfterMove=(await rows('SELECT status,version,calendar_event_id AS "eventId",public_response AS response FROM portal_requests WHERE agency_id=$1 AND id=$2',[ids.agency,requestId]))[0];
  assert.equal(requestAfterMove.status,'answered');assert.equal(requestAfterMove.eventId,eventId);assert.equal(requestAfterMove.version,4);
  assert.match(requestAfterMove.response,/actualizó la cita/i);assert.match(requestAfterMove.response,/America\/Chicago/);

  const reopenOwner=async()=>{
    if(await ownerPage.locator('[data-portal-claim-workspace]').count())await ownerPage.locator('[data-portal-claim-workspace]').getByRole('button',{name:'Cerrar detalle',exact:true}).click();
    return openPortal(ownerPage,claimNumber);
  };
  await reserveReadWindow(60);
  let refreshedOwner=await reopenOwner();
  const appointmentPart=refreshedOwner.locator('[data-portal-claim-part="appointments"]');
  const expectedPortalRange=dates=>{
    const f=new Intl.DateTimeFormat('es-US',{timeZone:timezoneId,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'longOffset'});
    return `${f.format(new Date(dates.startsAt))} – ${f.format(new Date(dates.endsAt))}`;
  };
  const portalRangeAfterMove=expectedPortalRange({startsAt:movedStartsUtc,endsAt:movedEndsUtc});
  await appointmentPart.getByText(appointmentTitle,{exact:true}).waitFor();
  assert.ok((await appointmentPart.innerText()).includes(appointmentTitle));
  assert.ok((await appointmentPart.innerText()).includes(portalRangeAfterMove));
  assert.ok((await appointmentPart.innerText()).includes('T1423 Synthetic updated local room'));
  const requestsPart=refreshedOwner.locator('[data-portal-claim-part="requests"]');
  assert.ok((await requestsPart.innerText()).includes(requestTitle));
  assert.match(await requestsPart.innerText(),/La agencia actualizó la cita/);
  await reserveReadWindow(60);await coPage.goto(origin+'/#portal');
  let coPanel=await openPortal(coPage,claimNumber);
  const coProjection=await coPanel.innerText();
  for(const privateValue of [requestTitle,requestBody,appointmentTitle,appointmentLocation,'T1423 Synthetic updated local room',appointmentDescription])assert.ok(!coProjection.includes(privateValue),`cotitular must not receive ${privateValue}`);
  assert.match(await coPanel.locator('[data-portal-claim-part="appointments"]').innerText(),/No hay registros disponibles/);
  assert.match(await coPanel.locator('[data-portal-claim-part="requests"]').innerText(),/No hay registros disponibles/);
  assert.ok(coPublicRows.some(item=>item.path==='/v1/portal/claims/'+ids.claim+'/requests'&&item.status===200));
  assert.ok(coPublicRows.some(item=>item.path==='/v1/portal/claims/'+ids.claim+'/appointments'&&item.status===200));
  for(const item of coPublicRows){assert.deepEqual(item.body.items,[]);for(const privateValue of [requestTitle,requestBody,appointmentTitle,appointmentLocation,appointmentDescription])assert.ok(!JSON.stringify(item.body).includes(privateValue));}
  assert.equal(co.wire.filter(item=>item.method==='POST').length,0);

  await reserveReadWindow(60);const reprogrammedEvent=await openEvent();
  await calendar.locator('[data-cal-focus="command:cancel"]').focus();await page.keyboard.press('Enter');
  await calendar.locator('[data-cal-focus="command:confirm"]').waitFor();
  const cancelWrite=page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/calendar/events/'+eventId&&response.request().method()==='DELETE');
  await calendar.locator('[data-cal-focus="command:confirm"]').focus();await page.keyboard.press('Enter');
  assert.equal((await cancelWrite).status(),200);
  await calendar.getByText('The change was confirmed. Do not submit it again.',{exact:true}).waitFor();
  const cancelledEvent=(await rows(`SELECT id,status,version,
      to_char(starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "startsAtUtc",
      to_char(ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "endsAtUtc"
    FROM calendar_events WHERE agency_id=$1 AND id=$2`,[ids.agency,eventId]))[0];
  assert.deepEqual(cancelledEvent,{id:eventId,status:'cancelled',version:3,startsAtUtc:movedStartsUtcDb,endsAtUtc:movedEndsUtcDb});
  const requestAfterCancel=(await rows('SELECT status,version,calendar_event_id AS "eventId",public_response AS response FROM portal_requests WHERE agency_id=$1 AND id=$2',[ids.agency,requestId]))[0];
  assert.equal(requestAfterCancel.status,'answered');assert.equal(requestAfterCancel.eventId,eventId);assert.equal(requestAfterCancel.version,5);
  assert.match(requestAfterCancel.response,/cancelada por la agencia/i);
  await reserveReadWindow(20);refreshedOwner=await reopenOwner();
  await refreshedOwner.locator('[data-portal-claim-part="appointments"]').getByText(appointmentTitle,{exact:true}).waitFor();
  assert.match(await refreshedOwner.locator('[data-portal-claim-part="appointments"]').innerText(),/Cancelada/);
  assert.ok((await refreshedOwner.locator('[data-portal-claim-part="appointments"]').innerText()).includes(appointmentTitle));
  assert.ok((await refreshedOwner.locator('[data-portal-claim-part="appointments"]').innerText()).includes(portalRangeAfterMove));
  assert.match(await refreshedOwner.locator('[data-portal-claim-part="requests"]').innerText(),/La cita fue cancelada por la agencia/);
  await page.waitForFunction(()=>{const button=document.querySelector('[data-staff-portal-calendar-back]');return Boolean(button&&!button.disabled)});
  await page.locator('[data-staff-portal-calendar-back]').focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>{const host=document.querySelector('[data-staff-portal-inbox-host]');return Boolean(host&&!host.hidden)});
  await inbox.waitFor();
  assert.equal(await inbox.locator('[data-portal-inbox-focus="claim"]').inputValue(),ids.claim);
  assert.equal(await inbox.locator('[data-portal-inbox-focus="status"]').inputValue(),'all');
  assert.equal(await inbox.locator(`[data-portal-inbox-detail="${requestId}"]`).count(),1);
  await page.waitForFunction(()=>document.activeElement?.dataset?.portalInboxFocus==='write-calendar-source');
  normalTrafficEnd=events.length;

  const createdAudits=await rows("SELECT event_type FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='portal_request.created'",[ids.agency,requestId]);assert.equal(createdAudits.length,1);
  const updateAudits=await rows("SELECT event_type,object_id FROM audit_events WHERE agency_id=$1 AND object_id=ANY($2::uuid[]) AND event_type IN('portal_request.updated','calendar_event.created','calendar_event.updated','calendar_event.cancelled') ORDER BY event_type,object_id",[ids.agency,[requestId,eventId]]);
  assert.deepEqual(updateAudits.map(item=>item.event_type).sort(),['calendar_event.cancelled','calendar_event.created','calendar_event.updated','portal_request.updated','portal_request.updated','portal_request.updated','portal_request.updated']);
  assert.equal((await appointmentCount()),2,'reprogramming and cancellation preserve the exact original event ID');
  assert.equal((await rows('SELECT count(*)::int AS n FROM portal_requests WHERE agency_id=$1 AND id=$2',[ids.agency,requestId]))[0].n,1);
  assert.equal(fixture.providerCalls,0);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.ok(await ownerPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.ok(await coPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.ok(events.filter(event=>event.path==='/v1/claims/'+ids.claim+'/portal-requests/'+requestId+'/schedule').every(event=>event.method==='POST'));
  const normalTraffic=trafficMetrics(events.slice(normalTrafficStart,normalTrafficEnd));
  const totalTraffic=trafficMetrics(events);
  assert.ok(normalTraffic.maxRequestsPerMinute<=120,`normal 120/minute quota observed ${normalTraffic.maxRequestsPerMinute} requests in a sliding minute`);
  assert.equal(totalTraffic.rateLimited,0);
  const packageHashes={staff:{bundle,hashes},portal:{bundle:owner.portalBundle,hashes:owner.hashes,coHolderHashes:co.hashes}};
  const staffEntry=Object.entries(hashes).find(([file])=>/^assets\/staff-[^/]+\.js$/.test(file));
  const portalEntry=Object.entries(owner.hashes).find(([file])=>/^assets\/portal-public-entry-[^/]+\.js$/.test(file));
  assert.ok(staffEntry,'the Staff package served its entry JavaScript');assert.ok(portalEntry,'the Portal package served its public entry JavaScript');
  assert.equal(co.hashes[portalEntry[0]],portalEntry[1],'both titular contexts loaded identical Portal entry bytes');
  await writeFile(path.join(evidence,'portal-calendar-verified.json'),JSON.stringify({packageHashes,staffTimeZone:staffTimezoneObserved,portalTimeZone:await ownerPage.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),agencyTimeZone:agencyZone,
    servedJavaScript:{staff:{path:staffEntry[0],sha256:staffEntry[1]},portal:{path:portalEntry[0],sha256:portalEntry[1]}},
    claimId:ids.claim,requestId,eventId,requestCreatedAudits:createdAudits.length,schedulePosts:schedulePosts.length,scheduleAckGet:intentGets.length,
    sameNonceOnScheduleAndReceipt:keyHash,scheduledUtc:{startsAt:startsUtc,endsAt:endsUtc},reprogrammedUtc:{startsAt:movedStartsUtc,endsAt:movedEndsUtc},
    scheduleTransactionAudits:2,reprogramAudit:true,cancellationAudit:true,requestVersions:[1,2,3,4,5],eventVersions:[1,2,3],
    cotitularHasNoRequestOrAppointmentContent:true,writeRevokedButReadRetained:true,requestWriteAndCalendarWriteSeparated:true,
    reprogrammedEventRead:{id:reprogrammedEvent.id,version:reprogrammedEvent.version,location:reprogrammedEvent.location},
    esPortalEnStaffKeyboardEnter:true,staffKeyboardPathToPortalInbox:portalKeyboardPath,focusReturnedToExactInboxAction:true,inboxReturnedWithFilterAndFocus:true,trafficByPhase:{normalScheduleReviewReprogramCancel:normalTraffic,allRequests:totalTraffic},requestCount:events.length,maxRequestsPerMinute:totalTraffic.maxRequestsPerMinute,rateLimit429s:totalTraffic.rateLimited,
    cotitularPublicRequestReads:coPublicRows.filter(item=>item.path.endsWith('/requests')).length,cotitularPublicAppointmentReads:coPublicRows.filter(item=>item.path.endsWith('/appointments')).length,
    viewport:320,providerCalls:fixture.providerCalls,external,errors,productionEvidence:false},null,2));
  await page.screenshot({path:path.join(evidence,'portal-calendar-staff-final-320.png'),fullPage:true});
  await ownerPage.screenshot({path:path.join(evidence,'portal-calendar-portal-final-320.png'),fullPage:true});
});
