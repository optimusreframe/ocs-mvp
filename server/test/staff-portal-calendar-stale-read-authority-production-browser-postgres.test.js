import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {portalSessionForHolder,portalBrowser} from './staff-holder-removal-portal-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const contextClaim='d2315000-0000-4000-8000-000000000004';
const rows=async(sql,args=[]) => (await admin.query(sql,args)).rows;
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
const trafficMetrics=entries=>{
  const methods=Object.fromEntries(['GET','POST','PATCH','DELETE'].map(method=>[method,entries.filter(event=>event.method===method).length]));
  const ordered=entries.filter(event=>Number.isSafeInteger(event.at)).sort((a,b)=>a.at-b.at);let maxRequestsPerMinute=0,left=0;
  for(let right=0;right<ordered.length;right++){while(ordered[right].at-ordered[left].at>=60000)left++;maxRequestsPerMinute=Math.max(maxRequestsPerMinute,right-left+1);}
  return{total:entries.length,methods,rateLimited:entries.filter(event=>event.status===429).length,maxRequestsPerMinute};
};

function holdPortalAppointments(staff,page,claimId){
  const pathname=`/v1/portal/claims/${claimId}/appointments`,hold=staff.holdRead(pathname),browserOutcome=deferred();
  const onResponse=response=>{const url=new URL(response.url());if(url.pathname===pathname&&response.request().method()==='GET')browserOutcome.resolve({kind:'response',response});};
  const onFailure=request=>{const url=new URL(request.url());if(url.pathname===pathname&&request.method()==='GET')browserOutcome.resolve({kind:'failed',failure:request.failure()??''});};
  page.on('response',onResponse);page.on('requestfailed',onFailure);
  return{pathname,status:hold.received,release:hold.release,browserOutcome:browserOutcome.promise,dispose(){page.off('response',onResponse);page.off('requestfailed',onFailure);}};
}

async function beginPrivateDomWatch(page,value){
  const token=randomUUID();
  const present=await page.evaluate(({token,value})=>{
    const state={value,inserted:document.body.innerText.includes(value),lastMutation:performance.now()};
    const observer=new MutationObserver(()=>{if(document.body.innerText.includes(value))state.inserted=true;state.lastMutation=performance.now();});
    observer.observe(document.body,{childList:true,subtree:true,characterData:true});
    window.__ocsPortalLeakWatches??=new Map();window.__ocsPortalLeakWatches.set(token,{state,observer});return state.inserted;
  },{token,value});
  assert.equal(present,false,'the appointment is not in the Portal DOM while its read is pending');
  return token;
}

async function finishPrivateDomWatch(page,token){
  await page.waitForFunction(token=>{const item=window.__ocsPortalLeakWatches?.get(token);return Boolean(item&&performance.now()-item.state.lastMutation>=200)},token);
  return page.evaluate(token=>{const item=window.__ocsPortalLeakWatches?.get(token);if(!item)return null;item.observer.disconnect();window.__ocsPortalLeakWatches.delete(token);return{inserted:item.state.inserted,present:document.body.innerText.includes(item.state.value)}},token);
}

async function waitParts(panel,kinds=['welcome','requests','appointments']){
  for(const kind of kinds){const part=panel.locator(`[data-portal-claim-part="${kind}"]`);if(await part.count())await part.locator('[role="status"]').waitFor({state:'hidden'});}
}

