import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {seedStaffPortfolioSharedView} from './staff-portfolio-shared-view-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const openPortfolioSelector='[data-staff-portfolio-open]';
const querySelector='input[type=search][name=q]';
const statusSelector='[data-staff-portfolio-status]';
const sortSelector='[data-staff-portfolio-sort]';
const personalRoot='[data-staff-portfolio-personal-views]';
const press=async locator=>{await locator.focus();await locator.press('Enter')};
const observedClaimBodies=new WeakMap();
async function captureClaimBodies(page){
 await page.route('**/v1/claims',async route=>{
  if(route.request().method()!=='GET'){await route.continue();return;}
  const response=await route.fetch(),payload=await response.body();
  let body;try{body=JSON.parse(payload.toString('utf8'));}catch{}
  observedClaimBodies.set(route.request(),body);
  await route.fulfill({response,body:payload});
 });
}
const sharedControl=(page,key)=>page.locator(`[data-shared-view-focus="${key}"]`);
const personalControl=(page,key)=>page.locator(`[data-personal-view-focus="${key}"]`);
const isResponse=(response,{method='GET',pathname,query={}})=>{
 if(response.request().method()!==method)return false;
 const url=new URL(response.url());
 return url.pathname===pathname&&Object.entries(query).every(([key,value])=>url.searchParams.get(key)===value);
};
const claimsRead=({query,status='open',sort='loss_date_desc',customKeys=[]})=>response=>{
 if(response.request().method()!=='GET')return false;
 const url=new URL(response.url());
 return url.pathname==='/v1/claims'&&url.searchParams.get('q')===query
  &&url.searchParams.get('status')===status&&url.searchParams.get('sort')===sort
  &&url.searchParams.get('cursor')===null
  &&customKeys.every(key=>url.searchParams.get('customFields')?.split(',').includes(key));
};
async function json(response,status=200){
 if(response.status()!==status)assert.equal(response.status(),status,await response.text());
 const request=response.request();
 if(observedClaimBodies.has(request)){
  const captured=observedClaimBodies.get(request);assert.notEqual(captured,undefined,'the claims response body was captured before browser navigation');return captured;
 }
 return response.json();
}
async function openPortfolio(page,origin){
 await page.goto(origin);await press(page.locator(openPortfolioSelector));
 await page.locator(personalRoot).waitFor();await page.locator(querySelector).waitFor();
 await page.locator('[data-shared-view-open]').waitFor();
}
async function filterPortfolio(page,query,{status='open',sort='loss_date_desc'}={}){
 await page.locator(querySelector).fill(query);await page.locator(statusSelector).selectOption(status);
 await page.locator(sortSelector).selectOption(sort);
 const response=page.waitForResponse(claimsRead({query,status,sort}));
 await page.locator('form.ocs-staff-portfolio-controls button[type=submit]').click();
 return json(await response);
}
async function openSharedViews(page){
 const pending=page.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views',query:{audience:'received'}}));
 await page.locator('[data-shared-view-open]').click();
 await page.locator('[data-shared-views]').waitFor();
 await json(await pending);
}
async function waitEnabled(page,key){
 await page.waitForFunction(value=>{const node=document.querySelector(`[data-shared-view-focus="${value}"]`);return Boolean(node&&!node.disabled)},key);
}
async function showOwnerColumns(page,data){
 const keys=[data.sharedKey,data.ownerOnlyKey];
 for(const key of keys)await personalControl(page,`column-custom:${key}`).check();
 const pending=page.waitForResponse(claimsRead({query:data.query,customKeys:keys}));
 await personalControl(page,'showColumns').click();
 const body=await json(await pending);
 assert.ok(body.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.ok(body.customFieldColumns.some(field=>field.fieldKey===data.ownerOnlyKey));
 for(const fieldKey of keys){const field=body.customFieldColumns.find(value=>value.fieldKey===fieldKey);await page.getByRole('columnheader',{name:field.label,exact:true}).waitFor();}
 return body;
}

test('Dedicated shared portfolio applies recipient scope and field policy, then rejects and removes a revoked grant',{timeout:180000},async t=>{
 const run=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,locale:'es-ES'});
 const {page,session,origin,bundle,hashes,events,errors,external,fixture,reserveReadWindow,holdRead}=run;
 const recipientSession=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,
  upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin,role:'assistant'});
 t.after(()=>recipientSession.close());
 const browser=page.context().browser();
 const recipientContext=await browser.newContext({ignoreHTTPSErrors:true,locale:'es-ES',viewport:{width:320,height:900}});
 t.after(()=>recipientContext.close());
 await recipientSession.installBrowserSession(recipientContext);
 const recipientErrors=[],recipientExternal=[];
 await recipientContext.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();
  recipientExternal.push(url.origin);return route.abort();
 });
 const recipientPage=await recipientContext.newPage();recipientPage.setDefaultTimeout(7500);
 recipientPage.on('pageerror',error=>recipientErrors.push(error.message));
 await captureClaimBodies(page);await captureClaimBodies(recipientPage);

 const capability=await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read'],version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(capability.rowCount,2);
 const policies=await admin.query("UPDATE agency_access_policies SET claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(policies.rowCount,2);
 const data=await seedStaffPortfolioSharedView({admin,agencyId:ids.agency,templateClaimId:ids.claim,
  ownerActorId:session.principalId,ownerMembershipId:session.membershipId,
  recipientActorId:recipientSession.principalId,recipientMembershipId:recipientSession.membershipId});
 assert.notEqual(session.membershipId,recipientSession.membershipId);
 const allIds=[...data.ownerRows,...data.recipientRows,...data.closedRows,...data.decoyRows].map(row=>row.id);
 const claimSnapshot=()=>admin.query('SELECT id,claim_number,status,version,custom_values FROM claims WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id',[ids.agency,allIds]);
 const baseline=(await claimSnapshot()).rows;

 await openPortfolio(page,origin);
 const ownerPage=await filterPortfolio(page,data.query);
 assert.deepEqual(ownerPage.items.map(row=>row.id),data.ownerRows.map(row=>row.id));
 assert.ok(ownerPage.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.ok(ownerPage.customFieldColumns.some(field=>field.fieldKey===data.ownerOnlyKey));
 const ownerProjection=await showOwnerColumns(page,data);
 assert.ok(ownerProjection.items[0].customFields[data.sharedKey].startsWith(data.query+'-OWNER-SHARED-'));
 assert.ok(ownerProjection.items[0].customFields[data.ownerOnlyKey].startsWith(data.query+'-OWNER-PRIVATE-'));
 let ownerText=await page.locator('body').innerText();
 assert.match(ownerText,new RegExp(data.sharedLabel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
 assert.match(ownerText,new RegExp(data.ownerOnlyLabel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));

 await openSharedViews(page);
 const ownedList=page.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views',query:{audience:'owned'}}));
 await sharedControl(page,'owned').click();assert.deepEqual((await json(await ownedList)).items,[]);
 const recipientsRead=page.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views/recipients'}));
 await sharedControl(page,'loadRecipients').click();const recipients=await json(await recipientsRead);
 assert.ok(recipients.items.some(person=>person.membershipId===recipientSession.membershipId&&person.role==='assistant'));
 await sharedControl(page,`person-${recipientSession.membershipId}`).check();
 await sharedControl(page,'name').fill(data.query+' recipient portfolio');
 await waitEnabled(page,'publish');await sharedControl(page,'publish').click();
 await page.locator('[data-shared-view-focus="confirmPublish"]').waitFor();
 const publishResponse=page.waitForResponse(response=>isResponse(response,{method:'POST',pathname:'/v1/shared-claim-views'}));
 await sharedControl(page,'confirmPublish').click();
 const published=await json(await publishResponse,201);
 assert.equal(published.access,'owner');
 assert.equal(published.configuration.q,data.query);assert.equal(published.configuration.status,'open');
 assert.equal(published.configuration.sort,'loss_date_desc');
 assert.ok(published.configuration.columns.includes('custom:'+data.sharedKey));
 assert.ok(published.configuration.columns.includes('custom:'+data.ownerOnlyKey));
 const stored=(await admin.query('SELECT owner_membership_id AS owner,configuration,status FROM staff_shared_views WHERE agency_id=$1 AND id=$2',[ids.agency,published.id])).rows[0];
 assert.equal(stored.owner,session.membershipId);assert.equal(stored.status,'active');
 assert.deepEqual(stored.configuration,published.configuration);
 const grant=(await admin.query('SELECT id,status,version,recipient_membership_id AS recipient FROM staff_shared_view_grants WHERE agency_id=$1 AND view_id=$2',[ids.agency,published.id])).rows[0];
 assert.ok(grant);assert.equal(grant.status,'active');assert.equal(grant.recipient,recipientSession.membershipId);
 await sharedControl(page,`revoke-${grant.id}`).waitFor();

 await reserveReadWindow(50);
 await openPortfolio(recipientPage,origin);
 await openSharedViews(recipientPage);
 const receivedRefresh=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views',query:{audience:'received'}}));
 await sharedControl(recipientPage,'received').click();
 const received=await json(await receivedRefresh);
 assert.deepEqual(received.items.map(row=>row.id),[published.id]);
 await sharedControl(recipientPage,'choose').selectOption(published.id);
 const selectedRead=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views/'+published.id}));
 assert.equal((await selectedRead).status(),200);
 await waitEnabled(recipientPage,'apply');
 const freshApplyRead=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views/'+published.id}));
 const recipientClaimsRead=recipientPage.waitForResponse(claimsRead({query:data.query,customKeys:[data.sharedKey,data.ownerOnlyKey]}));
 await sharedControl(recipientPage,'apply').click();
 assert.equal((await freshApplyRead).status(),200);
 const applied=await json(await recipientClaimsRead);
 const expected=(await admin.query('SELECT id,custom_values->>$3 AS marker FROM claims WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY loss_date DESC,id DESC',[ids.agency,data.recipientRows.map(row=>row.id),data.sharedKey])).rows;
 assert.deepEqual(applied.items.map(row=>row.id),expected.map(row=>row.id),'the recipient sees its own matching rows in the shared sort order');
 assert.equal(applied.items.length,2);
 assert.ok(applied.items.every(row=>!data.ownerRows.some(owner=>owner.id===row.id)));
 assert.ok(applied.items.every(row=>!data.closedRows.some(closed=>closed.id===row.id)));
 assert.ok(applied.items.every(row=>!data.decoyRows.some(decoy=>decoy.id===row.id)));
 assert.ok(applied.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.ok(!applied.customFieldColumns.some(field=>field.fieldKey===data.ownerOnlyKey));
 assert.deepEqual(applied.items.map(row=>row.customFields[data.sharedKey]),expected.map(row=>row.marker));
 assert.ok(applied.items.every(row=>!Object.hasOwn(row.customFields,data.ownerOnlyKey)));
 assert.equal(await recipientPage.locator(querySelector).inputValue(),data.query);
 assert.equal(await recipientPage.locator(statusSelector).inputValue(),'open');
 assert.equal(await recipientPage.locator(sortSelector).inputValue(),'loss_date_desc');
 await recipientPage.getByRole('columnheader',{name:data.sharedLabel,exact:true}).waitFor();
 let recipientText=await recipientPage.locator('body').innerText();
 assert.ok(expected.every(row=>recipientText.includes(row.marker)));
 assert.ok(!recipientText.includes(data.ownerOnlyLabel));
 assert.ok(!recipientText.includes(data.query+'-OWNER-PRIVATE-001'));
 assert.ok(!recipientText.includes(data.query+'-OWNER-001'));
 assert.equal(await recipientPage.locator('[data-staff-claim-open]').count(),2);

 const decoyQuery=data.decoyRows[0].claim_number;
 const decoyPage=await filterPortfolio(recipientPage,decoyQuery);
 assert.deepEqual(decoyPage.items.map(row=>row.id),[data.decoyRows[0].id]);
 assert.equal(await recipientPage.locator(querySelector).inputValue(),decoyQuery);
 const refreshBeforeRace=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views',query:{audience:'received'}}));
 await sharedControl(recipientPage,'received').click();
 assert.deepEqual((await json(await refreshBeforeRace)).items.map(row=>row.id),[published.id]);
 const selectBeforeRace=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views/'+published.id}));
 await sharedControl(recipientPage,'choose').selectOption(published.id);
 assert.equal((await selectBeforeRace).status(),200);
 await waitEnabled(recipientPage,'apply');

 const revokeResponse=page.waitForResponse(response=>isResponse(response,{method:'DELETE',pathname:`/v1/shared-claim-views/${published.id}/grants/${grant.id}`}));
 const held=holdRead('/v1/shared-claim-views/'+published.id);
 const staleApplyResponse=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views/'+published.id}));
 const recipientClaimsBeforeRace=events.filter(event=>event.path==='/v1/claims'&&event.membership===recipientSession.membershipId).length;
 await sharedControl(recipientPage,'apply').click();
 assert.equal(await held.received,200,'the first shared-view read was authorized and emitted before revocation');
 assert.equal(await recipientPage.locator(querySelector).inputValue(),decoyQuery,'the held response has not changed recipient filters');
 await sharedControl(page,`revoke-${grant.id}`).click();
 await page.locator('[data-shared-view-focus="confirmRevoke"]').waitFor();
 await sharedControl(page,'confirmRevoke').click();
 const revokeHttp=await revokeResponse;const revoked=await json(revokeHttp);
 assert.equal(revoked.status,'revoked');assert.equal(revoked.version,2);
 const revokedRow=(await admin.query('SELECT status,version FROM staff_shared_view_grants WHERE agency_id=$1 AND id=$2',[ids.agency,grant.id])).rows[0];
 assert.deepEqual(revokedRow,{status:'revoked',version:2});
 const deniedRead=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views/'+published.id})&&response.status()===404,{timeout:2500}).catch(()=>null);
 held.release();
 const stale=await staleApplyResponse;assert.equal(stale.status(),200,'the held response is the pre-revocation response');
 const denied=await deniedRead;
 if(!denied){
  const laterClaims=events.filter(event=>event.path==='/v1/claims'&&event.membership===recipientSession.membershipId);
  const observation={bundle,sharedViewId:published.id,grantId:grant.id,preRevocationReadStatus:stale.status(),postRevocationReadStatus:null,
   recipientQuery:await recipientPage.locator(querySelector).inputValue(),claimReadsBefore:recipientClaimsBeforeRace,claimReadsAfter:laterClaims.length,
   claimReadRequestsAfter:laterClaims.slice(recipientClaimsBeforeRace).map(({path,status,membership})=>({path,status,membership})),
   ownerRevokedGrant:(await admin.query('SELECT status,version FROM staff_shared_view_grants WHERE id=$1',[grant.id])).rows[0]};
  await writeFile(path.join(evidence,'race-reproduction.json'),JSON.stringify(observation,null,2));
  assert.equal(laterClaims.length,recipientClaimsBeforeRace,'the controller must reject the delayed pre-revocation 200 before dispatching another claims read');
  assert.fail('The revoked shared view must be revalidated after a delayed 200.');
 }
 assert.equal(denied.status(),404,'the controller revalidates the shared grant after receiving a delayed 200');
 await recipientPage.waitForFunction(id=>document.querySelector('[data-shared-view-focus="choose"]')?.value===''&&!Array.from(document.querySelectorAll('[data-shared-view-focus="choose"] option')).some(option=>option.value===id),published.id);
 assert.equal(await recipientPage.locator(querySelector).inputValue(),decoyQuery,'a delayed pre-revocation body does not install the shared filters');
 assert.equal(events.filter(event=>event.path==='/v1/claims'&&event.membership===recipientSession.membershipId).length,recipientClaimsBeforeRace,'a delayed pre-revocation body does not dispatch another claims read');
 assert.deepEqual((await filterPortfolio(recipientPage,decoyQuery)).items.map(row=>row.id),[data.decoyRows[0].id]);
 const reread=recipientPage.waitForResponse(response=>isResponse(response,{pathname:'/v1/shared-claim-views',query:{audience:'received'}}));
 await sharedControl(recipientPage,'received').click();
 assert.deepEqual((await json(await reread)).items,[]);
 recipientText=await recipientPage.locator('body').innerText();
 assert.ok(recipientText.includes(decoyQuery),'recipient-owned claim rows remain visible through its independent claims.read scope');
 assert.equal(await recipientPage.locator('[data-staff-claim-open]').count(),1);
 assert.ok(!recipientText.includes(data.ownerOnlyLabel));assert.ok(!recipientText.includes(data.query+'-OWNER-PRIVATE-001'));
 assert.deepEqual((await claimSnapshot()).rows,baseline,'publication and revocation do not mutate the claims');
 const finalGrant=(await admin.query('SELECT status,version FROM staff_shared_view_grants WHERE agency_id=$1 AND id=$2',[ids.agency,grant.id])).rows[0];
 assert.deepEqual(finalGrant,{status:'revoked',version:2});
 assert.equal(external.length+recipientExternal.length,0);assert.deepEqual([...errors,...recipientErrors],[]);
 assert.equal(events.filter(event=>event.status===429).length,0);
 const requestCounts={owner:events.filter(event=>event.membership===session.membershipId).length,
  recipient:events.filter(event=>event.membership===recipientSession.membershipId).length};
 assert.ok(Object.values(requestCounts).every(count=>count>0&&count<120));
 assert.ok(events.every(event=>['GET','POST','DELETE'].includes(event.method)));
 assert.ok(events.filter(event=>event.path==='/v1/claims').every(event=>event.method==='GET'));
 ownerText=await page.locator('body').innerText();
 assert.ok(ownerText.includes(data.query+'-OWNER-PRIVATE-001'));
 assert.deepEqual(await claimSnapshot().then(result=>result.rows),baseline);
 await writeFile(path.join(evidence,'portfolio-shared-view-verified.json'),JSON.stringify({bundle,hashes,
  ownerMembershipId:session.membershipId,recipientMembershipId:recipientSession.membershipId,
  rolePair:['adjuster','assistant'],query:data.query,sharedViewId:published.id,grantId:grant.id,
  ownerRows:data.ownerRows.length,recipientRows:applied.items.length,recipientFilters:{q:data.query,status:'open',sort:'loss_date_desc'},
  recipientScopeApplied:true,recipientSharedCustomFieldVisible:true,ownerOnlyCustomFieldOmitted:true,
  recipientRowsRemainAuthorizedAfterRevocation:true,preRevocation200HeldDuringRevocation:true,stale200RejectedAfterRevocation:true,
  race:{heldReadStatus:stale.status(),revocationStatus:revokeHttp.status(),revalidationStatus:denied.status(),
   recipientClaimReadsBeforeRelease:recipientClaimsBeforeRace,recipientClaimReadsAfterRevalidation:recipientClaimsBeforeRace,
   recipientQueryAfterRevalidation:decoyQuery,oldConfigurationInstalled:false},
  recipientQueryAndRowsUnchangedByStale200:true,receivedListEmptyAfterRefresh:true,
  claimRowsUnchanged:true,productionRateLimit:true,rateLimit429Responses:events.filter(event=>event.status===429).length,
  quotaWindowReservedBetweenActors:true,requestCounts,externalRequests:external.length+recipientExternal.length,
  errors:[...errors,...recipientErrors],events:events.length,reads:events.filter(event=>event.method==='GET').length,
  writes:events.filter(event=>event.method!=='GET').length,syntheticOnly:true},null,2));
});
