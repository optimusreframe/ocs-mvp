import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {seedCarrierPages} from './staff-client-policy-carrier-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
test('An uninterrupted first page-two Carrier link completes within the default production rate limit',{timeout:45000},async t=>{
  const {page,session,origin,events,bundle,hashes}=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true});
  const policy=randomUUID(),property=randomUUID(),customer=randomUUID(),near=randomUUID(),far=randomUUID(),name='Synthetic matching insurer';
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read','clients.write'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'AA Synthetic budget','active',$3)",[customer,ids.agency,session.principalId]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Synthetic Budget Lane','Orlando','FL','32801','active')",[property,ids.agency,customer]);
  await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,status) VALUES($1,$2,$3,$4,'Synthetic legacy','SYNTHETIC','2026-01-01','active')",[policy,ids.agency,customer,property]);
  await seedCarrierPages({agencyId:ids.agency,principalId:session.principalId,near,far,name});
  const samples=[],stages=[];
  page.on('response',response=>{
    if(!new URL(response.url()).pathname.startsWith('/v1/'))return;
    const headers=response.headers();samples.push({method:response.request().method(),path:new URL(response.url()).pathname,status:response.status(),
      limit:Number(headers['x-ratelimit-limit']),remaining:Number(headers['x-ratelimit-remaining'])});
  });
  const start=Date.now();
  t.after(async()=>{
    const byRoute={};for(const s of samples)byRoute[s.method+' '+s.path]=(byRoute[s.method+' '+s.path]??0)+1;
    await writeFile(path.join(evidence,'first-link-rate-window.json'),JSON.stringify({bundle,hashes,elapsedMs:Date.now()-start,
      stages,globalKey:'request.ip (single loopback address)',configuredOverride:false,reads:samples.filter(s=>s.method==='GET').length,byRoute,
      patchStatuses:samples.filter(s=>s.method==='PATCH').map(s=>s.status),throttled:samples.filter(s=>s.status===429).length,limits:[...new Set(samples.map(s=>s.limit))],
      lastGlobalRemaining:samples.filter(s=>s.limit===120).at(-1)?.remaining},null,2));
  });
  function record(stage,offset){
    const step=samples.slice(offset),byRoute={};for(const e of step)byRoute[e.method+' '+e.path]=(byRoute[e.method+' '+e.path]??0)+1;
    stages.push({stage,reads:step.filter(e=>e.method==='GET').length,patch:step.filter(e=>e.method==='PATCH').map(e=>e.status),remaining:step.at(-1)?.remaining,byRoute});
  }
  async function enter(selector){const item=page.locator('['+selector+']');await item.focus();await item.press('Enter');}
  await page.goto(origin);await enter('data-staff-directory-open');await enter('data-staff-directory-client="'+customer+'"');
  await enter('data-staff-directory-tab="policies"');await enter('data-staff-directory-policy="'+policy+'"');
  await enter('data-staff-policy-carrier-edit');await page.locator('[data-staff-policy-carrier-option="'+near+'"]').waitFor();
  await enter('data-staff-policy-carrier-next');await enter('data-staff-policy-carrier-option="'+far+'"');await enter('data-staff-policy-carrier-review');
  await enter('data-staff-policy-carrier-confirm');await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryPolicy===id,policy);
  assert.ok(Date.now()-start<60000);assert.ok(samples.some(s=>s.limit===120));assert.equal(samples.filter(s=>s.status===429).length,0);
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.method,e.status]),[['PATCH',200]]);
  assert.deepEqual((await admin.query('SELECT carrier_id,version FROM policies WHERE id=$1',[policy])).rows,[{carrier_id:far,version:2}]);
  record('first link, second catalog page',0);const offset=samples.length;
  await enter('data-staff-directory-policy="'+policy+'"');await enter('data-staff-policy-carrier-edit');
  await enter('data-staff-policy-carrier-option="'+near+'"');await enter('data-staff-policy-carrier-review');await enter('data-staff-policy-carrier-confirm');
  await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryPolicy===id,policy);
  record('replacement, same session and rate window',offset);
  assert.ok(Date.now()-start<60000);assert.equal(samples.filter(s=>s.status===429).length,0);
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.method,e.status]),[['PATCH',200],['PATCH',200]]);
  assert.deepEqual((await admin.query('SELECT carrier_id,version FROM policies WHERE id=$1',[policy])).rows,[{carrier_id:near,version:3}]);
  assert.ok(stages[1].remaining<stages[0].remaining);

});
