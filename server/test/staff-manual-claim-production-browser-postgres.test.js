import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture,staffFixtureDigest} from './staff-dedicated-browser-fixture.js';
import {verifyClientDirectory} from './staff-entry-directory-native.js';
import {archiveTransitions,verifyClaimArchive} from './staff-entry-archive-native.js';
import {intakeStages,intakeTransitions,verifyClaimWorkflow} from './staff-entry-workflow-native.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
test('Staff manual Claim intake recovers a committed write and retains only current Client relationships', {timeout:120000},async t=>{
  const {bundle,profile,entryFile,manifest,packed,hashes,events,external,errors,page,session,fixture,origin,holdWrite,holdRead,reserveReadWindow}=
    await createStaffBrowserFixture(t,evidence);
  const actor=session.principalId;
  await admin.query('UPDATE clients SET created_by=$1 WHERE agency_id=$2 AND id=$3',[actor,ids.agency,ids.client]);
  const setWrite=async enabled=>{
    const caps=['clients.read','claims.read',...(enabled?['claims.write']:[])];
    const update=await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,ids.agency]);
    assert.equal(update.rowCount,1);
  };
  await setWrite(true);
  const workflow={id:randomUUID(),version:37,stage:'initial_inspection'};
  await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)
    VALUES($1,$2,$3,'published',$4,$5,$6)`,[workflow.id,ids.agency,workflow.version,workflow.stage,JSON.stringify(intakeStages),JSON.stringify([...intakeTransitions,...archiveTransitions])]);
  const extraHolder=randomUUID();
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic second holder','active')",[extraHolder,ids.agency,ids.client]);
  const {rows:[links]}=await admin.query('SELECT property_id,policy_id FROM claims WHERE agency_id=$1 AND id=$2',[ids.agency,ids.claim]);
  assert.ok(links.property_id && links.policy_id);
  const archived={holder:randomUUID(),property:randomUUID(),policy:randomUUID()};
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic archived holder','archived')",[archived.holder,ids.agency,ids.client]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Archived address','Test','FL','00000','archived')",[archived.property,ids.agency,ids.client]);
  await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,expiration_date,status) VALUES($1,$2,$3,$4,'Archived carrier','TEST-ARCHIVED','2026-01-01','2027-01-01','archived')",[archived.policy,ids.agency,ids.client,links.property_id]);
  const clickKey=async locator=>{await locator.focus();await locator.press('Enter');};
  const asset=key=>page.locator('[data-client-relation-focus="asset:'+key+'"]');
  const form=page.locator('[data-client-asset-form="claim"]');
  async function clients(recoveryOnly=false){
    await clickKey(page.locator('[data-staff-portfolio-open]'));
    const launch=page.locator(recoveryOnly?'[data-staff-manual-claim-recovery-open]':'[data-staff-manual-claim-open]');
    await launch.waitFor();
    if(recoveryOnly)assert.equal(await page.locator('[data-staff-manual-claim-open]').count(),0);
    await clickKey(launch);
    const q=page.locator('[data-staff-claim-client-search] input[name=q]');
    await q.fill('Synthetic Client A');await q.press('Enter');
    await page.locator(recoveryOnly?'[data-staff-claim-resume="'+ids.client+'"]':'[data-staff-claim-client="'+ids.client+'"]').waitFor();
  }
  async function review(policyId,date){
    await clickKey(page.locator('[data-staff-claim-client="'+ids.client+'"]'));
    await form.locator('select[name=propertyId]').selectOption(links.property_id);
    for(const id of Object.values(archived))assert.equal(await form.locator('[value="'+id+'"]').count(),0);
    if(policyId)await form.locator('select[name=policyId]').selectOption(policyId);
    for(const holder of [extraHolder,ids.holder])await form.locator('input[value="'+holder+'"]').check();
    await form.locator('[name=lossType]').selectOption('fire');
    await form.locator('[name=lossDate]').fill(date);
    await clickKey(asset('review'));await asset('confirm').waitFor();
    assert.ok((await form.innerText()).includes('Synthetic second holder'));
  }
  const posts=()=>events.filter(e=>e.method==='POST'&&e.path==='/v1/claims');
  const intentPath='/v1/clients/'+ids.client+'/claim-creation-intent';
  const saved=async keyHash=>(await admin.query(`SELECT c.id,c.claim_number,c.client_id,c.property_id,c.policy_id,c.loss_type,
    c.loss_date::text AS loss_date,c.region,c.version,r.actor_id,c.status,c.stage,c.workflow_id,c.workflow_version,
    ARRAY(SELECT a.actor_id FROM audit_events a WHERE a.agency_id=c.agency_id AND a.object_id=c.id AND a.object_type='claim' AND a.event_type='claim.created') AS creators,
    ARRAY(SELECT policyholder_id FROM claim_policyholders h WHERE h.agency_id=c.agency_id AND h.claim_id=c.id ORDER BY policyholder_id) AS holders,
    (SELECT count(*)::int FROM approval_requests a WHERE a.agency_id=c.agency_id AND a.claim_id=c.id AND action_type='email_draft') AS welcome
    FROM claim_creation_receipts r JOIN claims c ON c.agency_id=r.agency_id AND c.id=r.claim_id
    WHERE r.agency_id=$1 AND r.actor_id=$2 AND r.key_hash=$3`,[ids.agency,actor,keyHash])).rows;
  await page.goto(origin);await clients();await review(links.policy_id,'2026-10-15');
  assert.equal(posts().length,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(evidence,'manual-review-320.png'),fullPage:true});
  const committed=holdWrite('/v1/claims');await clickKey(asset('confirm'));assert.equal(await committed,201);
  const [admitted]=posts();assert.equal(admitted.membership,session.membershipId);assert.equal(admitted.session,true);
  const [claim]=await saved(admitted.keyHash);
  assert.deepEqual(claim,{id:claim.id,claim_number:claim.claim_number,client_id:ids.client,property_id:links.property_id,policy_id:links.policy_id,
    loss_type:'fire',loss_date:'2026-10-15',region:'FL',version:1,actor_id:actor,status:'open',stage:workflow.stage,workflow_id:workflow.id,workflow_version:workflow.version,creators:[actor],holders:[extraHolder,ids.holder].sort(),welcome:1});
  const slot='ocs.staff-client-asset.v1:'+ids.agency+':'+session.membershipId+':'+ids.client;
  const marker=await page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),slot);
  assert.equal(staffFixtureDigest(marker.key),admitted.keyHash);
  assert.doesNotMatch(JSON.stringify(marker),/Synthetic|2026-10-15|carrierName|policyholderIds/);
  await setWrite(false);
  const recoveryStart=events.length;
  await page.reload();await clients(true);await clickKey(page.locator('[data-staff-claim-resume="'+ids.client+'"]'));
  await asset('result').waitFor();
  for(const action of ['confirm','review','fence','retry'])assert.equal(await asset(action).count(),0);
  await clickKey(asset('result'));await clickKey(page.locator('[data-staff-manual-claim-detail="'+claim.id+'"]'));
  await page.locator('[data-staff-claim-summary="'+claim.id+'"]').waitFor();
  assert.equal(posts().length,1);
  const recovery=events.slice(recoveryStart);
  assert.ok(recovery.length>0 && recovery.every(event=>event.method==='GET'));
  assert.ok(recovery.some(event=>event.path===intentPath && event.status===200 && event.keyHash===admitted.keyHash));
  assert.ok(events.some(e=>e.method==='GET'&&e.path===intentPath&&e.status===200&&e.keyHash===admitted.keyHash));
  assert.deepEqual(await saved(admitted.keyHash),[claim]);
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),slot),null);
  await clickKey(page.getByRole('button',{name:'Volver a la cartera',exact:true}));
  const search=page.locator('input[type=search]');
  const reference=await page.locator('[id="ocs-staff-portfolio-ref-'+claim.id+'"]').innerText();
  assert.equal(claim.claim_number,null);
  await search.fill('Synthetic Client A');await search.press('Enter');
  await clickKey(page.locator('[data-staff-claim-open="'+claim.id+'"]'));
  const summary=page.locator('[data-staff-claim-summary="'+claim.id+'"]');
  await summary.waitFor();assert.ok((await summary.innerText()).includes(reference));
  await page.screenshot({path:path.join(evidence,'recovered-detail-320.png'),fullPage:true});
  await setWrite(true);
  await page.reload();await clients();await review(null,'2026-10-16');await clickKey(asset('confirm'));
  await page.locator('[data-staff-manual-claim-detail]').waitFor();
  assert.equal(posts().length,2);
  const [uninsured]=await saved(posts()[1].keyHash);
  assert.equal(uninsured.policy_id,null);assert.equal(uninsured.property_id,links.property_id);
  assert.deepEqual(uninsured.holders,claim.holders);assert.equal(uninsured.welcome,1);
  await verifyClaimWorkflow({admin,agencyId:ids.agency,claim:uninsured,session,page,events,evidence,bundle,setWrite,holdWrite});
  await verifyClaimArchive({admin,agencyId:ids.agency,claim:uninsured,siblingId:claim.id,session,page,events,evidence,bundle,holdWrite});
  // Reserve a complete minute if the previous Claim scenarios used the shared IP's read allowance.
  await reserveReadWindow(180);
  await verifyClientDirectory({admin,agencyId:ids.agency,claim,session,page,events,evidence,bundle,holdRead,archived});
  await setWrite(true);
  const foreign=(await admin.query('SELECT id FROM clients WHERE agency_id<>$1 ORDER BY id LIMIT 1',[ids.agency])).rows[0].id;
  const hidden=await session.request('/v1/clients/'+foreign+'/claim-creation-intent',{headers:{'idempotency-key':marker.key}});
  const missing=await session.request('/v1/clients/'+randomUUID()+'/claim-creation-intent',{headers:{'idempotency-key':marker.key}});
  assert.equal(hidden.status,404);assert.equal(missing.status,404);
  assert.equal((await hidden.json()).detail,(await missing.json()).detail);
  await page.reload();await clients();await review(null,'2026-10-17');
  await session.revoke();
  const denied=page.waitForResponse(response=>new URL(response.url()).pathname.startsWith('/v1/') && [401,403].includes(response.status()));
  await clickKey(asset('confirm'));await denied;
  await form.waitFor({state:'detached'});
  assert.equal(posts().length,2);
  const expiredReceipt=await session.request(intentPath,{headers:{'idempotency-key':marker.key}});
  assert.equal(expiredReceipt.status,401);assert.equal(Object.hasOwn(await expiredReceipt.json(),'claimId'),false);
  assert.equal(await page.locator('[data-staff-manual-claim-detail]').count(),0);
  assert.deepEqual(await saved(admitted.keyHash),[claim]);assert.equal(fixture.providerCalls,0);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  if(manifest){
    assert.ok(Object.keys(hashes).some(file=>file.startsWith('assets/staff-entry-manual-claim-')));
    assert.ok(Object.keys(hashes).some(file=>file.startsWith('assets/staff-entry-claim-workflow-')));
    assert.ok(Object.keys(hashes).some(file=>file.startsWith('assets/staff-entry-client-directory-')));
    for(const [file,hash] of Object.entries(hashes))assert.equal(hash,packed.get('dist/'+file),file);
  }
  await writeFile(path.join(evidence,'verified.json'),JSON.stringify({bundle,profile,entryFile,assetHashes:hashes,viewport:320,openedFromPortfolioSearch:true,oneCreationAudit:true,publishedWorkflow:workflow,readOnlyRecoveryAfterWriteRevocation:true,recoveryGetCount:recovery.length,revokedRecoveryDenied:true,archivedRelationshipsExcluded:true,policyOptional:true,twoHolders:true,
    recoveredByOriginalKey:true,firstCommandPosts:1,welcomePerClaim:1,revokedBeforeConfirmation:true,foreignReferenceDenied:true,
    externalRequests:external.length,providerCalls:fixture.providerCalls},null,2));
});
