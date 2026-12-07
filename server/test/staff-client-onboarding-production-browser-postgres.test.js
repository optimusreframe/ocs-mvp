import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture,staffFixtureDigest} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Staff creates a Client and its linked records, recovers its original receipt, and selects them in a Claim review',{timeout:120000},async t=>{
  const {page,session,events,holdWrite,origin,bundle,hashes,errors,external,fixture}=await createStaffBrowserFixture(t,evidence);
  const agency=ids.agency,actor=session.principalId;
  async function allowClientWrite(enabled,claimWrite=true){
    const caps=['clients.read','claims.read',...(claimWrite?['claims.write']:[]),...(enabled?['clients.write']:[])];
    assert.equal((await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,agency])).rowCount,1);
  }
  await allowClientWrite(true);
  assert.equal((await admin.query("UPDATE agency_access_policies SET client_contact_visibility='visible',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[agency])).rowCount,1);
  const suffix=randomUUID().slice(0,8),name='Synthetic intake '+suffix,corrected=name+' corrected';
  const email=suffix+'@example.invalid',phone='5550104200',holderName='Synthetic additional holder '+suffix;
  const propertyFields={addressLine1:'10 Synthetic '+suffix+' Street',city:'Orlando',region:'FL',postalCode:'32801'};
  const policyFields={carrierName:'Synthetic carrier '+suffix,policyNumber:'TEST-PRIVATE-'+suffix,effectiveDate:'2026-01-01',expirationDate:'2027-01-01'};
  const press=async element=>{await element.focus();await element.press('Enter');};
  const dir=key=>page.locator('[data-staff-directory-'+key+']');
  const intake=key=>page.locator('[data-client-intake-focus="'+key+'"]');
  const edit=key=>page.locator('[data-client-edit-focus="'+key+'"]');
  const asset=key=>page.locator('[data-client-relation-focus="asset:'+key+'"]');
  const mutation=(method,pathname)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===pathname);
  const writes=()=>events.filter(e=>['POST','PATCH','DELETE','PUT'].includes(e.method));
  const query=async(sql,args)=>(await admin.query(sql,args)).rows;
  assert.deepEqual(await query('SELECT id FROM clients WHERE agency_id=$1 AND (display_name=$2 OR email=$3)',[agency,name,email]),[]);
  await page.goto(origin);await press(dir('open'));await press(dir('create'));
  await intake('displayName').fill(name);await intake('email').fill(email);await intake('phone').fill(phone);
  const commit=holdWrite('/v1/clients');await press(intake('save'));assert.equal(await commit,201);
  const original=writes().find(e=>e.path==='/v1/clients');assert.ok(original.keyHash);
  const rows=await query('SELECT id,version,created_by,display_name,email,phone FROM clients WHERE agency_id=$1 AND email=$2',[agency,email]);
  assert.equal(rows.length,1);const clientId=rows[0].id,clientPath='/v1/clients/'+clientId;
  assert.deepEqual(rows[0],{id:clientId,version:1,created_by:actor,display_name:name,email,phone});
  const slot='ocs.staff-client-create-intent.v1:'+agency+':'+session.membershipId;
  const marker=await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),slot);
  assert.deepEqual(Object.keys(marker).sort(),['createdAt','key','role','version']);
  assert.equal(staffFixtureDigest(marker.key),original.keyHash);
  const profile=page.locator('[data-staff-directory-profile="'+clientId+'"]');
  const recoveryStart=events.length;
  await page.reload();await press(dir('open'));await press(dir('create'));await profile.waitFor();
  const recovery=events.slice(recoveryStart);
  assert.ok(recovery.every(e=>e.method==='GET'));assert.ok(recovery.some(e=>e.path==='/v1/clients/create-attempt'&&e.keyHash===original.keyHash&&e.status===200));
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),slot),null);
  await admin.query("UPDATE agency_access_policies SET client_contact_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[agency]);
  await page.reload();await press(dir('open'));await dir('search').fill(name);await dir('search').press('Enter');
  await press(page.locator('[data-staff-directory-client="'+clientId+'"]'));
  await press(dir('edit'));assert.equal(await edit('email').count(),0);assert.equal(await edit('phone').count(),0);
  await edit('displayName').fill(corrected);await press(edit('review'));
  const concurrentPhone='5550104211';
  const concurrent=await session.request(clientPath,{method:'PATCH',headers:{'idempotency-key':randomUUID(),'if-match':'"1"','content-type':'application/json'},body:JSON.stringify({phone:concurrentPhone})});
  assert.equal(concurrent.status,200);assert.equal((await concurrent.json()).version,2);
  const beforeConflict=writes().length;await press(edit('confirm'));
  await page.waitForFunction(()=>document.querySelector('[data-client-edit-focus="confirm"]')?.disabled===true&&document.querySelector('.staff-client-directory-form [role=alert]'));
  assert.equal(writes().length,beforeConflict);
  assert.deepEqual(await query('SELECT display_name,phone,version FROM clients WHERE agency_id=$1 AND id=$2',[agency,clientId]),[{display_name:name,phone:concurrentPhone,version:2}]);
  await press(edit('cancel'));await press(dir('edit'));await edit('displayName').fill(corrected);await press(edit('review'));
  const changed=mutation('PATCH',clientPath);await press(edit('confirm'));const edited=await changed;
  assert.equal(edited.status(),200);assert.deepEqual(edited.request().postDataJSON(),{displayName:corrected});assert.equal(edited.request().headers()['if-match'],'"2"');assert.equal((await edited.json()).version,3);
  await profile.waitFor();assert.ok((await profile.innerText()).includes(corrected));

  async function createRelated(launch,fields,route){
    await press(launch);
    for(const [key,value] of Object.entries(fields))await asset('field:'+key).fill(value);
    await press(asset('review'));await asset('confirm').waitFor();
    const response=mutation('POST',route);await press(asset('confirm'));const saved=await response;
    assert.equal(saved.status(),201);const entity=await saved.json();assert.equal(entity.clientId,clientId);
    await profile.waitFor();return entity.id;
  }
  const propertyId=await createRelated(dir('new-property'),propertyFields,'/v1/properties');
  async function reopenProfile(){
    await page.reload();await press(dir('open'));await dir('search').fill(corrected);await dir('search').press('Enter');
    await press(page.locator('[data-staff-directory-client="'+clientId+'"]'));await profile.waitFor();
  }
  const holderPath=clientPath+'/policyholders';
  await press(dir('new-holder'));await asset('field:displayName').fill(holderName);await press(asset('review'));
  const holderCommit=holdWrite(holderPath);await press(asset('confirm'));assert.equal(await holderCommit,201);
  const holders=await query('SELECT id FROM policyholders WHERE agency_id=$1 AND client_id=$2 AND display_name=$3',[agency,clientId,holderName]);
  assert.equal(holders.length,1);const holderId=holders[0].id;
  const holderJournal='ocs.staff-client-asset.v1:'+agency+':'+session.membershipId+':'+clientId;
  const holderMarker=await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),holderJournal);
  const holderWrite=writes().find(e=>e.path===holderPath);
  assert.equal(holderMarker.entity,'policyholder');assert.equal(staffFixtureDigest(holderMarker.key),holderWrite.keyHash);
  assert.ok(!JSON.stringify(holderMarker).includes(holderName));
  const holderRecoverStart=events.length;await reopenProfile();await press(dir('asset-recover'));
  const holderTab=page.locator('[data-staff-directory-tab="policyholders"]');
  const principal=page.locator('[data-staff-directory-related="'+clientId+'"]'),additional=page.locator('[data-staff-directory-related="'+holderId+'"]');
  await additional.waitFor();assert.equal(await holderTab.getAttribute('aria-pressed'),'true');assert.equal(await principal.count(),1);
  assert.ok((await additional.innerText()).includes(holderName));assert.ok((await principal.innerText()).includes(name));
  const recoveredHolder=events.slice(holderRecoverStart);assert.ok(recoveredHolder.every(e=>e.method==='GET'));
  assert.ok(recoveredHolder.some(e=>e.path===clientPath+'/policyholder-write-intent'&&e.keyHash===holderWrite.keyHash&&e.status===200));
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),holderJournal),null);
  await page.screenshot({path:path.join(evidence,'onboarded-holders-320.png'),fullPage:true});
  await allowClientWrite(true,false);await press(holderTab);await page.locator('[data-staff-directory-tab="properties"][aria-pressed=true]').waitFor();
  assert.equal(await holderTab.count(),0);assert.equal(await dir('new-holder').count(),0);
  assert.equal(await principal.count(),0);assert.equal(await additional.count(),0);
  assert.equal(await dir('new-property').count(),1);assert.equal((await session.request(holderPath)).status,403);
  await allowClientWrite(true);await reopenProfile();
  const properties=page.locator('[data-staff-directory-tab="properties"]');await press(properties);
  const policyId=await createRelated(page.locator('[data-staff-directory-new-policy="'+propertyId+'"]'),policyFields,'/v1/policies');
  const stored=await query(`SELECT c.id AS client,c.display_name,c.email,c.phone,c.version,c.created_by,
    pr.id AS property,pr.address_line1,pr.city,pr.region,pr.postal_code,
    p.id AS policy,p.property_id AS insured_property,p.policy_number,p.carrier_name,
    h.id AS holder,h.display_name AS holder_name
    FROM clients c JOIN properties pr ON pr.agency_id=c.agency_id AND pr.client_id=c.id
    JOIN policies p ON p.agency_id=c.agency_id AND p.client_id=c.id AND p.property_id=pr.id
    JOIN policyholders h ON h.agency_id=c.agency_id AND h.client_id=c.id AND h.id<>c.id
    WHERE c.agency_id=$1 AND c.email=$2`,[agency,email]);
  assert.deepEqual(stored,[{client:clientId,display_name:corrected,email,phone:concurrentPhone,version:3,created_by:actor,
    property:propertyId,address_line1:propertyFields.addressLine1,city:'Orlando',region:'FL',postal_code:'32801',
    policy:policyId,insured_property:propertyId,policy_number:policyFields.policyNumber,carrier_name:policyFields.carrierName,holder:holderId,holder_name:holderName}]);
  const counts=await query(`SELECT (SELECT count(*)::int FROM clients WHERE agency_id=$1 AND email=$2) AS clients,
    (SELECT count(*)::int FROM properties WHERE agency_id=$1 AND client_id=$3) AS properties,
    (SELECT count(*)::int FROM policies WHERE agency_id=$1 AND client_id=$3) AS policies,
    (SELECT count(*)::int FROM policyholders WHERE agency_id=$1 AND client_id=$3) AS holders`,[agency,email,clientId]);
  assert.deepEqual(counts,[{clients:1,properties:1,policies:1,holders:2}]);
  const audit=await query("SELECT actor_id,event_type,object_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=ANY($2::uuid[]) ORDER BY occurred_at,id",[agency,[clientId,propertyId,holderId,policyId]]);
  assert.deepEqual(audit.map(e=>[e.actor_id,e.event_type,e.object_id]),[
    [actor,'client.created',clientId],[actor,'client.updated',clientId],[actor,'client.updated',clientId],[actor,'property.created',propertyId],
    [actor,'policyholder.created',holderId],[actor,'policy.created',policyId],
  ]);
  assert.deepEqual(audit[1].changes.changedFields,['phone']);assert.deepEqual(audit[2].changes.changedFields,['displayName']);
  for(const value of [corrected,email,phone,holderName,policyFields.policyNumber])assert.ok(!JSON.stringify(audit).includes(value));
  const foreign=(await query('SELECT id FROM clients WHERE agency_id<>$1 LIMIT 1',[agency]))[0].id;
  const denied=await session.request('/v1/clients/'+foreign),missing=await session.request('/v1/clients/'+randomUUID());
  assert.equal(denied.status,404);assert.equal(missing.status,404);assert.equal((await denied.json()).detail,(await missing.json()).detail);
  const foreignProperty=(await query('SELECT id FROM properties WHERE agency_id<>$1 ORDER BY id LIMIT 1',[agency]))[0].id;
  const deniedLink=await session.request('/v1/policies',{method:'POST',headers:{'idempotency-key':randomUUID(),'content-type':'application/json'},
    body:JSON.stringify({...policyFields,clientId,propertyId:foreignProperty})});
  assert.equal(deniedLink.status,404);
  assert.deepEqual(await query('SELECT id,property_id FROM policies WHERE agency_id=$1 AND client_id=$2',[agency,clientId]),[{id:policyId,property_id:propertyId}]);
  await page.reload();await press(page.locator('[data-staff-portfolio-open]'));await press(page.locator('[data-staff-manual-claim-open]'));
  const lookup=page.locator('[data-staff-claim-client-search] input[name=q]');await lookup.fill(corrected);await lookup.press('Enter');
  await press(page.locator('[data-staff-claim-client="'+clientId+'"]'));const form=page.locator('[data-client-asset-form="claim"]');
  await form.locator('[name=propertyId]').selectOption(propertyId);await form.locator('[name=policyId]').selectOption(policyId);
  await form.locator('input[value="'+holderId+'"]').check();await form.locator('[name=lossType]').selectOption('fire');
  await form.locator('[name=lossDate]').fill('2026-10-22');await press(asset('review'));await asset('confirm').waitFor();
  assert.ok((await form.innerText()).includes(holderName));assert.ok((await form.innerText()).includes(policyFields.carrierName));
  await page.screenshot({path:path.join(evidence,'onboarded-claim-review-320.png'),fullPage:true});
  assert.deepEqual(await query('SELECT id FROM claims WHERE agency_id=$1 AND client_id=$2',[agency,clientId]),[]);
  await page.reload();await press(dir('open'));const search=dir('search');await search.fill(corrected);await search.press('Enter');
  await press(page.locator('[data-staff-directory-client="'+clientId+'"]'));await press(dir('edit'));
  await edit('displayName').fill('Synthetic denied update');await press(edit('review'));await edit('confirm').waitFor();
  await allowClientWrite(false);const recheck=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/agency/my-capabilities');
  await press(edit('confirm'));await recheck;await edit('confirm').waitFor({state:'detached'});await profile.waitFor();
  assert.ok((await profile.innerText()).includes(corrected));
  assert.equal(await dir('edit').count(),0);assert.equal(await dir('new-property').count(),0);assert.equal(await dir('new-holder').count(),0);
  assert.equal(await dir('new-policy').count(),0);await press(holderTab);await additional.waitFor();
  assert.equal(await principal.count(),1);assert.equal(await dir('new-holder').count(),0);
  assert.deepEqual(await query('SELECT version,display_name FROM clients WHERE agency_id=$1 AND id=$2',[agency,clientId]),[{version:3,display_name:corrected}]);
  assert.deepEqual(writes().map(e=>[e.method,e.path,e.status]),[['POST','/v1/clients',201],['PATCH',clientPath,200],['POST','/v1/properties',201],['POST',clientPath+'/policyholders',201],['POST','/v1/policies',201]]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'onboarding-verified.json'),JSON.stringify({bundle,hashes,viewport:320,clientId,propertyId,holderId,policyId,
    lostClientAcknowledgmentRecovered:true,recoveryGetCount:recovery.length,clientVersion:3,staleReviewRequiredFreshConfirmation:true,oneClientCreation:true,hiddenContactPreservedByNameOnlyPatch:true,primaryAndAdditionalHolders:true,holderAcknowledgmentRecovered:true,holderRecoveryGetCount:recoveredHolder.length,holderReadRemovedWithoutClaimWrite:true,
    fiveSuccessfulWrites:true,auditCount:audit.length,foreignStatus:404,foreignPropertyLinkStatus:404,revokePreventedUpdate:true,claimReviewVerified:true},null,2));
});
