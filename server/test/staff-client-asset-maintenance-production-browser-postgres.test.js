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
import {seedMaintenanceAssets} from './staff-client-asset-maintenance-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
test('Cliente360 maintains exact property and policy, preserving history, classification, carrier snapshot and related holder',{timeout:240000},async t=>{
  const budget=process.env.OCS_TEST_MAINTENANCE_BUDGET;
  if(budget)assert.ok(['property','policy','holder'].includes(budget));
  const {page,session,origin,fixture,events,holdWrite,holdRead,hashes,bundle,external,errors,reserveReadWindow}=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:Boolean(budget)});
  const manager=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});
  t.after(()=>manager.close());
  const a=await seedMaintenanceAssets(session.principalId),rights=['clients.read','clients.write','claims.write','activity.read'];
  const access=caps=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,ids.agency]);
  await access(rights);
  await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  const other=randomUUID(),documentId=randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'AA Synthetic asset maintenance B','active',$3)",[other,ids.agency,session.principalId]);
  await admin.query("INSERT INTO documents(id,agency_id,client_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,$4,'other','Synthetic private asset.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$5)",[documentId,ids.agency,a.customer,a.claim,session.principalId]);
  await admin.query(`INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status,updated_at)
    SELECT gen_random_uuid(),$1,$2,'Synthetic Oak Lane','Orlando','FL','32802','active','2090-01-01'::timestamptz+i*interval '1 day' FROM generate_series(1,25)i`,[ids.agency,a.customer]);
  const get=(sql,args)=>admin.query(sql,args).then(r=>r.rows);
  const property='/v1/properties/'+a.property,policy='/v1/policies/'+a.policy,intent='/v1/clients/'+a.customer+'/asset-write-intent';
  const sel=(key,id)=>page.locator('[data-staff-'+key+(id?'="'+id+'"':'')+']');
  const enter=async target=>{await target.focus();await target.press('Enter');};
  async function profile(){
    await page.goto(origin);await enter(sel('directory-open'));await sel('directory-search').fill('AA Synthetic asset maintenance');await sel('directory-search').press('Enter');
    await enter(sel('directory-client',a.customer));await sel('directory-profile',a.customer).waitFor();
  }
  async function asset(kind,status='active'){
    const tab=kind==='policy'?'policies':'properties';
    await enter(sel('directory-tab',tab));
    await sel('directory-relation-status').selectOption(status);
    if(kind==='property'&&status==='active')await enter(sel('directory-related-next'));
    await enter(sel('directory-'+kind,a[kind]));
    if(kind==='policy')await enter(sel('policy-maintenance'));
    await sel('asset-detail',a[kind]).waitFor();
  }
  const bodies=[];
  page.on('request',req=>{if(req.method()==='PATCH')bodies.push({path:new URL(req.url()).pathname,version:req.headers()['if-match'],body:req.postDataJSON()});});
  async function confirm(endpoint,status){
    const received=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='PATCH');
    await enter(sel('asset-confirm'));assert.equal((await received).status(),status);
  }
  async function edit(field,value){
    await enter(sel('asset-edit'));await page.locator('[name='+field+']').fill(value);await enter(sel('asset-review'));await sel('asset-confirm').waitFor();
  }
  async function returned(kind){
    await page.waitForFunction(({kind,id})=>document.activeElement?.getAttribute('data-staff-directory-'+kind)===id,{kind,id:a[kind]});
  }
  if(budget){
    const start=Date.now(),samples=[];
    page.on('response',r=>{if(new URL(r.url()).pathname.startsWith('/v1/'))samples.push({limit:Number(r.headers()['x-ratelimit-limit']),remaining:Number(r.headers()['x-ratelimit-remaining'])});});
    await profile();
    if(budget==='holder'){
      await enter(sel('directory-tab','policyholders'));await enter(sel('directory-holder',a.holder));
      await enter(sel('holder-edit'));await sel('holder-name').fill('Synthetic · Later');await enter(sel('holder-review'));await enter(sel('holder-confirm'));
      await sel('holder-detail',a.holder).getByRole('status').waitFor();await enter(sel('holder-back'));await returned('holder');
    }else{
      await asset(budget);await edit(budget==='property'?'postalCode':'expirationDate',budget==='property'?'33101':'2028-01-01');
      await confirm(budget==='property'?property:policy,200);await sel('asset-detail',a[budget]).getByRole('status').waitFor();
      await enter(sel('asset-back'));await returned(budget);
    }
    const elapsed=Date.now()-start,patches=events.filter(e=>e.method!=='GET'),global=samples.filter(r=>r.limit===120);
    assert.ok(elapsed<60000&&global.length>0);assert.equal(events.some(e=>e.status===429),false);
    assert.deepEqual(patches.map(e=>[e.method,e.status]),[['PATCH',200]]);
    const byRoute={};for(const e of events){const route=e.method+' '+e.path;byRoute[route]=(byRoute[route]??0)+1;}
    await writeFile(path.join(evidence,'production-window-'+budget+'.json'),JSON.stringify({bundle,hashes,entity:budget,reads:events.length-1,patches:1,limit:120,remaining:global.at(-1).remaining,elapsedMs:elapsed,key:'request.ip',noPauses:true,throttles:0,byRoute},null,2));return;
  }
  const claimLinks=()=>get('SELECT c.id,c.client_id,c.property_id,c.policy_id,c.stage,c.status,h.policyholder_id FROM claims c JOIN claim_policyholders h ON h.claim_id=c.id WHERE c.id=$1',[a.claim]);
  const before=await claimLinks();
  const documentState=()=>get('SELECT to_jsonb(d) AS metadata FROM documents d WHERE id=$1',[documentId]);
  const originalDocument=await documentState();
  for(const [table,route] of [['properties','properties'],['policies','policies']]){
    const [foreign]=await get('SELECT id FROM '+table+' WHERE agency_id<>$1 LIMIT 1',[ids.agency]);assert.ok(foreign);
    assert.equal((await session.request('/v1/'+route+'/'+foreign.id)).status,404);
  }
  await profile();await asset('property');await edit('postalCode','33101');
  assert.match(await sel('asset-detail',a.property).innerText(),/32801 → 33101/);
  const described=await sel('asset-confirm').evaluate(n=>n.getAttribute('aria-describedby').split(' ').map(id=>document.getElementById(id)?.textContent).join(' '));
  assert.match(described,/Portal/);assert.ok(described.includes(a.property));
  await confirm(property,200);await sel('asset-detail',a.property).getByRole('status').filter({hasText:'Versión 2'}).waitFor();
  await enter(sel('asset-history'));
  const history=sel('asset-detail',a.property).locator('li').filter({hasText:'property.updated'});
  await history.waitFor();const stamp=await history.locator('time').innerText();assert.ok(Number.isFinite(Date.parse(stamp)));
  const [originalAudit]=await get("SELECT to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS literal FROM audit_events WHERE object_id=$1 AND event_type='property.updated'",[a.property]);
  assert.equal(stamp,originalAudit.literal);
  const text=await history.innerText();assert.match(text,/Código postal/);assert.doesNotMatch(text,/32801|33101|Synthetic Oak Lane/);
  await enter(sel('asset-record'));await enter(sel('asset-status'));await confirm(property,409);await returned('property');
  assert.equal(await sel('directory-relation-status').inputValue(),'active');assert.ok(await sel('directory-related-previous').isVisible());
  await enter(sel('directory-property',a.property));await enter(sel('asset-policies'));await enter(sel('asset-policy',a.policy));await enter(sel('policy-maintenance'));
  assert.ok((await sel('asset-detail',a.policy).innerText()).includes(a.carrier+' · Versión 1'));
  assert.ok(!(await sel('asset-detail',a.policy).innerText()).includes(a.policyNumber));
  await edit('expirationDate','2028-01-01');const lost=holdWrite(policy,'PATCH');await enter(sel('asset-confirm'));assert.equal(await lost,200);
  const updated=await manager.request(policy,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"2"','idempotency-key':randomUUID()},body:JSON.stringify({expirationDate:'2029-01-01'})});assert.equal(updated.status,200);
  await access(['clients.read','activity.read']);await profile();await asset('policy');assert.equal(await sel('asset-edit').count(),0);
  assert.ok((await sel('asset-detail',a.policy).innerText()).includes('2029-01-01'));assert.equal(await sel('asset-recover').count(),0);
  await access(rights);await profile();const offset=events.length;await enter(sel('policy-carrier-recover'));const receipt=sel('policy-carrier-detail',a.policy);
  await receipt.getByRole('status').filter({hasText:'Versión 2'}).waitFor();
  assert.ok((await receipt.innerText()).includes(a.policy+' · Versión 3'));assert.ok((await receipt.innerText()).includes('2029-01-01'));
  const recovered=events.slice(offset).filter(e=>e.path===intent);assert.equal(recovered.length,1);assert.equal(recovered[0].keyHash,events.filter(e=>e.method==='PATCH').at(-1).keyHash);assert.ok(events.slice(offset).every(e=>e.method==='GET'));
  await enter(sel('policy-maintenance'));await enter(sel('asset-history'));const audit=sel('asset-detail',a.policy).locator('li').filter({hasText:'policy.updated'});
  await audit.first().waitFor();assert.equal(await audit.count(),2);for(const row of await audit.all()){assert.match(await row.innerText(),/Vencimiento/);assert.doesNotMatch(await row.innerText(),/202[789]-01-01|SYNTHETIC-PRIVATE/);}
  await enter(sel('asset-record'));await enter(sel('asset-status'));await confirm(policy,200);await sel('asset-detail',a.policy).getByRole('status').waitFor();
  await profile();await asset('property');await enter(sel('asset-status'));await confirm(property,200);await sel('asset-detail',a.property).getByRole('status').waitFor();
  await profile();await asset('policy','archived');await enter(sel('asset-status'));await confirm(policy,409);await returned('policy');
  assert.equal(await sel('directory-relation-status').inputValue(),'archived');
  await reserveReadWindow(280);await profile();await asset('property','archived');await enter(sel('asset-status'));await confirm(property,200);await sel('asset-detail',a.property).getByRole('status').waitFor();
  await profile();await asset('policy','archived');await enter(sel('asset-status'));await confirm(policy,200);await sel('asset-detail',a.policy).getByRole('status').waitFor();
  await profile();await enter(sel('directory-tab','policyholders'));await enter(sel('directory-holder',a.holder));await sel('holder-detail',a.holder).waitFor();
  assert.match(await sel('holder-detail',a.holder).innerText(),/Synthetic · Early/);
  await enter(sel('holder-edit'));await sel('holder-name').fill('Synthetic · Later');await enter(sel('holder-review'));
  await enter(sel('holder-confirm'));await sel('holder-detail',a.holder).getByRole('status').waitFor();
  assert.deepEqual(await get('SELECT display_name,version FROM policyholders WHERE id=$1',[a.holder]),[{display_name:'Synthetic · Later',version:2}]);
  assert.deepEqual(await documentState(),originalDocument);assert.deepEqual(await claimLinks(),before);
  await reserveReadWindow(150);await profile();await asset('property');await edit('city','Synthetic lost race');
  await page.route(origin+property,async route=>{
    if(route.request().method()==='PATCH'){
      const winner=await manager.request(property,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"4"','idempotency-key':randomUUID()},body:JSON.stringify({city:'Synthetic winning city'})});assert.equal(winner.status,200);
    }await route.continue();
  });
  await confirm(property,412);await returned('property');await page.unroute(origin+property);
  await enter(sel('directory-property',a.property));await edit('city','Synthetic reviewed city');
  assert.match(await sel('asset-detail',a.property).innerText(),/Synthetic winning city → Synthetic reviewed city/);
  const lostProperty=holdWrite(property,'PATCH');await enter(sel('asset-confirm'));assert.equal(await lostProperty,200);
  await profile();const propertyOffset=events.length;await enter(sel('asset-recover'));
  await sel('asset-detail',a.property).getByRole('status').filter({hasText:'Versión 6'}).waitFor();
  const propertyReceipt=events.slice(propertyOffset).filter(e=>e.path===intent);
  assert.equal(propertyReceipt.length,1);assert.equal(propertyReceipt[0].keyHash,events.filter(e=>e.method==='PATCH').at(-1).keyHash);
  await profile();await enter(sel('directory-related-next'));const departed=holdRead(property);
  await enter(sel('directory-property',a.property));assert.equal(await departed.received,200);
  try{await enter(sel('directory-back-list'));await enter(sel('directory-client',other));await sel('directory-profile',other).waitFor();}finally{departed.release();}
  assert.equal(await sel('asset-detail',a.property).count(),0);
  await profile();await enter(sel('directory-related-next'));const revoked=holdRead(property);
  await enter(sel('directory-property',a.property));assert.equal(await revoked.received,200);
  const deniedRead=page.waitForResponse(r=>r.status()===404&&r.request().method()==='GET');
  try{
    await admin.query('UPDATE clients SET created_by=$2 WHERE id=$1',[a.customer,manager.principalId]);
    await admin.query('UPDATE claims SET created_by=$2,assignee_membership_id=NULL WHERE id=$1',[a.claim,manager.principalId]);
    assert.equal((await session.request(property)).status,404);}finally{revoked.release();}
  await deniedRead;await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
  assert.equal(await sel('asset-detail',a.property).count(),0);assert.ok(!(await page.locator('body').innerText()).includes('Synthetic reviewed city'));
  const facts=await get('SELECT carrier_id,carrier_version,carrier_name,effective_date::text,expiration_date::text,policy_number,status,version FROM policies WHERE id=$1',[a.policy]);
  assert.deepEqual(facts,[{carrier_id:a.carrier,carrier_version:1,carrier_name:a.legacyName,effective_date:'2026-01-01',expiration_date:'2029-01-01',policy_number:a.policyNumber,status:'active',version:5}]);
  assert.deepEqual(await get('SELECT postal_code,status,version FROM properties WHERE id=$1',[a.property]),[{postal_code:'33101',status:'active',version:6}]);
  const auditRows=await get("SELECT object_id,actor_id,count(*)::int n FROM audit_events WHERE object_id=ANY($1::uuid[]) AND event_type IN ('property.updated','property.archived','policy.updated','policy.archived','policyholder.updated') GROUP BY object_id,actor_id",[[a.property,a.policy,a.holder]]);
  for(const [id,actor,count] of [[a.property,session.principalId,4],[a.property,manager.principalId,1],[a.policy,session.principalId,3],[a.policy,manager.principalId,1],[a.holder,session.principalId,1]]){
    assert.equal(auditRows.find(r=>r.object_id===id&&r.actor_id===actor)?.n,count);
  }
  const writes=events.filter(e=>e.method!=='GET');assert.deepEqual(writes.map(e=>e.status),[200,409,200,200,200,409,200,200,200,412,200]);
  assert.deepEqual(bodies.map(b=>b.body),[{postalCode:'33101'},{status:'archived'},{expirationDate:'2028-01-01'},{status:'archived'},{status:'archived'},{status:'active'},{status:'active'},{status:'active'},{displayName:'Synthetic · Later',status:'active'},{city:'Synthetic lost race'},{city:'Synthetic reviewed city'}]);
  assert.deepEqual(bodies.map(b=>b.version),['"1"','"2"','"1"','"3"','"2"','"4"','"3"','"4"','"1"','"4"','"5"']);
  assert.ok(!events.some(e=>/\/content$|extract|provider/.test(e.path)));assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'maintenance-verified.json'),JSON.stringify({bundle,hashes,reads:events.length-writes.length,patchStatuses:writes.map(e=>e.status),receiptGet:1,receiptVersion:2,currentVersionAtRecovery:3,historyTimestamp:stamp,carrierSnapshotVersion:1,propertyFinalVersion:6,holderFinalVersion:2,staleProperty:412,propertyReceiptGet:1,departedAndRevoked200Discarded:true,policyFinalVersion:5,claimAndHolderLinksPreserved:true},null,2));
});
