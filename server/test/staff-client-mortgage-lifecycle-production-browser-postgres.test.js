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

const evidence=apiTestEvidenceDirectory(import.meta.url);
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;

test('Client360 creates, recovers, archives and reactivates one property mortgage by ID and version',{timeout:360000},async t=>{
  const {page,session,origin,fixture,loseWriteAcknowledgement,reserveReadWindow,events,hashes,bundle,errors,external}=await createStaffBrowserFixture(t,evidence,{
    useProductionRateLimit:true,locale:'es-ES',timezoneId:'America/New_York'});
  const rateWaits=[];
  const reserve=async label=>{const started=Date.now();await reserveReadWindow(100);rateWaits.push({label,waitedMs:Date.now()-started});};
  const client=randomUUID(),property=randomUUID(),siblingProperty=randomUUID(),siblingMortgage=randomUUID();
  const displayName='Synthetic mortgage lifecycle client',propertyAddress='731 Synthetic Mortgage Way',siblingAddress='12 Synthetic Sibling Lane';
  const lender='Synthetic reversible mortgage';
  const clientPath='/v1/clients/'+client,propertyPath='/v1/properties/'+property;
  const mortgagePath=propertyPath+'/mortgages',intentPath=propertyPath+'/mortgage-write-intent';
  const query=async(sql,args)=>(await admin.query(sql,args)).rows;
  const access=async()=>{
    assert.equal((await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read','clients.write','documents.write'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency])).rowCount,1);
    assert.equal((await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',mortgage_visibility='visible',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency])).rowCount,1);
  };
  await access();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,$3,'active',$4)",[client,ids.agency,displayName,session.principalId]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,$4,'Orlando','FL','32801','active'),($5,$2,$3,$6,'Orlando','FL','32801','active')",
    [property,ids.agency,client,propertyAddress,siblingProperty,siblingAddress]);
  await admin.query("INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,loan_status,escrow_status,status,created_by) VALUES($1,$2,$3,'Synthetic sibling mortgage','paid_off','not_escrowed','active',$4)",
    [siblingMortgage,ids.agency,siblingProperty,session.principalId]);
  assert.equal((await query('SELECT count(*)::int AS count FROM claims WHERE agency_id=$1 AND client_id=$2',[ids.agency,client]))[0].count,0);

  const portalTables=['claims','claim_policyholders','documents','policies','policyholders','portal_requests','portal_delivery_outbox'];
  const portalSnapshot=async()=>Object.fromEntries(await Promise.all(portalTables.map(async table=>{
    const result=await query("SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'[]')) AS digest FROM "+table+' t WHERE agency_id=$1',[ids.agency]);
    return [table,result[0].digest];
  })));
  const portalBefore=await portalSnapshot();
  const fact=async id=>(await query('SELECT id,property_id,lender_name,loan_status,escrow_status,last_verified_on::text,status,version,created_by FROM property_mortgages WHERE agency_id=$1 AND id=$2',[ids.agency,id]))[0];
  const mortgageAudits=async id=>query("SELECT actor_id,event_type,changes FROM audit_events WHERE agency_id=$1 AND object_type='property_mortgage' AND object_id=$2 ORDER BY occurred_at,id",[ids.agency,id]);
  const dir=key=>page.locator('[data-staff-directory-'+key+']');
  const asset=key=>page.locator('[data-client-relation-focus="asset:'+key+'"]');
  const mortgage=(id)=>page.locator('[data-staff-directory-mortgage="'+id+'"]');
  const detail=id=>page.locator('[data-staff-mortgage-detail="'+id+'"]');
  const press=async node=>{await node.focus();await node.press('Enter');};
  async function openClient(){
    if(new URL(page.url()).origin!==new URL(origin).origin)await page.goto(origin);
    await press(dir('open'));await dir('search').fill(displayName);await dir('search').press('Enter');
    await press(page.locator('[data-staff-directory-client="'+client+'"]'));
    await page.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  }
  await openClient();assert.equal(await page.locator('html').getAttribute('lang'),'es');
  const properties=page.locator('[data-staff-directory-tab="properties"]');
  await press(properties);
  const linked=page.locator('[data-staff-directory-property-mortgages="'+property+'"]');
  await linked.waitFor();
  assert.ok((await linked.locator('..').innerText()).includes(propertyAddress));
  await press(linked);
  await page.locator('[data-staff-directory-new-mortgage="'+property+'"]').waitFor();
  await press(page.locator('[data-staff-directory-new-mortgage="'+property+'"]'));
  const form=page.locator('[data-client-asset-form="mortgage"]');await form.waitFor();
  for(const value of [propertyAddress,property])assert.ok((await form.innerText()).includes(value));
  assert.equal(await form.locator('.ocs-staff-mortgage-property-reference').innerText(),'ID de propiedad: '+property);
  assert.match((await form.innerText()).toLowerCase(),/fij|fixed/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await asset('field:lenderName').fill(lender);
  await asset('field:loanStatus').selectOption('active');
  await asset('field:escrowStatus').selectOption('escrowed');
  await asset('field:lastVerifiedOn').fill('2026-12-01');
  await press(asset('review'));
  const confirm=asset('confirm');await confirm.waitFor();
  assert.equal(await confirm.evaluate(node=>node===document.activeElement),true);
  const reviewText=await page.locator('[data-client-asset-form="mortgage"]').innerText();
  for(const value of [propertyAddress,property,lender,'2026-12-01'])assert.ok(reviewText.includes(value));
  assert.match(reviewText,/Propiedad|Property/i);
  assert.equal(await page.locator('.ocs-staff-mortgage-property-reference').innerText(),'ID de propiedad: '+property);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);

  const createRequestPromise=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname===mortgagePath);
  const pending=loseWriteAcknowledgement(mortgagePath);
  await press(confirm);
  const createRequest=await createRequestPromise;
  assert.equal(new URL(createRequest.url()).pathname,'/v1/properties/'+property+'/mortgages');
  assert.deepEqual(createRequest.postDataJSON(),{lenderName:lender,loanStatus:'active',escrowStatus:'escrowed',lastVerifiedOn:'2026-12-01'});
  const lost=await pending;assert.equal(lost.statusCode,201);
  const created=await query('SELECT id,property_id,lender_name,loan_status,escrow_status,last_verified_on::text,status,version,created_by FROM property_mortgages WHERE agency_id=$1 AND property_id=$2',[ids.agency,property]);
  assert.equal(created.length,1);
  const createdId=created[0].id;
  assert.deepEqual(created[0],{id:createdId,property_id:property,lender_name:lender,loan_status:'active',escrow_status:'escrowed',last_verified_on:'2026-12-01',status:'active',version:1,created_by:session.principalId});
  assert.equal((await mortgageAudits(createdId)).length,1);
  assert.equal((await mortgageAudits(createdId))[0].event_type,'property_mortgage.created');
  const intentWrite=events.find(event=>event.path===mortgagePath&&event.method==='POST'&&event.lostAcknowledgement);
  assert.ok(intentWrite?.keyHash);
  const journalKey='ocs.staff-client-asset.v1:'+ids.agency+':'+session.membershipId+':'+client;
  const marker=await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),journalKey);
  assert.equal(marker.entity,'mortgage');assert.equal(marker.kind,'create');assert.equal(marker.propertyId,property);
  assert.ok(!JSON.stringify(marker).includes(lender));

  const start=events.length;
  await page.reload();await openClient();
  const recover=page.locator('[data-staff-mortgage-recover]');await recover.waitFor();
  const recoveredResponse=page.waitForResponse(response=>new URL(response.url()).pathname===intentPath);
  await press(recover);const receipt=await recoveredResponse;
  assert.equal(receipt.status(),200);assert.equal((await receipt.json()).state,'committed');
  await detail(createdId).waitFor();
  const recoveredText=await detail(createdId).innerText();
  for(const value of [lender,propertyAddress,property,createdId,'Versión 1','Activo','Incluido','2026-12-01'])assert.ok(recoveredText.includes(value));
  assert.equal(await detail(createdId).getByRole('heading',{name:lender,exact:true}).evaluate(node=>node===document.activeElement),true);
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),journalKey),null);
  assert.ok(events.slice(start).every(event=>event.method==='GET'));
  assert.ok(events.slice(start).some(event=>event.path===intentPath&&event.keyHash===intentWrite.keyHash));
  assert.equal(events.filter(event=>event.path===mortgagePath&&event.method==='POST').length,1);

  await reserve('before-archive-review');
  await press(page.locator('[data-staff-mortgage-archive]'));
  const archiveConfirm=page.getByRole('button',{name:'Confirmar archivo',exact:true});await archiveConfirm.waitFor();
  assert.equal(await archiveConfirm.evaluate(node=>node===document.activeElement),true);
  const archiveIdentity=await archiveConfirm.evaluate(node=>document.getElementById(node.getAttribute('aria-describedby'))?.textContent);
  for(const value of [propertyAddress,property,createdId])assert.ok(archiveIdentity?.includes(value));
  const archiveReview=await detail(createdId).innerText();assert.match(archiveReview,/Activo.*Archivado|Active.*Archived/s);
  const archivePath=mortgagePath+'/'+createdId;
  await reserve('before-archive-confirm');
  const archivedResponse=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname===archivePath);
  await press(archiveConfirm);const archived=await archivedResponse;
  assert.equal(archived.status(),200);const archivedRecord=await archived.json();assert.equal(archivedRecord.status,'archived');assert.equal(archivedRecord.version,2);
  await page.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  assert.equal(await dir('relation-status').inputValue(),'archived');
  assert.equal(await mortgage(createdId).count(),1);
  await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryMortgage===id,createdId);
  assert.equal((await fact(createdId)).version,2);assert.equal((await fact(createdId)).status,'archived');

  const archivedProperty=await session.request(propertyPath,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"1"','idempotency-key':randomUUID()},body:JSON.stringify({status:'archived'})});
  assert.equal(archivedProperty.status,200);assert.equal((await archivedProperty.json()).status,'archived');
  const deniedRestore=await session.request(archivePath,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"2"','idempotency-key':randomUUID()},body:JSON.stringify({status:'active'})});
  assert.equal(deniedRestore.status,409);
  assert.deepEqual(await fact(createdId),{id:createdId,property_id:property,lender_name:lender,loan_status:'active',escrow_status:'escrowed',last_verified_on:'2026-12-01',status:'archived',version:2,created_by:session.principalId});
  const activeProperty=await session.request(propertyPath,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"2"','idempotency-key':randomUUID()},body:JSON.stringify({status:'active'})});
  assert.equal(activeProperty.status,200);assert.equal((await activeProperty.json()).status,'active');

  await reserve('before-reactivate-detail');await press(mortgage(createdId));await detail(createdId).waitFor();
  await reserve('before-reactivate-review');await press(page.locator('[data-staff-mortgage-reactivate]'));
  const restoreConfirm=page.getByRole('button',{name:'Confirmar reactivación',exact:true});await restoreConfirm.waitFor();
  assert.equal(await restoreConfirm.evaluate(node=>node===document.activeElement),true);
  const restoreIdentity=await restoreConfirm.evaluate(node=>document.getElementById(node.getAttribute('aria-describedby'))?.textContent);
  for(const value of [propertyAddress,property,createdId])assert.ok(restoreIdentity?.includes(value));
  const restoreReview=await detail(createdId).innerText();assert.match(restoreReview,/Archivado.*Activo|Archived.*Active/s);
  await reserve('before-reactivate-confirm');
  const restoredResponse=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname===archivePath);
  await press(restoreConfirm);const restored=await restoredResponse;
  assert.equal(restored.status(),200);const restoredRecord=await restored.json();assert.equal(restoredRecord.status,'active');assert.equal(restoredRecord.version,3);
  await page.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  assert.equal(await dir('relation-status').inputValue(),'active');await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryMortgage===id,createdId);
  assert.deepEqual(await fact(createdId),{id:createdId,property_id:property,lender_name:lender,loan_status:'active',escrow_status:'escrowed',last_verified_on:'2026-12-01',status:'active',version:3,created_by:session.principalId});

  await press(page.locator('[data-staff-mortgage-back-properties]'));
  await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryPropertyMortgages===id,property);
  assert.equal(await page.locator('[data-staff-directory-tab="properties"]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await query('SELECT id,property_id,lender_name,loan_status,escrow_status,status,version FROM property_mortgages WHERE agency_id=$1 AND id=$2',[ids.agency,siblingMortgage]).then(result=>result[0]),
    {id:siblingMortgage,property_id:siblingProperty,lender_name:'Synthetic sibling mortgage',loan_status:'paid_off',escrow_status:'not_escrowed',status:'active',version:1});
  assert.equal((await query('SELECT count(*)::int AS count FROM property_mortgages WHERE agency_id=$1 AND property_id=$2',[ids.agency,property])).at(0).count,1);
  assert.deepEqual(await query('SELECT id,client_id,address_line1,status,version FROM properties WHERE agency_id=$1 AND id=$2',[ids.agency,property]).then(result=>result[0]),
    {id:property,client_id:client,address_line1:propertyAddress,status:'active',version:3});
  assert.deepEqual(await portalSnapshot(),portalBefore);
  const audit=await mortgageAudits(createdId);
  assert.deepEqual(audit.map(entry=>[entry.actor_id,entry.event_type]),[
    [session.principalId,'property_mortgage.created'],[session.principalId,'property_mortgage.archived'],[session.principalId,'property_mortgage.updated'],
  ]);
  const transitionFields=['escrowStatus','lastVerifiedOn','lenderName','loanStatus','status'];
  assert.deepEqual([...audit[1].changes.changedFields].sort(),transitionFields);assert.deepEqual([...audit[2].changes.changedFields].sort(),transitionFields);
  assert.deepEqual([audit[1].changes.previousStatus,audit[1].changes.status],['active','archived']);
  assert.deepEqual([audit[2].changes.previousStatus,audit[2].changes.status],['archived','active']);
  assert.ok(events.every(event=>event.status!==429));
  assert.equal((await query("SELECT count(*)::int AS count FROM claims WHERE agency_id=$1 AND client_id=$2",[ids.agency,client]))[0].count,0);
  assert.ok(events.filter(event=>event.path===mortgagePath&&event.method==='POST').length===1);
  assert.equal(events.filter(event=>event.path===archivePath&&event.method==='PATCH').length,2);
  assert.ok(!events.some(event=>event.path.startsWith('/v1/portal/')));
  assert.equal(fixture.providerCalls,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(evidence,'mortgage-lifecycle-320-es.png'),fullPage:true});
  await reserve('before-English-review');
  const enContext=await page.context().browser().newContext({ignoreHTTPSErrors:true,locale:'en-US',timezoneId:'America/New_York',viewport:{width:320,height:900}});
  t.after(async()=>{await enContext.close().catch(()=>{});});await session.installBrowserSession(enContext);
  await enContext.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();external.push(url.origin);return route.abort();});
  const enPage=await enContext.newPage();enPage.setDefaultTimeout(7500);enPage.on('pageerror',error=>errors.push(error.message));
  const enDir=key=>enPage.locator('[data-staff-directory-'+key+']');
  const enAsset=key=>enPage.locator('[data-client-relation-focus="asset:'+key+'"]');
  const enPress=async node=>{await node.focus();await node.press('Enter');};
  const enStart=events.length;
  await enPage.goto(origin);assert.equal(await enPage.locator('html').getAttribute('lang'),'en');await enPress(enDir('open'));await enDir('search').fill(displayName);await enDir('search').press('Enter');
  await enPress(enPage.locator('[data-staff-directory-client="'+client+'"]'));
  await enPage.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  await enPress(enPage.locator('[data-staff-directory-property-mortgages="'+property+'"]'));
  const enAdd=enPage.locator('[data-staff-directory-new-mortgage="'+property+'"]').filter({hasText:'Add mortgage'});
  await enAdd.waitFor();await enPress(enAdd);
  const enForm=enPage.locator('[data-client-asset-form="mortgage"]');await enForm.waitFor();
  assert.equal(await enForm.locator('.ocs-staff-mortgage-property-reference').innerText(),'Property ID: '+property);
  assert.ok((await enForm.innerText()).includes(propertyAddress));
  assert.equal(await enPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await enPress(enAsset('close'));await enPress(enDir('back-list'));
  await enPress(enPage.locator('[data-staff-directory-client="'+client+'"]'));
  await enPage.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  await enPress(enPage.locator('[data-staff-directory-property-mortgages="'+property+'"]'));
  const enMortgage=enPage.locator('[data-staff-directory-mortgage="'+createdId+'"]').filter({hasText:lender});await enMortgage.waitFor();
  await enPress(enMortgage);
  const enDetail=enPage.locator('[data-staff-mortgage-detail="'+createdId+'"]');await enDetail.waitFor();
  for(const value of [lender,propertyAddress,property,createdId])assert.ok((await enDetail.innerText()).includes(value));
  const enArchive=enPage.locator('[data-staff-mortgage-archive]').filter({hasText:'Archive mortgage'});await enArchive.waitFor();
  await enPress(enArchive);
  const enConfirm=enPage.getByRole('button',{name:'Confirm archive',exact:true});await enConfirm.waitFor();
  assert.equal(await enConfirm.evaluate(node=>node===document.activeElement),true);
  assert.match(await enDetail.innerText(),/Active.*Archived/s);
  const enIdentity=await enConfirm.evaluate(node=>document.getElementById(node.getAttribute('aria-describedby'))?.textContent);
  for(const value of [propertyAddress,property,createdId])assert.ok(enIdentity?.includes(value));
  assert.equal(await enPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await enPage.screenshot({path:path.join(evidence,'mortgage-review-320-en.png'),fullPage:true});
  await enPress(enPage.locator('[data-staff-mortgage-back]'));
  await enPage.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryMortgage===id,createdId);
  assert.ok(events.slice(enStart).every(event=>event.method==='GET'));
  await reserve('before-read-only-check');
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await page.reload();await openClient();await press(properties);
  await press(page.locator('[data-staff-directory-property-mortgages="'+property+'"]'));
  await mortgage(createdId).waitFor();await press(mortgage(createdId));await detail(createdId).waitFor();
  assert.ok((await detail(createdId).innerText()).includes(lender));
  for(const action of ['edit','archive','reactivate'])assert.equal(await page.locator('[data-staff-mortgage-'+action+']').count(),0);
  assert.equal(await page.locator('[data-staff-directory-new-mortgage="'+property+'"]').count(),0);
  const readonlyWrite=await session.request(archivePath,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"3"','idempotency-key':randomUUID()},body:JSON.stringify({status:'archived'})});
  assert.equal(readonlyWrite.status,403);
  await reserve('before-hidden-visibility-check');
  await admin.query("UPDATE agency_access_policies SET mortgage_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await page.reload();await openClient();await press(properties);
  assert.equal(await page.locator('[data-staff-directory-property-mortgages="'+property+'"]').count(),0);
  assert.doesNotMatch(await page.locator('body').innerText(),new RegExp(lender));
  assert.equal((await session.request('/v1/clients/'+client+'/mortgages')).status,404);
  assert.equal((await session.request(archivePath)).status,404);
  assert.ok(events.every(event=>event.status!==429));
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await writeFile(path.join(evidence,'mortgage-lifecycle-verified.json'),JSON.stringify({bundle,hashes,viewport:320,locale:'es-ES',timezoneId:'America/New_York',
    clientWithoutClaim:true,activePropertySelectedById:true,createByKeyboard:true,createdMortgageId:createdId,create201Lost:true,
    createPostCount:1,createJournalKeyMatchedLostAcknowledgement:true,recoveredByIntentGet:true,recoveryRequestsOnlyGet:true,recoveredDetailFocus:true,
    archivedVersion:2,restoredVersion:3,samePropertyAndMortgageId:true,exactTransitionAudits:audit.map(entry=>entry.event_type),
    archiveAuditStatuses:['active','archived'],reactivationAuditStatuses:['archived','active'],auditChangedFieldsAreReviewedRequestKeys:true,
    archivedPropertyRejectedRestore:409,unrelatedMortgageUnchanged:true,portalRelatedTablesUnchanged:true,portalRequestsIssued:0,
    readOnlyCapabilities:['clients.read'],readOnlyMemberKeepsMortgageReadButNoCreateArchiveOrRestoreActions:true,readOnlyMortgageWriteStatus:403,mortgageVisibilityRevocationRemovesReadAndActions:true,
    englishContextVerified:true,englishPropertyIdLabelMatchesPostPath:true,englishArchiveReviewAndFocusVerified:true,englishContextWrites:events.slice(enStart).filter(event=>event.method!=='GET').length,
    auditChangedFieldsMeaning:'Keys of the reviewed PATCH request, including retained values that are unchanged.',
    returnedFocusToMortgageAndProperty:true,viewportHasNoHorizontalOverflow:true,providersCalled:fixture.providerCalls,productionRateLimitEnabled:true,rateLimitWaits:rateWaits},null,2));
});