test('Portal discards held appointment reads after claim switch, holder unlink and visibility revocation',{timeout:300000},async t=>{
  const staff=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,locale:'en-US',timezoneId:'America/Los_Angeles'});
  const {page,origin,fixture,session,events,errors,external,bundle,hashes,reserveReadWindow}=staff;
  const timezoneId='America/Los_Angeles',claimNumber='T1423-SYNTHETIC-CALENDAR',otherClaimNumber='T1423-SYNTHETIC-CONTEXT';
  await admin.query('UPDATE claims SET claim_number=$3,assignee_membership_id=$4 WHERE agency_id=$1 AND id=$2',[ids.agency,ids.claim,claimNumber,session.membershipId]);
  await admin.query('UPDATE claims SET claim_number=$3,assignee_membership_id=$4 WHERE agency_id=$1 AND id=$2',[ids.agency,contextClaim,otherClaimNumber,session.membershipId]);
  await admin.query('UPDATE agency_portal_visibility_policies SET allow_appointments=true,version=version+1 WHERE agency_id=$1',[ids.agency]);
  const portalSession=await portalSessionForHolder({admin,agencyId:ids.agency,holderId:ids.holder,app:fixture.app,origin});
  const seeded=(await rows(`SELECT e.id,e.title,pr.id AS "requestId" FROM calendar_events e JOIN portal_requests pr
    ON pr.agency_id=e.agency_id AND pr.claim_id=e.claim_id AND pr.calendar_event_id=e.id AND pr.policyholder_id=$3
    WHERE e.agency_id=$1 AND e.claim_id=$2 AND e.event_type='appointment' AND e.status='scheduled' ORDER BY e.id LIMIT 1`,[ids.agency,ids.claim,ids.holder]))[0];
  assert.ok(seeded?.id&&seeded.title&&seeded.requestId,'a linked synthetic appointment backs the retained GET response');
  const unlinkHolderId=randomUUID(),unlinkRequestId=randomUUID(),unlinkEventId=randomUUID(),unlinkTitle='Synthetic unlink appointment '+randomUUID();
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic unlink appointment holder','active')",[unlinkHolderId,ids.agency,ids.client]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,ids.claim,unlinkHolderId]);
  await admin.query(`INSERT INTO calendar_events(id,agency_id,claim_id,title,description,event_type,starts_at,ends_at,location,status,assignee_membership_id,created_by)
    VALUES($1,$2,$3,$4,'Synthetic retained appointment fixture','appointment','2027-01-21T15:30:00Z','2027-01-21T16:15:00Z','Synthetic unlink room','scheduled',$5,$6)`,
    [unlinkEventId,ids.agency,ids.claim,unlinkTitle,session.membershipId,session.principalId]);
  await admin.query(`INSERT INTO portal_requests(id,agency_id,claim_id,policyholder_id,category,title,body,status,calendar_event_id)
    VALUES($1,$2,$3,$4,'appointment','Synthetic unlink appointment request','Synthetic unlink appointment request body','answered',$5)`,
    [unlinkRequestId,ids.agency,ids.claim,unlinkHolderId,unlinkEventId]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,contextClaim,unlinkHolderId]);
  const unlinkSession=await portalSessionForHolder({admin,agencyId:ids.agency,holderId:unlinkHolderId,app:fixture.app,origin});
  const card=(target,number)=>target.locator('article').filter({has:target.getByRole('heading',{name:number,exact:true})});
  const openPortalStart=async(target,number)=>{
    await card(target,number).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();
    const panel=target.locator('[data-portal-claim-workspace]');await panel.waitFor();return panel;
  };
  const openFreshPortal=async(sessionForBrowser=portalSession)=>{
    const browser=await portalBrowser(t,{staffPage:page,session:sessionForBrowser,origin,errors,external,timezoneId});
    await browser.page.goto(origin+'/#portal');
    await card(browser.page,claimNumber).waitFor();
    return browser;
  };
  await page.goto(origin);await page.getByText('OCS Synthetic Agency A · DEMO',{exact:true}).waitFor();
  const staffTimezoneObserved=await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone);assert.equal(staffTimezoneObserved,timezoneId);
  const stressStart=events.length;

  await reserveReadWindow(120);
  const contextPortal=await openFreshPortal(),contextHold=holdPortalAppointments(staff,contextPortal.page,ids.claim);
  const contextPanel=await openPortalStart(contextPortal.page,claimNumber);
  assert.equal(await contextHold.status,200);
  await waitParts(contextPanel,['welcome','requests']);
  await card(contextPortal.page,otherClaimNumber).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();
  const otherPanel=contextPortal.page.locator('[data-portal-claim-workspace]');await otherPanel.waitFor();await waitParts(otherPanel);
  assert.ok((await otherPanel.getAttribute('aria-label')).includes(otherClaimNumber));
  const contextWatch=await beginPrivateDomWatch(contextPortal.page,seeded.title);
  contextHold.release();
  const contextOutcome=await contextHold.browserOutcome;
  if(contextOutcome.kind==='response'){assert.equal(contextOutcome.response.status(),200);await contextOutcome.response.finished();}
  else assert.match(String(contextOutcome.failure?.errorText??contextOutcome.failure),/abort|cancel/i,'changing claim aborts the pending browser fetch');
  const contextLeak=await finishPrivateDomWatch(contextPortal.page,contextWatch);assert.deepEqual(contextLeak,{inserted:false,present:false});
  assert.equal(await contextHold.status,200);
  contextHold.dispose();

  await reserveReadWindow(120);
  const linkPortal=await openFreshPortal(unlinkSession),linkHold=holdPortalAppointments(staff,linkPortal.page,ids.claim);
  const linkPanel=await openPortalStart(linkPortal.page,claimNumber);
  assert.equal(await linkHold.status,200);await waitParts(linkPanel,['welcome','requests']);
  const unlinkClient=await admin.connect();
  try{
    await unlinkClient.query('BEGIN');
    const removedRequest=await unlinkClient.query('DELETE FROM portal_requests WHERE agency_id=$1 AND claim_id=$2 AND id=$3',[ids.agency,ids.claim,unlinkRequestId]);
    assert.equal(removedRequest.rowCount,1);
    const removedLink=await unlinkClient.query('DELETE FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 AND policyholder_id=$3',[ids.agency,ids.claim,unlinkHolderId]);
    assert.equal(removedLink.rowCount,1);
    await unlinkClient.query('COMMIT');
  }catch(error){await unlinkClient.query('ROLLBACK');throw error;}finally{unlinkClient.release();}
  const linkWatch=await beginPrivateDomWatch(linkPortal.page,unlinkTitle);
  const linkScopeWait=linkPortal.page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/portal/claims/'+ids.claim+'/scope'&&response.request().method()==='GET');
  const linkClaimsWait=linkPortal.page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/portal/claims'&&response.request().method()==='GET');
  linkHold.release();
  const linkOutcome=await linkHold.browserOutcome;assert.equal(linkOutcome.kind,'response');assert.equal(linkOutcome.response.status(),200);
  const linkPayload=await linkOutcome.response.json(),retainedAppointmentInResponse=linkPayload.items.some(item=>item.id===unlinkEventId&&item.title===unlinkTitle);
  assert.ok(retainedAppointmentInResponse,'the retained 200 contains the synthetic appointment before the authority change');
  const linkScope=await linkScopeWait;assert.equal(linkScope.status(),404);
  const freshLinkPage=await linkClaimsWait;assert.equal(freshLinkPage.status(),200);const freshLinkClaims=await freshLinkPage.json();
  assert.ok(!freshLinkClaims.items.some(item=>item.id===ids.claim));
  await card(linkPortal.page,claimNumber).waitFor({state:'detached'});
  const linkLeak=await finishPrivateDomWatch(linkPortal.page,linkWatch);assert.deepEqual(linkLeak,{inserted:false,present:false});
  linkHold.dispose();
  assert.equal((await rows('SELECT id FROM calendar_events WHERE agency_id=$1 AND claim_id=$2 AND id=$3',[ids.agency,ids.claim,unlinkEventId])).length,1);
  assert.equal((await rows('SELECT id FROM portal_requests WHERE agency_id=$1 AND claim_id=$2 AND id=$3',[ids.agency,ids.claim,seeded.requestId])).length,1,
    'the original holder and appointment request remain unchanged');
  assert.equal((await rows('SELECT policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 AND policyholder_id=$3',[ids.agency,ids.claim,unlinkHolderId])).length,0);
  assert.equal((await rows('SELECT id FROM portal_requests WHERE agency_id=$1 AND claim_id=$2 AND id=$3',[ids.agency,ids.claim,unlinkRequestId])).length,0,
    'the synthetic request is removed in the same authority fixture change because its composite FK requires the holder link');
  assert.ok(freshLinkClaims.items.some(item=>item.id===contextClaim),'the same Portal session retains another claim');
  const otherClaimScopeWait=linkPortal.page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/portal/claims/'+contextClaim+'/scope'&&response.request().method()==='GET');
  await card(linkPortal.page,otherClaimNumber).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();
  const otherClaimScope=await otherClaimScopeWait;assert.equal(otherClaimScope.status(),200);
  await linkPortal.page.locator('[data-portal-claim-workspace]').waitFor();

  await reserveReadWindow(120);
  const visibilityPortal=await openFreshPortal(),visibilityHold=holdPortalAppointments(staff,visibilityPortal.page,ids.claim);
  const visibilityPanel=await openPortalStart(visibilityPortal.page,claimNumber);
  assert.equal(await visibilityHold.status,200);await waitParts(visibilityPanel,['welcome','requests']);
  await admin.query('UPDATE agency_portal_visibility_policies SET allow_appointments=false,version=version+1 WHERE agency_id=$1',[ids.agency]);
  const disabledVersion=(await rows('SELECT version FROM agency_portal_visibility_policies WHERE agency_id=$1',[ids.agency]))[0].version;
  const visibilityWatch=await beginPrivateDomWatch(visibilityPortal.page,seeded.title);
  const visibilityScopeWait=visibilityPortal.page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/portal/claims/'+ids.claim+'/scope'&&response.request().method()==='GET');
  const visibilityClaimsWait=visibilityPortal.page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/portal/claims'&&response.request().method()==='GET');
  visibilityHold.release();
  const visibilityOutcome=await visibilityHold.browserOutcome;assert.equal(visibilityOutcome.kind,'response');assert.equal(visibilityOutcome.response.status(),200);
  const visibilityPayload=await visibilityOutcome.response.json();assert.ok(visibilityPayload.items.some(item=>item.title===seeded.title));
  const visibilityScope=await visibilityScopeWait;assert.equal(visibilityScope.status(),200);const visibilityProof=await visibilityScope.json();assert.equal(visibilityProof.visibilityVersion,disabledVersion);
  const freshVisibility=await visibilityClaimsWait;assert.equal(freshVisibility.status(),200);const visibilityPage=await freshVisibility.json();
  assert.equal(visibilityPage.visibility.appointments,false);assert.ok(visibilityPage.items.some(item=>item.id===ids.claim));
  await card(visibilityPortal.page,claimNumber).waitFor();
  await card(visibilityPortal.page,claimNumber).locator('[data-portal-claim-workspace]').waitFor({state:'detached'});
  const visibilityLeak=await finishPrivateDomWatch(visibilityPortal.page,visibilityWatch);assert.deepEqual(visibilityLeak,{inserted:false,present:false});
  visibilityHold.dispose();
  await admin.query('UPDATE agency_portal_visibility_policies SET allow_appointments=true,version=version+1 WHERE agency_id=$1',[ids.agency]);

  assert.equal(contextPortal.wire.filter(item=>item.method==='POST').length,0);
  assert.equal(linkPortal.wire.filter(item=>item.method==='POST').length,0);
  assert.equal(visibilityPortal.wire.filter(item=>item.method==='POST').length,0);
  assert.equal(fixture.providerCalls,0);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  for(const browser of [contextPortal,linkPortal,visibilityPortal])assert.ok(await browser.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const stressTraffic=trafficMetrics(events.slice(stressStart)),allTraffic=trafficMetrics(events);
  assert.ok(stressTraffic.maxRequestsPerMinute<=120);assert.equal(stressTraffic.rateLimited,0);assert.equal(allTraffic.rateLimited,0);
  const portalEntry=Object.entries(contextPortal.hashes).find(([file])=>/^assets\/portal-public-entry-[^/]+\.js$/.test(file));assert.ok(portalEntry);
  for(const browser of [linkPortal,visibilityPortal])assert.equal(browser.hashes[portalEntry[0]],portalEntry[1]);
  const proof={staffTimeZone:staffTimezoneObserved,portalTimeZones:await Promise.all([contextPortal,linkPortal,visibilityPortal].map(browser=>browser.page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone))),agencyTimeZone:'America/Chicago',
    bundles:{staff:{bundle,hashes},portal:{bundle:contextPortal.portalBundle,entry:portalEntry[0],sha256:portalEntry[1],allPagesIdentical:true}},
    claimId:ids.claim,contextClaimId:contextClaim,seededEventId:seeded.id,requestId:seeded.requestId,
    unlinkHolderId,unlinkEventId,unlinkRequestId,unlinkRequestRemovedForCompositeForeignKey:true,
    retainedResponses:{claimSwitch:{serverStatus:await contextHold.status,browserOutcome:contextOutcome.kind,neverInserted:contextLeak.inserted===false},
    holderRevocation:{serverStatus:await linkHold.status,browserStatus:linkOutcome.response.status(),retainedPayloadContainsAppointment:retainedAppointmentInResponse,
      scopeStatus:linkScope.status(),freshListOmitsClaim:!freshLinkClaims.items.some(item=>item.id===ids.claim),sameSessionOtherClaimScopeStatus:otherClaimScope.status(),
      syntheticRequestAndLinkRemovedInOneTransaction:true,eventRetained:true,sessionIdentityUnchanged:true,neverInserted:linkLeak.inserted===false},
      visibilityRevocation:{serverStatus:await visibilityHold.status,browserStatus:visibilityOutcome.response.status(),scopeStatus:visibilityScope.status(),visibilityVersion:visibilityProof.visibilityVersion,appointmentsDisabledInFreshList:visibilityPage.visibility.appointments===false,neverInserted:visibilityLeak.inserted===false}},
    trafficByPhase:{authorityRevocationStress:stressTraffic,allRequests:allTraffic},requestCount:events.length,rateLimit429s:allTraffic.rateLimited,
    viewport:320,providerCalls:fixture.providerCalls,external,errors,productionEvidence:false};
  await writeFile(path.join(evidence,'portal-calendar-stale-read-verified.json'),JSON.stringify(proof,null,2));
});
