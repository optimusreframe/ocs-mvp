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

import {seedCarrierPages} from './staff-client-policy-carrier-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const query=async(sql,args)=>(await admin.query(sql,args)).rows;
const rights=['clients.read','clients.write'];

test('Cliente360 reviews canonical Carrier identity and recovers a Policy receipt under current client authority',{timeout:240000},async t=>{
  const {page,session,origin,fixture,holdRead,holdWrite,reserveReadWindow,events,hashes,bundle,errors,external}=await createStaffBrowserFixture(t,evidence);
  const manager=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});
  t.after(()=>manager.close());
  const customer=randomUUID(),other=randomUUID(),property=randomUUID(),otherProperty=randomUUID();
  const policy=randomUUID(),archived=randomUUID(),control=randomUUID(),near=randomUUID(),far=randomUUID();
  const term='Synthetic carrier directory',legacy='Synthetic legacy label',name='Synthetic same-name insurer',privateNumber='SYNTHETIC-CLASSIFIED-'+randomUUID();
  const endpoint='/v1/policies/'+policy,ref=endpoint+'/carrier-link',intent='/v1/clients/'+customer+'/asset-write-intent';
  const access=allowed=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[allowed,ids.agency]);
  await access(rights);
  await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  for(const [cid,pid,suffix] of [[customer,property,'A'],[other,otherProperty,'B']]){
    await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,$3,'active',$4)",[cid,ids.agency,term+' '+suffix,session.principalId]);
    await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,$4,'Orlando','FL','32801','active')",[pid,ids.agency,cid,'Synthetic site '+suffix]);
  }
  for(const [id,cid,pid,status] of [[policy,customer,property,'active'],[archived,customer,property,'archived'],[control,other,otherProperty,'active']]){
    await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,status,effective_date,expiration_date) VALUES($1,$2,$3,$4,$5,$6,$7,'2026-03-01','2027-02-28')",[id,ids.agency,cid,pid,legacy,id===policy?privateNumber:id,status]);
  }
  await admin.query(`INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,status,updated_at)
    SELECT gen_random_uuid(),$1,$2,$3,'Synthetic filler',gen_random_uuid()::text,'2026-03-01','active','2090-01-01'::timestamptz+i*interval '1 day' FROM generate_series(1,25)i`,[ids.agency,customer,property]);
  await seedCarrierPages({agencyId:ids.agency,principalId:session.principalId,near,far,name});
  const linkedClaim=randomUUID();
  await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by,claim_number)
    SELECT $1,agency_id,$2,$3,$4,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,$5,'SYNTHETIC-CARRIER'
    FROM claims WHERE agency_id=$6 AND id=$7`,[linkedClaim,customer,property,policy,manager.principalId,ids.agency,ids.claim]);
  const fact=async()=>(await query('SELECT id,client_id,property_id,carrier_name,carrier_version,carrier_id,policy_number,effective_date::text,expiration_date::text,status,version FROM policies WHERE agency_id=$1 AND id=$2',[ids.agency,policy]))[0];
  const audits=()=>query("SELECT actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='policy.updated' ORDER BY occurred_at,id",[ids.agency,policy]);
  const relations=async()=>{
    const values={};for(const table of ['claims','claim_policyholders','documents','properties','policyholders']){
      values[table]=(await query("SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text)::text,'[]')) digest FROM "+table+' r WHERE agency_id=$1',[ids.agency]))[0].digest;
    }return values;
  };
  const before=await fact(),stable=await relations();
  const foreign=(await query('SELECT id FROM policies WHERE agency_id<>$1 LIMIT 1',[ids.agency]))[0];assert.ok(foreign);
  const denied=async id=>{for(const suffix of ['','/carrier-link'])assert.equal((await session.request('/v1/policies/'+id+suffix)).status,404);};
  await denied(foreign.id);await denied(randomUUID());
  const ctl=(s,id)=>page.locator('[data-staff-policy-carrier-'+s+(id?'="'+id+'"':'')+']');
  const dir=(s,id)=>page.locator('[data-staff-directory-'+s+(id?'="'+id+'"':'')+']');
  const enter=async target=>{await target.focus();await target.press('Enter');};
  async function profile(cid=customer){
    await page.goto(origin);await enter(dir('open'));await dir('search').fill(term);await dir('search').press('Enter');await enter(dir('client',cid));await dir('profile',cid).waitFor();
  }
  async function list(cid=customer){
    await profile(cid);await enter(dir('tab','policies'));
    if(cid===customer)await enter(dir('related-next'));
    await dir('policy',cid===customer?policy:control).waitFor();
  }
  async function open(id){await enter(dir('policy',id));await ctl('detail',id).waitFor();}
  async function reviewChoice(id){
    await enter(ctl('edit'));if(!await ctl('option',id).count()&&id===far)await enter(ctl('next'));
    await enter(ctl('option',id));await enter(ctl('review'));await ctl('confirm').waitFor();
    const view=await ctl('detail',policy).innerText();assert.ok(view.includes(name)&&view.includes(id));assert.ok(!view.includes(privateNumber));
  }
  async function returned(){
    await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryPolicy===id,policy);
    assert.equal(await dir('relation-status').inputValue(),'active');assert.ok(await dir('related-previous').isVisible());
  }
  const write=async(url,body,version)=>manager.request(url,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+version+'"','idempotency-key':randomUUID()},body:JSON.stringify(body)});
  const patchBodies=[];let race,originalKey;
  await page.route(origin+endpoint,async route=>{
    const request=route.request();
    if(request.method()==='PATCH'){
      originalKey=request.headers()['idempotency-key'];
      patchBodies.push({body:request.postDataJSON(),version:request.headers()['if-match']});
      if(race){const action=race;race=null;assert.equal((await action()).status,200);}
    }return route.continue();
  });
  const patchStatus=()=>page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===endpoint);
  await list();await open(policy);assert.ok((await ctl('detail',policy).innerText()).includes(legacy));
  await enter(ctl('edit'));const first=ctl('option',near);
  assert.ok((await first.textContent()).includes(name));assert.ok((await first.textContent()).includes(near));assert.equal(await ctl('option',far).count(),0);
  await enter(ctl('next'));const last=ctl('option',far);assert.ok((await last.textContent()).includes(name));assert.ok((await last.textContent()).includes(far));
  await enter(last);await enter(ctl('previous'));await ctl('option',near).waitFor();assert.ok((await ctl('detail',policy).getByRole('status').innerText()).includes(far));
  await enter(ctl('review'));await enter(ctl('back'));await returned();
  assert.deepEqual(await fact(),before);assert.deepEqual(await audits(),[]);assert.equal(patchBodies.length,0);
  await open(policy);await reviewChoice(far);const linked=patchStatus();await enter(ctl('confirm'));assert.equal((await linked).status(),200);await returned();
  const bound={...before,carrier_id:far,carrier_name:name,carrier_version:1,version:2};
  assert.deepEqual(await fact(),bound);assert.equal((await audits()).length,1);
  await open(policy);await reviewChoice(near);const lost=holdWrite(endpoint,'PATCH');await enter(ctl('confirm'));assert.equal(await lost,200);
  const replaced={...bound,carrier_id:near,version:3};assert.deepEqual(await fact(),replaced);assert.equal((await audits()).length,2);
  assert.deepEqual(patchBodies,[{version:'"1"',body:{carrierId:far,carrierName:name,carrierVersion:1}},{version:'"2"',body:{carrierId:near,carrierName:name,carrierVersion:1}}]);
  const conflictingReplay=await session.request(endpoint,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"2"','idempotency-key':originalKey},
    body:JSON.stringify({carrierId:far,carrierVersion:1,carrierName:name})});
  assert.equal(conflictingReplay.status,409);assert.deepEqual(await fact(),replaced);assert.equal((await audits()).length,2);
  await access(['clients.read']);let offset=events.length;await list();await open(policy);
  assert.equal(await ctl('recover').count(),0);assert.equal(await ctl('edit').count(),0);assert.ok((await ctl('detail',policy).innerText()).includes(near));
  assert.ok(!events.slice(offset).some(e=>e.path===intent||e.path.startsWith('/v1/carriers')));
  assert.equal((await write(endpoint,{effectiveDate:before.effective_date},3)).status,200);
  const current={...replaced,version:4};assert.deepEqual(await fact(),current);
  await access(rights);await profile();
  offset=events.length;await enter(ctl('recover'));await ctl('detail',policy).waitFor();
  assert.ok((await ctl('detail',policy).innerText()).includes(near));assert.equal(await ctl('recover').count(),0);
  const restored=ctl('detail',policy);
  assert.match(await restored.getByRole('status').innerText(),/confirmada.*Versión 3/);
  assert.ok((await restored.innerText()).includes(policy+' · Versión 4'));
  const recovered=events.slice(offset).filter(e=>e.path===intent);assert.equal(recovered.length,1);assert.equal(recovered[0].method,'GET');
  assert.equal(recovered[0].keyHash,events.filter(e=>e.method==='PATCH').at(-1).keyHash);
  assert.ok(events.slice(offset).every(e=>e.method==='GET'));
  await reserveReadWindow(210);
  await list();await open(policy);await reviewChoice(far);
  race=()=>write('/v1/carriers/'+far,{referenceCode:'SYNTHETIC-REVISION'},1);
  let failed=patchStatus();await enter(ctl('confirm'));assert.equal((await failed).status(),412);await returned();
  assert.deepEqual(await fact(),current);assert.equal((await audits()).length,3);
  await reserveReadWindow(160);await open(policy);await reviewChoice(far);race=()=>write(endpoint,{effectiveDate:before.effective_date},4);
  failed=patchStatus();await enter(ctl('confirm'));assert.equal((await failed).status(),412);await returned();
  assert.deepEqual(await fact(),{...replaced,version:5});const ledger=await audits();
  assert.deepEqual(ledger.map(e=>e.actor_id),[session.principalId,session.principalId,manager.principalId,manager.principalId]);
  assert.equal((await write('/v1/carriers/'+near,{status:'archived'},1)).status,200);
  await open(policy);assert.match(await ctl('detail',policy).innerText(),/Catálogo actual.*Archivada.*Versión 2/);await enter(ctl('back'));await returned();
  await dir('relation-status').selectOption('archived');await open(archived);
  assert.equal(await ctl('edit').count(),0);await enter(ctl('back'));
  await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryPolicy===id,archived);
  assert.equal(await dir('relation-status').inputValue(),'archived');
  await reserveReadWindow(140);await list();const departed=holdRead(ref);await enter(dir('policy',policy));assert.equal(await departed.received,200);
  try{
    await enter(dir('back-list'));await enter(dir('client',other));await enter(dir('tab','policies'));await open(control);
  }finally{departed.release();}
  assert.equal(await ctl('detail',policy).count(),0);assert.ok(!(await ctl('detail',control).innerText()).includes(near));
  await list();const scopeLost=holdRead(ref);
  await enter(dir('policy',policy));assert.equal(await scopeLost.received,200);
  const hiddenAt=events.length;
  try{
    await admin.query('UPDATE clients SET created_by=$2 WHERE id=$1',[customer,manager.principalId]);
    await denied(policy);
  }finally{scopeLost.release();}
  await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
  assert.equal(await ctl('detail',policy).count(),0);assert.equal(await ctl('edit').count(),0);
  assert.ok(!(await page.locator('body').innerText()).includes(near));
  assert.ok(events.slice(hiddenAt).every(e=>e.method==='GET'));
  await list(other);await open(control);assert.ok((await ctl('detail',control).innerText()).includes('Synthetic site B'));
  assert.ok(!events.some(e=>/extract|portal|\/content$/.test(e.path)));
  assert.equal(fixture.providerCalls,0);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  assert.equal((await query('SELECT policy_id FROM claims WHERE id=$1',[linkedClaim]))[0].policy_id,policy);
  const durable=await query("SELECT client_id,property_id,record_id,expected_version,state FROM policy_write_intents WHERE actor_id=$1 AND target_id=$2 ORDER BY expected_version",[session.principalId,policy]);
  assert.deepEqual(durable,[1,2].map(v=>({client_id:customer,property_id:property,record_id:policy,expected_version:v,state:'committed'})));
  assert.deepEqual(await relations(),stable);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const writes=events.filter(e=>e.method!=='GET');assert.deepEqual(writes.map(e=>[e.method,e.path,e.status]),[200,200,412,412].map(status=>['PATCH',endpoint,status]));
  assert.ok(!(await page.locator('body').innerText()).includes(privateNumber));
  await writeFile(path.join(evidence,'client-policy-carrier-verified.json'),JSON.stringify({bundle,hashes,viewport:320,reads:events.length-writes.length,
    patchStatuses:writes.map(e=>e.status),firstLinkAndReplacement:true,homonymsOnDistinctPages:true,originalReceiptGetCount:recovered.length,originalReceiptVersion:3,currentVersionAtRecovery:4,
    selectedPolicyAudits:ledger.filter(e=>e.actor_id===session.principalId).length,unchangedPolicyDatesNumberStatusParent:true,relatedTablesUnchanged:true,
    stalePolicyAndCarrier:412,archivedReadOnly:true,preservedPageFocus:true,changedSelectionWithOriginalNonce:409,twoDurableReceipts:true,linkedClaimPreserved:true,readOnlyRetainsBinding:true,deniedForeignAndOutOfScope:404,
    clientAResponseDiscardedOnNavigation:true,clientBRemainedAvailable:true,scopeLostAfterAuthorized200:true,externalCalls:0},null,2));
});
