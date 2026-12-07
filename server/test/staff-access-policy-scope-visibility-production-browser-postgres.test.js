import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;
const policySql=`SELECT role,client_scope AS "clientScope",claim_scope AS "claimScope",task_scope AS "taskScope",
  client_contact_visibility AS "clientContactVisibility",mortgage_visibility AS "mortgageVisibility",
  document_access AS "documentAccess",note_access AS "noteAccess",version,updated_by AS "updatedBy"
  FROM agency_access_policies WHERE agency_id=$1 AND role=$2`;

test('Staff Admin changes and restores Mortgage visibility for an active Adjuster session under live authority and version checks',{timeout:300000},async t=>{
  const {page,session,origin,fixture,holdRead,loseWriteAcknowledgement,reserveReadWindow,events,hashes,bundle,errors,external}=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true});
  const manager=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin,role:'agency_admin'});
  t.after(()=>manager.close());
  const adminContext=await page.context().browser().newContext({ignoreHTTPSErrors:true,locale:'es-ES',viewport:{width:320,height:900}});
  t.after(()=>adminContext.close());
  await manager.installBrowserSession(adminContext);
  await adminContext.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();external.push(url.origin);return route.abort();});
  const adminPage=await adminContext.newPage(),confirmations=[];adminPage.setDefaultTimeout(7500);adminPage.on('pageerror',error=>errors.push(error.message));adminPage.on('dialog',async dialog=>{confirmations.push(dialog.message());await dialog.accept();});

  const client=randomUUID(),property=randomUUID(),mortgage=randomUUID();
  const clientName='Synthetic policy visibility client '+randomUUID().slice(0,8);
  const lender='Synthetic visibility mortgage '+randomUUID().slice(0,8);
  const mortgagePath='/v1/clients/'+client+'/mortgages';
  const capabilityPath='/v1/agency/my-capabilities';
  const policyListPath='/v1/agency/access-policies';
  const policyPath='/v1/agency/access-policies/adjuster';
  const getPolicy=async()=> (await rows(policySql,[ids.agency,'adjuster']))[0];
  const history=async()=>rows(`SELECT role,version,client_scope AS "clientScope",mortgage_visibility AS "mortgageVisibility",changed_by AS "changedBy"
    FROM agency_access_policy_history WHERE agency_id=$1 AND role='adjuster' ORDER BY version`,[ids.agency]);
  const policyAudits=async()=>rows(`SELECT actor_id AS "actorId",request_id AS "requestId",changes,result
    FROM audit_events WHERE agency_id=$1 AND object_type='agency_access_policy' AND object_id=$1
      AND event_type='agency.access-policy.updated' AND changes->>'role'='adjuster' ORDER BY occurred_at,id`,[ids.agency]);
  const otherRoleBefore=(await rows(policySql,[ids.agency,'assistant']))[0];
  const foreignBefore=(await rows(`SELECT agency_id AS "agencyId",role,client_scope AS "clientScope",claim_scope AS "claimScope",task_scope AS "taskScope",
    client_contact_visibility AS "clientContactVisibility",mortgage_visibility AS "mortgageVisibility",document_access AS "documentAccess",
    note_access AS "noteAccess",version,updated_by AS "updatedBy" FROM agency_access_policies
    WHERE agency_id<>$1 AND role='adjuster' ORDER BY agency_id LIMIT 1`,[ids.agency]))[0];
  assert.ok(foreignBefore,'A separate synthetic agency policy is present for the tenant-isolation control.');
  const policyBeforeSetup=await getPolicy();
  if(policyBeforeSetup.mortgageVisibility!=='visible'){
    await admin.query(`UPDATE agency_access_policies SET mortgage_visibility='visible',version=version+1,updated_by=$2,updated_at=clock_timestamp()
      WHERE agency_id=$1 AND role='adjuster'`,[ids.agency,manager.principalId]);
  }
  const baseline=await getPolicy(),baselineHistoryVersion=baseline.version;
  const hiddenVersion=baseline.version+1;
  assert.equal(baseline.mortgageVisibility,'visible');
  assert.equal(baseline.clientScope,'assigned_or_created');
  const auditsBefore=await policyAudits();
  const historyBefore=await history();
  const baselineHistory=historyBefore.find(row=>row.version===baselineHistoryVersion);
  assert.ok(baselineHistory&&baselineHistory.mortgageVisibility==='visible');

  await admin.query(`INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,$3,'active',$4)`,[client,ids.agency,clientName,session.principalId]);
  await admin.query(`INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status)
    VALUES($1,$2,$3,'Synthetic restricted property','Orlando','FL','32801','active')`,[property,ids.agency,client]);
  await admin.query(`INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,loan_status,escrow_status,status,created_by)
    VALUES($1,$2,$3,$4,'active','escrowed','active',$5)`,[mortgage,ids.agency,property,lender,session.principalId]);
  const clientFact=async()=>(await rows('SELECT id,display_name AS "displayName",status,created_by AS "createdBy" FROM clients WHERE agency_id=$1 AND id=$2',[ids.agency,client]))[0];
  const mortgageFact=async()=>(await rows('SELECT id,property_id AS "propertyId",lender_name AS "lenderName",status,version FROM property_mortgages WHERE agency_id=$1 AND id=$2',[ids.agency,mortgage]))[0];
  const profileResponse=await session.request('/v1/clients/'+client);assert.equal(profileResponse.status,200);
  assert.equal((await profileResponse.json()).id,client);
  const firstMortgageResponse=await session.request(mortgagePath+'?status=active');assert.equal(firstMortgageResponse.status,200);
  const firstMortgagePage=await firstMortgageResponse.json();
  assert.equal(firstMortgagePage.items[0].id,mortgage);assert.equal(firstMortgagePage.items[0].lenderName,lender);

  const enter=async node=>{await node.focus();await node.press('Enter');};
  const directory=(p,key,value)=>p.locator('[data-staff-directory-'+key+(value===undefined?'':'="'+value+'"')+']');
  const adminRoot=adminPage.locator('[data-access-policy-state]');
  const versionSummary=adminRoot.locator('[data-access-policy-current-version]');
  const currentVersion=async()=>Number(await versionSummary.getAttribute('data-access-policy-current-version'));
  const field=key=>adminRoot.locator('[data-access-policy-field="'+key+'"]');
  const waitAdminVersion=async version=>adminPage.waitForFunction(expected=>{
    const root=document.querySelector('[data-access-policy-state]');
    const summary=root?.querySelector('[data-access-policy-current-version]');
    return root?.dataset.accessPolicyState==='ready'&&Number(summary?.dataset.accessPolicyCurrentVersion)===expected;
  },version);
  const restoreResponse=version=>adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname===policyPath+'/history/'+version+'/restore');
  const capturePatches=[];
  await adminPage.route(origin+policyPath,async route=>{
    const request=route.request();
    if(request.method()==='PATCH')capturePatches.push({body:request.postDataJSON(),version:request.headers()['if-match'],key:request.headers()['idempotency-key']});
    return route.continue();
  });
  const patchResponse=()=>adminPage.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname===policyPath);
  async function accessPage(){
    await adminPage.goto(origin);
    const brandingLauncher=adminPage.locator('[data-staff-agency-branding-open]');
    const launcher=adminPage.locator('[data-staff-access-policies-open]');await launcher.waitFor();
    await brandingLauncher.waitFor();
    // The composed Admin shell exposes both dedicated actions. Visit Branding,
    // return to the profile, then enter Access Policies from that same shell.
    await enter(brandingLauncher);
    const brandingBack=adminPage.locator('[data-staff-agency-branding-back]');await brandingBack.waitFor();
    await enter(brandingBack);
    await brandingLauncher.waitFor();await launcher.waitFor();
    await enter(launcher);await adminRoot.waitFor();await waitAdminVersion(baseline.version);
    assert.equal(await adminPage.locator('[aria-label="Seleccionar rol para política de acceso"]').inputValue(),'adjuster');
    assert.equal(await field('mortgageVisibility').inputValue(),'visible');
    assert.ok(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'The policy page fits a 320px viewport.');
  }
  await accessPage();
  const openDirectory=async()=>{
    await page.goto(origin);
    await enter(directory(page,'open'));
    await directory(page,'search').fill(clientName);await directory(page,'search').press('Enter');
    await directory(page,'client',client).waitFor();await enter(directory(page,'client',client));
    await directory(page,'profile',client).waitFor();
  };
  await openDirectory();
  const initialTab=directory(page,'tab','mortgages');
  await initialTab.waitFor();
  const held=holdRead(mortgagePath),staleRead=page.waitForResponse(response=>new URL(response.url()).pathname===mortgagePath&&response.request().method()==='GET');
  await enter(initialTab);assert.equal(await held.received,200);
  await page.evaluate(privateLabel=>{
    window.staleMortgageInstalled=false;
    window.staleMortgageObserver=new MutationObserver(records=>{
      if(records.some(record=>[...record.addedNodes].some(node=>(node.textContent??'').includes(privateLabel))))window.staleMortgageInstalled=true;
    });window.staleMortgageObserver.observe(document.body,{childList:true,characterData:true,subtree:true});
  },lender);

  try{
    await field('mortgageVisibility').selectOption('hidden');
    assert.equal(await field('mortgageVisibility').inputValue(),'hidden');
    const hideResponse=patchResponse();await enter(adminRoot.locator('[data-access-policy-save]'));assert.equal((await hideResponse).status(),200);
    assert.ok(/adjuster/i.test(confirmations.at(-1))&&/versi[oó]n/i.test(confirmations.at(-1))&&confirmations.at(-1).includes(String(baseline.version)),
      'The reviewed confirmation identifies the Adjuster role and the current policy version.');
    assert.match(confirmations.at(-1),/Información hipotecaria/i);
    await waitAdminVersion(hiddenVersion);
    assert.equal((await getPolicy()).mortgageVisibility,'hidden');
    const hiddenAudit=(await policyAudits()).at(-1);
    assert.equal(hiddenAudit.actorId,manager.principalId);assert.deepEqual(hiddenAudit.changes,{role:'adjuster',changedScopes:['mortgageVisibility']});
  }finally{held.release();}
  const staleResponse=await staleRead;assert.equal(staleResponse.status(),200);
  assert.ok((await staleResponse.json()).items.some(item=>item.id===mortgage&&item.lenderName===lender));
  await directory(page,'profile',client).waitFor();
  await page.waitForFunction(()=>!document.querySelector('[data-staff-directory-tab="mortgages"]'));
  assert.equal(await page.evaluate(()=>{window.staleMortgageObserver.disconnect();return window.staleMortgageInstalled;}),false);
  assert.ok((await page.locator('body').innerText()).includes(clientName));
  assert.ok(!(await page.locator('body').innerText()).includes(lender));
  assert.equal(await directory(page,'tab','mortgages').count(),0);
  assert.equal((await session.request(mortgagePath+'?status=active')).status,404);
  const deniedCreate=await session.request('/v1/properties/'+property+'/mortgages',{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({lenderName:'Synthetic forbidden mortgage'})});
  assert.equal(deniedCreate.status,404);assert.equal(await rows('SELECT count(*)::int AS count FROM property_mortgages WHERE agency_id=$1 AND property_id=$2',[ids.agency,property]).then(result=>result[0].count),1);
  assert.deepEqual(await clientFact(),{id:client,displayName:clientName,status:'active',createdBy:session.principalId});
  assert.deepEqual(await mortgageFact(),{id:mortgage,propertyId:property,lenderName:lender,status:'active',version:1});

  const historyButton=adminPage.getByRole('button',{name:'Ver historial',exact:true});await enter(historyButton);
  await adminPage.locator('[data-access-policy-history-version="'+baselineHistoryVersion+'"]').waitFor();
  assert.ok(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await adminPage.locator('.staff-access-policy-history h3').evaluate(node=>node.scrollIntoView({block:'start',inline:'nearest'}));
  await adminPage.screenshot({path:path.join(evidence,'access-policy-history-open-320.png')});
  const restoreInitial=adminPage.locator('[data-access-policy-history-restore="'+baselineHistoryVersion+'"]');
  const firstRestoreResponse=restoreResponse(baselineHistoryVersion);await enter(restoreInitial);assert.equal((await firstRestoreResponse).status(),200);
  assert.match(confirmations.at(-1),new RegExp('versi[oó]n '+baselineHistoryVersion,'i'));
  const restoredVersion=baseline.version+2;await waitAdminVersion(restoredVersion);
  const primaryAudits=(await policyAudits()).slice(auditsBefore.length, auditsBefore.length+2);
  assert.equal(primaryAudits.length,2);
  assert.deepEqual(primaryAudits.map(row=>row.changes),[
    {role:'adjuster',changedScopes:['mortgageVisibility']},
    {role:'adjuster',changedScopes:['mortgageVisibility']},
  ]);
  assert.ok(primaryAudits.every(row=>row.actorId===manager.principalId));
  assert.equal((await getPolicy()).mortgageVisibility,'visible');
  assert.ok((await history()).some(row=>row.version===baselineHistoryVersion&&row.mortgageVisibility==='visible'));
  assert.equal((await session.request(mortgagePath+'?status=active')).status,200);
  // Keep the final review/restore/authority stage inside the real quota window.
  await reserveReadWindow(70);await openDirectory();
  await enter(directory(page,'tab','mortgages'));await directory(page,'related',mortgage).waitFor();
  assert.ok((await page.locator('[data-staff-directory-profile="'+client+'"]').innerText()).includes(lender));

  // A competing current version makes the review stale. The rejected PATCH must be followed by a fresh read and fresh operator review.
  const staleVersion=restoredVersion;
  await field('mortgageVisibility').selectOption('hidden');
  assert.equal(await field('mortgageVisibility').inputValue(),'hidden');
  const concurrent=await manager.request(policyPath,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+staleVersion+'"','idempotency-key':randomUUID()},body:JSON.stringify({clientScope:'agency_wide'})});
  assert.equal(concurrent.status,200);const concurrentVersion=staleVersion+1;
  const stalePatch=patchResponse();await enter(adminRoot.locator('[data-access-policy-save]'));assert.equal((await stalePatch).status(),412);
  await waitAdminVersion(concurrentVersion);
  assert.equal(await field('mortgageVisibility').inputValue(),'visible');
  assert.equal(await field('clientScope').inputValue(),'agency_wide');
  assert.equal(await adminRoot.locator('[data-access-policy-save]').isDisabled(),true);
  const stalePatchDetails=capturePatches.at(-1);
  assert.deepEqual(stalePatchDetails.body,{mortgageVisibility:'hidden'});assert.equal(stalePatchDetails.version,'"'+staleVersion+'"');
  const auditAfter412=await policyAudits();assert.equal(auditAfter412.length,auditsBefore.length+3);
  assert.deepEqual(auditAfter412.at(-1).changes,{role:'adjuster',changedScopes:['clientScope']});
  await field('mortgageVisibility').selectOption('hidden');
  assert.equal(await field('mortgageVisibility').inputValue(),'hidden');
  const reviewedSave=patchResponse();await enter(adminRoot.locator('[data-access-policy-save]'));assert.equal((await reviewedSave).status(),200);
  const reviewedVersion=concurrentVersion+1;await waitAdminVersion(reviewedVersion);
  const reviewedPatch=capturePatches.at(-1);assert.deepEqual(reviewedPatch.body,{mortgageVisibility:'hidden'});assert.equal(reviewedPatch.version,'"'+concurrentVersion+'"');
  assert.deepEqual((await policyAudits()).at(-1).changes,{role:'adjuster',changedScopes:['mortgageVisibility']});

  // The server commits this edit but the browser sees 502. It must not replay or call the commit successful.
  await field('mortgageVisibility').selectOption('visible');
  assert.equal(await field('mortgageVisibility').inputValue(),'visible');
  const beforeUncertainPatches=capturePatches.length;
  const uncertainOffset=events.length;
  const uncertain=loseWriteAcknowledgement(policyPath,'PATCH');
  const uncertainResponse=adminPage.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname===policyPath&&response.status()===502);
  await enter(adminRoot.locator('[data-access-policy-save]'));
  const committed=await uncertain;assert.equal(committed.statusCode,200);
  assert.equal((await uncertainResponse).status(),502);
  const uncertainVersion=reviewedVersion+1;
  await adminRoot.locator('[data-access-policy-uncertain]').waitFor();
  await waitAdminVersion(uncertainVersion);
  assert.ok(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'The uncertain acknowledgement panel fits a 320px viewport.');
  const focusWhenUncertain=await adminPage.evaluate(()=>{
    const node=document.activeElement;
    return {tagName:node?.tagName??null,id:node?.id??null,role:node?.getAttribute?.('role')??null,
      ariaLabel:node?.getAttribute?.('aria-label')??null,text:node?.textContent?.trim().slice(0,100)??null,
      datasets:node?Object.fromEntries([...node.attributes].filter(attribute=>attribute.name.startsWith('data-')).map(attribute=>[attribute.name,attribute.value])):{}};
  });
  const uncertainReview=adminRoot.locator('[data-access-policy-uncertain-review]');
  assert.equal(focusWhenUncertain.datasets['data-access-policy-uncertain-review'],'','Keyboard focus lands on the enabled review action after both reads finish.');
  assert.equal(await uncertainReview.isDisabled(),false);
  assert.equal(await uncertainReview.getAttribute('aria-describedby'),await adminRoot.locator('[data-access-policy-uncertain]').getAttribute('id'));
  await adminRoot.locator('[data-access-policy-uncertain-review]').evaluate(node=>node.scrollIntoView({block:'center',inline:'nearest'}));
  await adminPage.screenshot({path:path.join(evidence,'access-policy-uncertain-320.png')});
  assert.equal((await adminRoot.locator('[data-access-policy-uncertain]').innerText()),
    'El acuse sigue sin confirmarse. La política y su historial actuales están cargados; no se atribuye el cambio a este envío. Revisa ambos antes de iniciar otra operación.');
  assert.equal(await adminPage.getByRole('status').filter({hasText:'Política guardada y auditada'}).count(),0);
  await adminPage.waitForTimeout(250);
  assert.equal(capturePatches.length,beforeUncertainPatches+1,'A lost acknowledgement never triggers an automatic replay.');
  const uncertainPatch=capturePatches.at(-1);assert.deepEqual(uncertainPatch.body,{mortgageVisibility:'visible'});assert.equal(uncertainPatch.version,'"'+reviewedVersion+'"');assert.ok(uncertainPatch.key);
  assert.equal((await getPolicy()).version,uncertainVersion);assert.equal((await getPolicy()).mortgageVisibility,'visible');
  assert.deepEqual((await policyAudits()).at(-1).changes,{role:'adjuster',changedScopes:['mortgageVisibility']});
  assert.ok(await adminRoot.locator('[data-access-policy-history-version="'+uncertainVersion+'"]').count());
  const reconciledReads=events.slice(uncertainOffset).filter(event=>event.method==='GET'&&[policyListPath,policyPath+'/history'].includes(event.path));
  assert.ok(reconciledReads.some(event=>event.path===policyListPath),'The current policy was reread after the uncertain acknowledgement.');
  assert.ok(reconciledReads.some(event=>event.path===policyPath+'/history'),'The current role history was reread after the uncertain acknowledgement.');
  // The matching value does not prove the failed browser attempt's attribution; only acknowledge the reconciled state.
  const currentResponse=await manager.request(policyListPath);assert.equal(currentResponse.status,200);
  const currentPage=await currentResponse.json(),currentAdjuster=currentPage.items.find(item=>item.role==='adjuster');
  assert.equal(currentAdjuster.version,uncertainVersion);assert.equal(currentAdjuster.mortgageVisibility,'visible');
  const historyResponse=await manager.request(policyPath+'/history?limit=25');assert.equal(historyResponse.status,200);
  const currentHistory=await historyResponse.json();assert.ok(currentHistory.items.some(item=>item.version===uncertainVersion&&item.mortgageVisibility==='visible'));
  const uncertainPatchCount=capturePatches.length;
  await enter(adminRoot.locator('[data-access-policy-uncertain-review]'));
  await adminRoot.locator('[data-access-policy-uncertain]').waitFor({state:'detached'});
  assert.equal(capturePatches.length,uncertainPatchCount,'Acknowledging the reconciled state is read-only.');
  assert.equal(events.filter(event=>event.path===policyPath&&event.method==='PATCH').filter(event=>event.lostAcknowledgement).length,1);

  // Restore the exact pre-test version to return all policy fields to their original values.
  if(!(await adminPage.locator('[data-access-policy-history-version="'+baselineHistoryVersion+'"]').count())){
    const openHistory=adminPage.getByRole('button',{name:'Ver historial',exact:true});if(await openHistory.count())await enter(openHistory);
  }
  await adminPage.locator('[data-access-policy-history-restore="'+baselineHistoryVersion+'"]').waitFor();
  const finalRestore=restoreResponse(baselineHistoryVersion);await enter(adminPage.locator('[data-access-policy-history-restore="'+baselineHistoryVersion+'"]'));assert.equal((await finalRestore).status(),200);
  const finalVersion=uncertainVersion+1;await waitAdminVersion(finalVersion);
  const finalPolicy=await getPolicy();
  assert.deepEqual({...finalPolicy,version:baseline.version,updatedBy:baseline.updatedBy},baseline);
  const auditAtEnd=await policyAudits();assert.equal(auditAtEnd.length,auditsBefore.length+6);
  assert.deepEqual((await history()).filter(row=>row.version>=baseline.version&&row.version<=finalVersion).map(row=>row.version),Array.from({length:finalVersion-baseline.version+1},(_,i)=>baseline.version+i));

  // Returning from the dedicated view restores keyboard focus to its launcher.
  await enter(adminPage.locator('[data-staff-access-policies-back]'));
  const accessLauncher=adminPage.locator('[data-staff-access-policies-open]');await accessLauncher.waitFor();
  await adminPage.locator('[data-staff-agency-branding-open]').waitFor();
  await adminPage.waitForFunction(()=>document.activeElement?.matches('[data-staff-access-policies-open]'));
  assert.ok(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

  // Keep the operator inside the editor with an unsubmitted proposal while its Admin authority changes.
  await enter(accessLauncher);await adminRoot.waitFor();await waitAdminVersion(finalVersion);
  await field('mortgageVisibility').selectOption('hidden');
  assert.equal(await adminRoot.locator('[data-access-policy-save]').isDisabled(),false);
  const policyBeforeAuthorityLoss=await getPolicy(),auditsBeforeAuthorityLoss=await policyAudits(),patchesBeforeAuthorityLoss=capturePatches.length;
  // The same authenticated, active membership is now an Adjuster, not an Admin.
  await admin.query("UPDATE memberships SET role='adjuster',version=version+1 WHERE agency_id=$1 AND id=$2 AND role='agency_admin'",[ids.agency,manager.membershipId]);
  const remainingAuthority=await manager.request(capabilityPath);assert.equal(remainingAuthority.status,200);
  const capabilitySnapshot=await remainingAuthority.json();assert.equal(capabilitySnapshot.role,'adjuster');assert.ok(!capabilitySnapshot.capabilities.includes('agency.access.manage'));
  const deniedPolicyList=await manager.request('/v1/agency/access-policies');assert.equal(deniedPolicyList.status,403);
  await enter(adminRoot.locator('[data-access-policy-save]'));
  await adminPage.waitForFunction(()=>!document.querySelector('[data-staff-access-policies-open]')
    &&!document.querySelector('[data-staff-agency-branding-open]')&&!document.querySelector('[data-access-policy-state]'));
  assert.equal(capturePatches.length,patchesBeforeAuthorityLoss,'The stale Admin proposal never reaches PATCH.');
  const policyAfterAuthorityLoss=await getPolicy(),auditsAfterAuthorityLoss=await policyAudits();
  assert.deepEqual(policyAfterAuthorityLoss,policyBeforeAuthorityLoss);
  assert.deepEqual(auditsAfterAuthorityLoss,auditsBeforeAuthorityLoss);
  assert.equal(await manager.request(capabilityPath).then(response=>response.status),200,'The same session remains authenticated after losing Admin authority.');

  assert.deepEqual(await rows(policySql,[ids.agency,'assistant']).then(result=>result[0]),otherRoleBefore);
  assert.deepEqual(await rows(`SELECT agency_id AS "agencyId",role,client_scope AS "clientScope",claim_scope AS "claimScope",task_scope AS "taskScope",
    client_contact_visibility AS "clientContactVisibility",mortgage_visibility AS "mortgageVisibility",document_access AS "documentAccess",
    note_access AS "noteAccess",version,updated_by AS "updatedBy" FROM agency_access_policies WHERE agency_id=$1 AND role='adjuster'`,[foreignBefore.agencyId]).then(result=>result[0]),foreignBefore);
  assert.deepEqual(await clientFact(),{id:client,displayName:clientName,status:'active',createdBy:session.principalId});
  assert.deepEqual(await mortgageFact(),{id:mortgage,propertyId:property,lenderName:lender,status:'active',version:1});
  const rateLimit429Responses=events.filter(event=>event.status===429).length;
  assert.equal(rateLimit429Responses,0,'The production-rate-limit browser journey completes without 429 responses.');
  assert.equal(fixture.providerCalls,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  await writeFile(path.join(evidence,'scope-visibility-verified.json'),JSON.stringify({bundle,hashes,actualHttpPostgresChromium:true,syntheticOnly:true,viewport:320,
    activeAdjuster:{principalId:session.principalId,membershipId:session.membershipId,clientProfileRetained:true,hiddenPolicyRemovedMortgageTab:true,heldOld200Status:staleResponse.status(),heldOld200ContainedSyntheticMortgage:true,staleMortgageMutationsInstalled:false,postHideMortgageGetStatus:404,postHideMortgageCreateStatus:deniedCreate.status,restoredMortgageGetStatus:200},
    policy:{baselineVersion:baseline.version,hiddenVersion,restoredVersion,primaryAuditCount:2,primaryAuditChanges:primaryAudits.map(row=>row.changes.changedScopes),restoredExactHistoryVersion:baselineHistoryVersion,
      rejectedIfMatchStatus:412,rejectedIfMatchVersion:staleVersion,concurrentCurrentVersion:concurrentVersion,post412FreshReviewVersion:reviewedVersion,uncertainAckBrowserStatus:502,uncertainAckCommittedStatus:committed.statusCode,
      uncertainAckMutations:1,noAutomaticReplay:true,noSuccessAttributionBeforeExplicitRead:true,reconciledCurrentVersion:uncertainVersion,reconciledHistoryVersion:uncertainVersion,
      finalRestoredVersion:finalVersion,finalFieldsEqualBaseline:true},
    isolation:{assistantUnchanged:true,foreignAgencyPolicyUnchanged:true,clientRetained:true,mortgageFactUnchanged:true},
    adminAuthority:{membershipStayedActive:true,sessionCapabilityReadStatus:200,roleAfterReassignment:capabilitySnapshot.role,managementCapabilityAfterReassignment:false,policyRouteAfterReassignment:deniedPolicyList.status,
      editorRetiredAfterPendingSave:true,staleAdminProposalSent:false,policyVersionAndValuesUnchanged:true,policyAuditsUnchanged:true,
      bothDedicatedLaunchersRemoved:true,keyboardReturnFocus:true},
    focusWhenUncertain,screenshots:['access-policy-history-open-320.png','access-policy-uncertain-320.png'],
    browserEvents:events.length,productionRateLimitEnabled:true,rateLimit429Responses,providerCalls:fixture.providerCalls,browserErrors:errors,externalRequests:external},null,2));
});
