import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const reportPath='/v1/reports/claims/summary';
const dateFilters={fromDate:'2026-10-01',toDate:'2026-10-31',lossType:'water',region:'NY'};
const press=async locator=>{await locator.focus();await locator.press('Enter');};
const json=async(response,expected=200)=>{if(response.status()!==expected)assert.equal(response.status(),expected,await response.text());return response.json();};
const matches=(response,{method='GET',pathname,query={}})=>{
 if(response.request().method()!==method)return false;
 const url=new URL(response.url());return url.pathname===pathname&&Object.entries(query).every(([key,value])=>url.searchParams.get(key)===value);
};
const summaryRead=filters=>response=>matches(response,{pathname:reportPath,query:filters});
const servedBuildMetadata=run=>({bundle:run.bundle??null,profile:run.profile,entryFile:run.entryFile,
 hashes:run.hashes,runtimeVersion:process.version});
async function waitReportReady(page){
 await page.waitForFunction(()=>{
  const root=document.querySelector('[data-staff-reports]');
  return Boolean(root&&root.getAttribute('aria-busy')==='false');
 });
}
async function openReports(page,origin){
 await page.goto(origin);
 const open=page.locator('[data-staff-reports-open]');await open.waitFor();await press(open);
 await page.locator('[data-staff-reports-host] [data-staff-reports]').waitFor();
 await waitReportReady(page);
}
async function applyReportFilters(page,filters){
 const pending=page.waitForResponse(summaryRead(filters));
 for(const [name,value]of Object.entries(filters)){
  const control=page.locator(`[data-report-field="${name}"]`);
  if(await control.evaluate(node=>node.tagName==='SELECT'))await control.selectOption(value);
  else await control.fill(value);
 }
 await press(page.locator('[data-report-focus="apply"]'));
 const body=await json(await pending);await waitReportReady(page);
 await page.locator('[data-report-total]').waitFor();return body;
}
async function noOverflow(page){
 const layout=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth}));
 assert.equal(layout.viewport,320);assert.equal(layout.documentWidth,320);assert.equal(layout.bodyWidth,320);return layout;
}
async function setReportReadScope(){
 const capabilities=await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read']::text[],version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(capabilities.rowCount,2,'adjuster and assistant receive only the report read capability');
 const policy=await admin.query("UPDATE agency_access_policies SET client_scope='agency_wide',claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(policy.rowCount,2,'the claim scope remains membership-specific for both roles');
}
async function addSyntheticClaim({id,principalId,membershipId,claimNumber,region,lossType='water',lossDate='2026-10-01',status='open',createdAt='2026-10-12T12:00:00.000Z'}){
 const result=await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,claim_number,created_at)
  SELECT $1,agency_id,client_id,property_id,policy_id,$4,$5::date,$6,stage,$7,workflow_id,workflow_version,$8,$9,$10,$11::timestamptz
  FROM claims WHERE agency_id=$2 AND id=$3`,[id,ids.agency,ids.claim,lossType,lossDate,region,status,membershipId,principalId,claimNumber,createdAt]);
 assert.equal(result.rowCount,1,'the synthetic claim copied a valid local claim structure');
 return{id,claimNumber,region,lossType,status,createdAt};
}
const countExports=async()=>Number((await admin.query('SELECT count(*)::int AS n FROM claim_exports WHERE agency_id=$1',[ids.agency])).rows[0].n);
const countCreatedAudit=async exportId=>(await admin.query("SELECT event_type FROM audit_events WHERE agency_id=$1 AND object_type='claim_export' AND object_id=$2 ORDER BY event_type",[ids.agency,exportId])).rows.map(row=>row.event_type);

test('Dedicated Reports filters by the current member, confirms the applied query and downloads its private CSV',{timeout:240000},async t=>{
 const run=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,allowClaimExports:true,locale:'es-ES',acceptDownloads:true});
 const {page,session,origin,fixture,events,errors,external,downloadsDirectory,holdRead}=run;
 const upstream='http://127.0.0.1:'+fixture.app.server.address().port;
 const assistant=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream,publicOrigin:origin,role:'assistant'});
 const assistantContext=await page.context().browser().newContext({ignoreHTTPSErrors:true,locale:'en-US',viewport:{width:320,height:900},acceptDownloads:true});
 const assistantPage=await assistantContext.newPage();assistantPage.setDefaultTimeout(7500);
 const assistantErrors=[],assistantExternal=[];
 assistantPage.on('pageerror',error=>assistantErrors.push(error.message));
 await assistantContext.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();assistantExternal.push(url.origin);return route.abort();});
 await assistant.installBrowserSession(assistantContext);
 t.after(async()=>{await assistantContext.close();await assistant.close();});
 await setReportReadScope();
 const suffix=randomUUID().replaceAll('-','').slice(0,10).toUpperCase();
 const adjusterTarget=await addSyntheticClaim({id:randomUUID(),principalId:session.principalId,membershipId:session.membershipId,claimNumber:'R30-'+suffix+'-ADJ-NY',region:'NY'});
 const adjusterWrongRegion=await addSyntheticClaim({id:randomUUID(),principalId:session.principalId,membershipId:session.membershipId,claimNumber:'R30-'+suffix+'-ADJ-GA',region:'GA'});
 const adjusterWrongDate=await addSyntheticClaim({id:randomUUID(),principalId:session.principalId,membershipId:session.membershipId,claimNumber:'R30-'+suffix+'-ADJ-OLD',region:'NY',createdAt:'2026-09-30T23:59:59.999Z'});
 const assistantTarget=await addSyntheticClaim({id:randomUUID(),principalId:assistant.principalId,membershipId:assistant.membershipId,claimNumber:'R30-'+suffix+'-AST-NY',region:'NY'});

 await openReports(page,origin);
 const adjusterSummary=await applyReportFilters(page,dateFilters);
 assert.equal(adjusterSummary.totalCount,1,'adjuster summary includes only its matching claim');
 assert.deepEqual(adjusterSummary.regionCounts,[{region:'NY',count:1}]);
 assert.equal(adjusterSummary.lossTypeCounts.water,1);
 assert.equal(adjusterSummary.appliedFilters.fromDate,dateFilters.fromDate);
 assert.equal(adjusterSummary.appliedFilters.toDate,dateFilters.toDate);
 assert.equal(adjusterSummary.appliedFilters.region,'NY');
 assert.equal(await page.locator('[data-report-total]').innerText(),'1');
 const adjusterLayout=await noOverflow(page);
 await page.screenshot({path:path.join(evidence,'adjuster-filtered-summary-es-320.png'),fullPage:true});

 // Leave a different draft in the form. Export review must use the last applied NY summary.
 await page.locator('[data-report-field="region"]').fill('GA');
 const exportPostCountBefore=events.filter(event=>event.method==='POST'&&event.path==='/v1/exports/claims').length;
 await press(page.locator('[data-report-focus="export:create"]'));
 const review=page.locator('.ocs-export-review');await review.waitFor();
 const reviewText=await review.innerText();assert.match(reviewText,/NY/);assert.doesNotMatch(reviewText,/GA/);
 assert.match(reviewText,/2026-10-01/);assert.match(reviewText,/2026-10-31/);
 await page.screenshot({path:path.join(evidence,'adjuster-export-confirmation-es-320.png'),fullPage:true});
 const exportRequest=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname==='/v1/exports/claims');
 const exportResponse=page.waitForResponse(response=>matches(response,{method:'POST',pathname:'/v1/exports/claims'}));
 await press(page.locator('[data-report-focus="export:confirm"]'));
 const request=await exportRequest,createdResponse=await exportResponse;
 const createBody=request.postDataJSON();
 assert.deepEqual(createBody,{fromDate:dateFilters.fromDate,toDate:dateFilters.toDate,lossType:dateFilters.lossType,region:dateFilters.region},'confirmation submits the applied report filters, not the unsaved draft');
 const created=await json(createdResponse,201);assert.equal(created.status,'ready');assert.equal(created.rowCount,1);
 await page.getByText('El CSV privado está listo. Descárgalo abajo.',{exact:true}).waitFor();
 const createdRow=page.locator('.ocs-staff-claim-exports [data-export-id]');await createdRow.waitFor();
 const exportId=await createdRow.getAttribute('data-export-id');assert.equal(exportId,created.id);
 const stored=(await admin.query(`SELECT agency_id,created_by,claim_ids,row_count,byte_size,content_sha256,storage_key,status
  FROM claim_exports WHERE agency_id=$1 AND id=$2`,[ids.agency,exportId])).rows[0];
 assert.ok(stored);assert.equal(stored.created_by,session.principalId);assert.deepEqual(stored.claim_ids,[adjusterTarget.id]);
 assert.equal(stored.row_count,1);assert.equal(stored.status,'ready');
 const downloadPath=path.join(evidence,`ocs-claims-${exportId}.csv`);
 const downloadStarted=page.waitForEvent('download');
 const contentResponse=page.waitForResponse(response=>matches(response,{pathname:`/v1/exports/${exportId}/content`}));
 await press(page.locator(`[data-report-focus="export:download:${exportId}"]`));
 const download=await downloadStarted,downloadResponse=await contentResponse;
 assert.equal(downloadResponse.status(),200);await download.saveAs(downloadPath);
 const bytes=await readFile(downloadPath),csv=bytes.toString('utf8'),sha256=createHash('sha256').update(bytes).digest('hex');
 assert.equal(sha256,stored.content_sha256);assert.equal(bytes.length,stored.byte_size);
 assert.match(csv,/Claim number/);assert.ok(csv.includes(adjusterTarget.claimNumber));
 assert.ok(!csv.includes(adjusterWrongRegion.claimNumber));assert.ok(!csv.includes(adjusterWrongDate.claimNumber));
 assert.ok(!csv.includes(assistantTarget.claimNumber));
 const audit=await countCreatedAudit(exportId);assert.ok(audit.includes('claim_export.created'));assert.ok(audit.includes('claim_export.downloaded'));
 assert.equal(events.filter(event=>event.method==='POST'&&event.path==='/v1/exports/claims').length,exportPostCountBefore+1);
 const assistantExportSdk=await assistant.sdk.claimExports({current:()=>true});
 assert.deepEqual((await assistantExportSdk.list()).items,[],'another membership cannot list the private file');
 const privateResponse=await assistant.request(`/v1/exports/${exportId}/content`);
 assert.equal(privateResponse.status,404,'another membership cannot fetch the owner file');
 await privateResponse.arrayBuffer();

 await assistantPage.goto(origin);
 await assistantPage.locator('[data-staff-reports-open]').waitFor();
 await press(assistantPage.locator('[data-staff-reports-open]'));
 await assistantPage.locator('[data-staff-reports-host] [data-staff-reports]').waitFor();
 await waitReportReady(assistantPage);
 const assistantSummary=await applyReportFilters(assistantPage,dateFilters);
 assert.equal(assistantSummary.totalCount,1,'assistant summary includes its own matching claim');
 assert.deepEqual(assistantSummary.regionCounts,[{region:'NY',count:1}]);
 assert.notEqual(assistantTarget.id,adjusterTarget.id);
 const assistantLayout=await noOverflow(assistantPage);
 await assistantPage.screenshot({path:path.join(evidence,'assistant-filtered-summary-en-320.png'),fullPage:true});

 assert.ok(events.every(event=>event.status!==429));
 assert.ok(assistant.wire.every(event=>event.status!==429));
 assert.deepEqual([...errors,...assistantErrors],[]);
 assert.equal(external.length+assistantExternal.length,0);
 assert.ok(events.length<120&&assistant.wire.length<40,'the usual path stays within the default request quota');
 await writeFile(path.join(evidence,'report-export-verified.json'),JSON.stringify({
  ...servedBuildMetadata(run),filters:dateFilters,adjuster:{membershipId:session.membershipId,principalId:session.principalId,
   summaryTotal:adjusterSummary.totalCount,visibleClaimIds:[adjusterTarget.id],excludedClaimIds:[adjusterWrongRegion.id,adjusterWrongDate.id,assistantTarget.id]},
  assistant:{membershipId:assistant.membershipId,principalId:assistant.principalId,summaryTotal:assistantSummary.totalCount,visibleClaimIds:[assistantTarget.id]},
  export:{id:exportId,ownerPrincipalId:stored.created_by,claimIds:stored.claim_ids,rowCount:stored.row_count,byteSize:stored.byte_size,
   contentSha256:stored.content_sha256,downloadSha256:sha256,appliedFilters:createBody,foreignMembershipListCount:0,foreignMembershipContentStatus:privateResponse.status,audit},
  draftRegion:'GA',draftApplied:false,viewport:{adjuster:adjusterLayout,assistant:assistantLayout},productionRateLimit:true,
  rateLimit429Responses:0,externalRequests:0,errors:[],syntheticOnly:true,
 },null,2));
 await writeFile(path.join(evidence,'native-browser.csv'),csv);
 assert.equal(downloadsDirectory.length>0,true);

 // Reopen the same authorized session. Its summary response is held after the
 // API has produced a 200, while the report catalog has already loaded.
 await setReportReadScope();
 const baselineExports=await countExports();
 const held=holdRead(reportPath);
 await page.goto(origin);
 await press(page.locator('[data-staff-reports-open]'));
 await page.locator('[data-staff-reports-host] [data-staff-reports]').waitFor();
 assert.equal(await held.received,200,'the old summary was authorized and returned before it was held');
 await page.evaluate(()=>{
  const host=document.querySelector('[data-staff-reports-host]');window.__reportTotalInserted=0;
  const containsTotal=node=>node.nodeType===Node.ELEMENT_NODE&&(node.matches('[data-report-total]')||Boolean(node.querySelector('[data-report-total]')));
  window.__reportAuthorityObserver=new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(containsTotal(node))window.__reportTotalInserted++});
  window.__reportAuthorityObserver.observe(host,{childList:true,subtree:true});
 });
 const recheck=page.waitForResponse(response=>matches(response,{pathname:'/v1/agency/my-capabilities'}));
 const revoked=await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'claims.read'),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
 assert.equal(revoked.rowCount,1);
 held.release();
 const capabilityResponse=await recheck;
 assert.equal(capabilityResponse.status(),200);
 const capabilityBody=await json(capabilityResponse);assert.ok(!capabilityBody.capabilities.includes('claims.read'));
 await page.waitForFunction(()=>{
  const root=document.querySelector('[data-staff-reports-host] [data-staff-reports]');
  return Boolean(root&&root.getAttribute('aria-busy')==='false'&&root.querySelector('[role="alert"]')
   &&!root.querySelector('[data-report-total]')&&!root.querySelector('[data-report-focus="export:create"]'));
 });
 assert.equal(await page.locator('[data-report-total]').count(),0);
 assert.equal(await page.locator('[data-report-focus="export:create"]').count(),0);
 assert.equal(await page.evaluate(()=>window.__reportTotalInserted),0,'no stale total was added while the held body was revalidated');
 await page.evaluate(()=>window.__reportAuthorityObserver.disconnect());
 const back=page.locator('[data-staff-reports-back]');assert.equal(await back.count(),1);assert.equal(await back.isDisabled(),false);
 const exportPostsAfterRevocation=events.filter(event=>event.method==='POST'&&event.path==='/v1/exports/claims').length;
 assert.equal(exportPostsAfterRevocation,exportPostCountBefore+1,'revocation did not start a second export from the held report');
 assert.equal(await countExports(),baselineExports);
 assert.ok(events.every(event=>event.status!==429));
 assert.deepEqual(errors,[]);assert.equal(external.length,0);
 const layout=await noOverflow(page);await page.screenshot({path:path.join(evidence,'revoked-summary-cleared-es-320.png'),fullPage:true});
 await press(back);await page.locator('[data-staff-portfolio-open]').waitFor();
 assert.equal(await page.locator('[data-staff-reports-open]').count(),0,'the refreshed profile hides Reports after its read capability is removed');
 await page.screenshot({path:path.join(evidence,'authorized-profile-after-revocation-es-320.png'),fullPage:true});
 await writeFile(path.join(evidence,'report-revoked-held-200-verified.json'),JSON.stringify({
  ...servedBuildMetadata(run),role:'adjuster',membershipId:session.membershipId,capabilityReads:events.filter(event=>event.path==='/v1/agency/my-capabilities').length,
  heldResponseStatus:200,revalidatedCapabilities:capabilityBody.capabilities,summaryVisible:false,summaryInsertionCount:0,
  exportActionVisible:false,exportPosts:0,exportsBefore:baselineExports,exportsAfter:await countExports(),
  sessionNavigationRetained:true,viewport:layout,productionRateLimit:true,rateLimit429Responses:0,externalRequests:0,errors:[],syntheticOnly:true,
 },null,2));
});
