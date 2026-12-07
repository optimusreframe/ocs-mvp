import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {portalSessionForHolder} from './staff-holder-removal-portal-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const claims=[ids.claim,'d2315000-0000-4000-8000-000000000004'];
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;

test('Cliente360 archives and reactivates an exact homonymous holder while Portal rechecks all linked claims',{timeout:210000},async t=>{
  const {page,origin,bundle,hashes,events,errors,external,fixture,session,holdResponse,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const [twin,target]=[randomUUID(),randomUUID()].sort(),name='000 B Synthetic Holder',renamed='000 B Synthetic Reviewed';
  const customer='Synthetic Holder Lifecycle Client',base='/v1/clients/'+ids.client,endpoint=base+'/policyholders/'+target;
  const rights=['clients.read','clients.write','claims.write'];
  const access=caps=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,ids.agency]);
  await access(rights);
  await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query('UPDATE clients SET display_name=$2,created_by=$3 WHERE id=$1',[ids.client,customer,session.principalId]);
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) SELECT gen_random_uuid(),$1,$2,'000 A Synthetic filler '||n,'active' FROM generate_series(1,24)n",[ids.agency,ids.client]);
  for(const id of [twin,target]){
    await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES ($1,$2,$3,$4,'active')",[id,ids.agency,ids.client,name]);
    for(const claim of claims)await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,claim,id]);
  }
  const cookie=id=>portalSessionForHolder({admin,agencyId:ids.agency,holderId:id,app:fixture.app,origin});
  const original=await cookie(target),other=await cookie(twin);
  async function scopes(cookie,expected){
    for(const id of claims){const response=await cookie.read('/v1/portal/claims/'+id+'/scope');
      assert.equal(response.statusCode,expected);assert.equal(response.headers['cache-control'],'private, no-store');
      if(expected===200)assert.equal(response.json().claimId,id);
    }
  }
  async function fixed(){
    return {links:await rows('SELECT claim_id,policyholder_id FROM claim_policyholders WHERE agency_id=$1 ORDER BY claim_id,policyholder_id',[ids.agency]),
      identities:await rows('SELECT policyholder_id,identity_id,status FROM policyholder_portal_identities WHERE agency_id=$1 ORDER BY policyholder_id,identity_id',[ids.agency]),
      deliveries:await rows('SELECT id,status FROM portal_delivery_outbox WHERE agency_id=$1 ORDER BY id',[ids.agency]),
      control:await rows('SELECT display_name,status,version FROM policyholders WHERE id=$1',[twin])};
  }
  async function sessions(){return rows('SELECT policyholder_id,revoked_at IS NOT NULL AS revoked FROM policyholder_portal_sessions WHERE agency_id=$1 AND policyholder_id=ANY($2::uuid[]) ORDER BY policyholder_id,revoked',[ids.agency,[twin,target]]);}
  const stable=await fixed(),initialSessions=await sessions();await scopes(original,200);await scopes(other,200);
  const dir=(key,id)=>page.locator('[data-staff-directory-'+key+(id?'="'+id+'"':'')+']');
  const h=(key,id)=>page.locator('[data-staff-holder-'+key+(id?'="'+id+'"':'')+']');
  async function enter(control){
    await control.waitFor();
    for(let i=0;i<100;i++){
      if(await control.evaluate(n=>n===document.activeElement)){
        assert.ok(await control.evaluate(n=>{const r=n.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom>0&&r.top<innerHeight;}));
        await page.keyboard.press('Enter');return;
      }
      await page.keyboard.press('Tab');
    }
    assert.fail('Unreachable control '+control);
  }
  async function profile(){
    await page.goto(origin);await enter(dir('open'));await dir('search').fill(customer);await dir('search').press('Enter');await enter(dir('client',ids.client));await dir('profile',ids.client).waitFor();
  }
  async function open(status){
    await profile();await enter(dir('tab','policyholders'));
    if(status==='active'){await dir('holder',twin).waitFor();assert.equal(await dir('holder',target).count(),0);await enter(dir('related-next'));}
    else await dir('relation-status').selectOption('archived');
    await enter(dir('holder',target));await h('detail',target).waitFor();
  }
  async function reviewed(version,change){
    const description=await h('confirm').evaluate(n=>n.getAttribute('aria-describedby').split(' ').map(id=>document.getElementById(id)?.textContent).join(' '));
    for(const text of [target,'Versión '+version,change,'Portal'])assert.ok(description.includes(text),text);
  }
  async function submitted(version){
    const response=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===endpoint);
    await enter(h('confirm'));assert.equal((await response).status(),200);
    await h('detail',target).getByRole('status').waitFor();assert.match(await h('detail',target).innerText(),new RegExp('Versión '+version));
  }
  await open('active');await enter(h('edit'));await h('name').fill(renamed);await enter(h('review'));
  await reviewed(1,name+' → '+renamed);await submitted(2);
  await enter(h('back'));await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryHolder===id,target);
  assert.ok(await dir('related-previous').isVisible());assert.deepEqual(await fixed(),stable);await scopes(original,200);
  await enter(dir('holder',target));await enter(h('archive'));
  await reviewed(2,'Activo → Archivado');assert.match(await h('detail',target).innerText(),/todos sus expedientes/);
  const outstanding=holdResponse(endpoint,'PATCH');await enter(h('confirm'));assert.equal(await outstanding.received,200);
  let marker,archivedSessions;
  try{
    await scopes(original,401);await scopes(other,200);assert.deepEqual(await fixed(),stable);
    archivedSessions=await sessions();assert.deepEqual(archivedSessions,initialSessions.map(r=>({...r,revoked:r.policyholder_id===target})));
    marker=await page.evaluate(()=>Object.entries(sessionStorage).find(([k])=>k.startsWith('ocs.staff-client-asset.v1:'))?.[1]);
    assert.ok(marker);assert.equal(JSON.parse(marker).targetId,target);assert.equal(JSON.parse(marker).expectedVersion,2);assert.ok(!marker.includes(renamed));
    await access(rights.filter(c=>c!=='clients.write'));
  }finally{outstanding.release();}
  await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
  assert.equal(await page.evaluate(()=>Object.entries(sessionStorage).find(([k])=>k.startsWith('ocs.staff-client-asset.v1:'))?.[1]),marker);
  const readStart=events.length;await open('archived');
  assert.ok((await h('detail',target).innerText()).includes(renamed));assert.equal(await h('reactivate').count(),0);assert.equal(await h('recover').count(),0);
  assert.ok(!events.slice(readStart).some(e=>e.path===endpoint||e.path===base+'/policyholder-write-intent'));
  assert.equal(await page.evaluate(()=>Object.entries(sessionStorage).find(([k])=>k.startsWith('ocs.staff-client-asset.v1:'))?.[1]),marker);
  await access(rights);await open('archived');const start=events.length;await enter(h('recover'));await h('reactivate').waitFor();
  assert.ok(events.slice(start).every(e=>e.method==='GET'));assert.equal(events.slice(start).filter(e=>e.path===base+'/policyholder-write-intent').length,1);
  await reserveReadWindow(60);await enter(h('reactivate'));await reviewed(3,'Archivado → Activo');assert.match(await h('detail',target).innerText(),/sesión nueva/);await submitted(4);
  await scopes(original,401);await scopes(other,200);assert.deepEqual(await sessions(),archivedSessions);assert.deepEqual(await fixed(),stable);
  const fresh=await cookie(target);await scopes(fresh,200);assert.deepEqual(await fixed(),stable);
  const audit=await rows('SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 ORDER BY occurred_at,id',[ids.agency,target]);
  assert.deepEqual(audit.map(e=>e.event_type),['policyholder.updated','policyholder.archived','policyholder.restored']);
  assert.deepEqual(audit.map(e=>e.changes.changedFields),[['displayName'],['status'],['status']]);
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.method,e.path,e.status]),[1,2,3].map(()=>['PATCH',endpoint,200]));
  assert.equal(fixture.providerCalls,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await writeFile(path.join(evidence,'holder-lifecycle-verified.json'),JSON.stringify({bundle,hashes,target,twin,claims,viewport:320,reads:events.filter(e=>e.method==='GET').length,
    auditedChanges:audit.map(e=>e.event_type),archiveRevokedBothClaims:401,otherHolderBothClaims:200,oldCookieAfterReactivation:401,
    newSessionSameIdentityBothClaims:200,unchangedRelationshipsIdentitiesAndDeliveries:true,writeRevokedDuringCommitted200:true,receiptReads:1,successfulWrites:3,providerCalls:0},null,2));
});
