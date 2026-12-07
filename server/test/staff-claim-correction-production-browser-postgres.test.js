import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);

test('Staff corrects claim metadata with version, regional eligibility and durable original acknowledgements',{timeout:180000},async t=>{
  const {page,session,origin,bundle,hashes,events,errors,external,fixture,holdResponse,holdWrite,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const root='/v1/claims/'+ids.claim,lookup=root+'/update-write-intent',number='SYN-CORRECTION-5';
  const caps=['claims.read','claims.write','clients.read','activity.read'];
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  await access(caps);
  await admin.query("UPDATE claims SET claim_number=$3,region='FL',loss_type='water',assignee_membership_id=$4 WHERE agency_id=$1 AND id=$2",[ids.agency,ids.claim,number,session.membershipId]);
  await admin.query("INSERT INTO adjuster_licenses(id,agency_id,membership_id,region,valid_from,expires_at,status) VALUES($1,$2,$3,'AZ',CURRENT_DATE-1,CURRENT_DATE+30,'active')",[randomUUID(),ids.agency,session.membershipId]);
  assert.equal((await admin.query("SELECT id FROM adjuster_licenses WHERE agency_id=$1 AND membership_id=$2 AND region='AK' AND status='active' AND CURRENT_DATE BETWEEN valid_from AND expires_at",[ids.agency,session.membershipId])).rowCount,0);
  await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,status,priority,created_by,assignee_membership_id) VALUES($1,$2,$3,'Synthetic unchanged task','open','normal',$4,$5)",[randomUUID(),ids.agency,ids.claim,session.principalId,session.membershipId]);
  const readRecord=async()=>(await admin.query("SELECT loss_type,loss_date::text,region,version FROM claims WHERE agency_id=$1 AND id=$2",[ids.agency,ids.claim])).rows[0];
  const audit=async()=>(await admin.query("SELECT id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.updated' ORDER BY occurred_at,id",[ids.agency,ids.claim])).rows;
  async function relationships(){
    const query=async(sql)=>(await admin.query(sql,[ids.agency,ids.claim])).rows;
    return {claim:await query('SELECT id,client_id,property_id,policy_id,stage,status,workflow_id,workflow_version,assignee_membership_id FROM claims WHERE agency_id=$1 AND id=$2'),
      holders:await query('SELECT policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 ORDER BY policyholder_id'),
      tasks:await query('SELECT to_jsonb(t) AS row FROM tasks t WHERE agency_id=$1 AND claim_id=$2 ORDER BY id'),
      docs:await query('SELECT id,claim_id,policyholder_id,content_version,visibility_revision FROM documents WHERE agency_id=$1 AND claim_id=$2 ORDER BY id')};
  }
  const before=await readRecord(),links=await relationships(),previous=await audit();
  assert.ok(links.holders.length&&links.tasks.length&&links.docs.length);
  const concurrent=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});
  t.after(()=>concurrent.close());
  const outsider=(await admin.query('UPDATE claims SET assignee_membership_id=$3,created_by=$4 WHERE agency_id=$1 AND id=$2 RETURNING id',[ids.agency,'d2315000-0000-4000-8000-000000000004',concurrent.membershipId,concurrent.principalId])).rows[0].id;
  await admin.query("UPDATE agency_access_policies SET claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  const send=(actor,key,version,body,id=ids.claim)=>actor.request('/v1/claims/'+id,{method:'PATCH',
    headers:{'content-type':'application/json','if-match':'"'+version+'"','idempotency-key':key},body:JSON.stringify(body)});
  const press=async locator=>{await locator.focus();await locator.press('Enter');};
  const el=name=>page.locator('[data-staff-claim-edit-'+name+']');
  const field=name=>page.locator('[data-staff-claim-edit-field="'+name+'"]');
  const row=page.locator('[data-staff-claim-open="'+ids.claim+'"]'),summary=page.locator('[data-staff-claim-summary="'+ids.claim+'"]');
  const wire=(method,url)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===url);
  const scopedList=()=>page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/v1/claims'&&u.searchParams.get('q')===number&&u.searchParams.get('status')==='open';});
  async function navigate(){
    await press(page.locator('[data-staff-portfolio-open]'));
    const search=page.locator('input[type=search][name=q]');await search.fill(number);
    const listed=scopedList();await page.locator('[data-staff-portfolio-status]').selectOption('open');assert.equal((await listed).status(),200);
    await press(row);await summary.waitFor();
  }
  async function review(fields){
    if(await el('open').isVisible()&&!await field('region').isVisible())await press(el('open'));
    for(const [key,value] of Object.entries(fields)){
      const target=field(key);await target.waitFor();
      if(await target.evaluate(n=>n.tagName==='SELECT'))await target.selectOption(value);else await target.fill(value);
    }
    await press(el('review'));await el('confirm').waitFor();
  }
  const markerKey='ocs.claim-update.v2:'+ids.agency+':'+session.membershipId+':'+ ids.claim;
  const marker=()=>page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)),markerKey);
  const fields={lossType:'fire',lossDate:'2026-10-01',region:'AZ'};
  const completed={loss_type:fields.lossType,loss_date:fields.lossDate,region:fields.region,version:before.version+1};
  let intercepted=null,mode=null,firstKey=null,browserPatchAttempts=0;
  const interceptedSignals={before:Promise.withResolvers()};
  await page.route(origin+root,async route=>{
    const request=route.request();if(request.method()!=='PATCH')return route.continue();
    browserPatchAttempts++;
    intercepted={body:request.postDataJSON(),key:request.headers()['idempotency-key'],version:Number(request.headers()['if-match'].replaceAll('"',''))};
    if(mode==='before'){interceptedSignals.before.resolve(intercepted);return route.abort('failed');}
    if(mode==='race'){
      mode=null;const race=await send(concurrent,randomUUID(),intercepted.version,{lossType:'other'});assert.equal(race.status,200);
    }
    return route.continue();
  });
  await page.goto(origin);await navigate();await review(fields);
  assert.equal(events.filter(e=>e.method==='PATCH').length,0);
  const lostAck=holdWrite(root,'PATCH');await press(el('confirm'));assert.equal(await lostAck,200);
  assert.deepEqual(intercepted.body,fields);assert.equal(intercepted.version,before.version);firstKey=intercepted.key;
  assert.deepEqual(await readRecord(),completed);
  assert.ok((await marker()).key===firstKey);assert.ok(!JSON.stringify(await marker()).includes('lossType'));
  await page.reload();await navigate();await press(el('open'));
  const start=events.length,receipt=wire('GET',lookup);
  await press(el('recover'));assert.equal((await receipt).status(),200);
  await el('saved').waitFor();assert.equal(await marker(),null);
  assert.ok(events.slice(start).every(e=>e.method==='GET'));
  assert.ok(events.slice(start).some(e=>e.method==='GET'&&e.path===root+'/update-write-record'&&e.status===200));
  const visible=await summary.innerText();assert.ok(visible.includes('Incendio')&&visible.includes('AZ')&&visible.includes(fields.lossDate));
  const after=await audit();assert.equal(after.length,previous.length+1);assert.equal(after.at(-1).actor_id,session.principalId);
  assert.deepEqual([...after.at(-1).changes.changedFields].sort(),Object.keys(fields).sort());
  const activity=await session.request(root+'/activity?limit=100');assert.equal(activity.status,200);assert.ok((await activity.json()).items.some(r=>r.id===after.at(-1).id&&r.eventType==='claim.updated'));
  const returned=scopedList();await press(page.locator('[data-staff-claim-back-portfolio]'));assert.equal((await returned).status(),200);
  assert.equal(await page.locator('input[name=q]').inputValue(),number);assert.equal(await page.locator('[data-staff-portfolio-status]').inputValue(),'open');
  await press(row);await summary.waitFor();
  await review({region:'AK'});const conflict=wire('PATCH',root);await press(el('confirm'));const invalid=await conflict;
  assert.equal(invalid.status(),409);assert.equal(invalid.headers()['x-ocs-claim-region-conflict'],'CLAIM_REGION_ASSIGNEE_LICENSE_REQUIRED');
  assert.deepEqual(await readRecord(),completed);assert.deepEqual(await audit(),after);
  await press(el('refresh'));await field('region').waitFor();await review({lossType:'wind'});
  mode='race';const stale=wire('PATCH',root);await press(el('confirm'));assert.equal((await stale).status(),412);
  const current={...completed,loss_type:'other',version:completed.version+1};assert.deepEqual(await readRecord(),current);
  await press(el('refresh'));await field('lossType').waitFor();assert.equal(await field('lossType').inputValue(),'other');
  const secondAudit=await audit();assert.equal(secondAudit.length,after.length+1);assert.equal(secondAudit.at(-1).actor_id,concurrent.principalId);
  await reserveReadWindow(65);
  await review({lossType:'wind'});mode='before';await press(el('confirm'));
  const late=await interceptedSignals.before.promise;mode=null;assert.notEqual(late.key,firstKey);
  await page.reload();await navigate();await press(el('open'));const checking=wire('GET',lookup);await press(el('recover'));
  const unresolved=await checking;assert.equal(unresolved.status(),200);assert.equal((await unresolved.json()).state,'unknown');
  await press(el('prepare-fence'));const cancellation=wire('POST',lookup+'/cancel');await press(el('confirm-fence'));assert.equal((await cancellation).status(),200);
  assert.equal((await send(session,late.key,late.version,late.body)).status,409);assert.deepEqual(await readRecord(),current);
  assert.deepEqual(await audit(),secondAudit);assert.deepEqual(await relationships(),links);
  const foreign=(await admin.query('SELECT id FROM claims WHERE agency_id<>$1 LIMIT 1',[ids.agency])).rows[0].id;
  for(const inaccessible of [outsider,foreign]){
    assert.equal((await session.request('/v1/claims/'+inaccessible+'/summary')).status,404);
    assert.equal((await send(session,randomUUID(),1,{lossType:'other'},inaccessible)).status,404);
  }
  await reserveReadWindow(60);
  await page.reload();await navigate();await review({lossType:'mold'});
  const inFlight=holdResponse(root,'PATCH');
  await press(el('confirm'));assert.equal(await inFlight.received,200);
  const lateAckMarker=await marker();assert.ok(lateAckMarker);assert.equal(lateAckMarker.version,current.version);
  try{await access(['claims.read']);}finally{inFlight.release();}
  await page.waitForFunction(()=>!document.querySelector('[data-staff-claim-edit-open]')&&!document.querySelector('[data-staff-claim-edit-field]'));
  const last={...current,loss_type:'mold',version:current.version+1};
  assert.deepEqual(await readRecord(),last);assert.ok(JSON.stringify(await marker())===JSON.stringify(lateAckMarker),'The original opaque marker must survive write revocation');
  assert.equal((await session.request(lookup+'?'+new URLSearchParams({clientId:links.claim[0].client_id,version:String(lateAckMarker.version)}),{headers:{'idempotency-key':lateAckMarker.key}})).status,403);
  await page.reload();await navigate();assert.equal(await el('open').count(),0);await summary.waitFor();
  assert.ok((await summary.innerText()).includes('Moho'));assert.ok(JSON.stringify(await marker())===JSON.stringify(lateAckMarker),'The original opaque marker must survive write revocation');
  assert.equal((await send(session,randomUUID(),last.version,{lossType:'wind'})).status,403);
  await access(caps);await page.reload();await navigate();await press(el('open'));
  const finalStart=events.length,lastReceipt=wire('GET',lookup);await press(el('recover'));assert.equal((await lastReceipt).status(),200);
  await el('saved').waitFor();assert.equal(await marker(),null);
  assert.ok(events.slice(finalStart).every(e=>e.method==='GET'));
  const finalAudit=await audit();assert.equal(finalAudit.length,secondAudit.length+1);assert.equal(finalAudit.at(-1).actor_id,session.principalId);
  assert.deepEqual(await relationships(),links);assert.deepEqual(await readRecord(),last);
  assert.equal((await admin.query("SELECT count(*)::int n FROM claim_update_write_intents WHERE agency_id=$1 AND claim_id=$2 AND state='cancelled'",[ids.agency,ids.claim])).rows[0].n,1);
  const patches=events.filter(e=>e.path===root&&e.method==='PATCH');
  assert.equal(browserPatchAttempts,5);assert.deepEqual(patches.map(e=>e.status),[200,409,412,200]);
  const writes=events.filter(e=>e.method!=='GET');
  assert.deepEqual(writes.filter(e=>e.method!=='PATCH').map(e=>[e.method,e.path,e.status]),[['POST',lookup+'/cancel',200]]);
  assert.equal(new Set(patches.map(e=>e.keyHash)).size,4);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'claim-correction-verified.json'),JSON.stringify({bundle,hashes,viewport:320,committedLostAckAudits:1,browserPatchAttempts,
    browserGatewayPatchStatuses:patches.map(e=>e.status),browserGatewayWrites:writes.length,preDispatchLostPatches:1,
    successfulStaffCorrections:2,concurrentCorrections:1,claimUpdateAudits:finalAudit.length-previous.length,
    relationships:{holders:links.holders.length,tasks:links.tasks.length,documents:links.docs.length},initialVersion:before.version,finalVersion:last.version,
    portfolioQueryAndStatusRetained:true,committedAckRecoveredByGet:true,licenseConflict:409,versionConflict:412,
    concurrentUpdatePreserved:true,fencedOriginal:409,lostWriteAccessPreservedSummary:true,lateSuccessRetainedOriginalMarkerUntilAuthorizedLookup:true,foreignClaimDenied:true,
    stageAndRelationshipsAndTasksUnchanged:true,providerCalls:0},null,2));
});
