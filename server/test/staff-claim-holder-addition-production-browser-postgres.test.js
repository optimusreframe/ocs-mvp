import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createOpaquePortalSession} from '../auth/portal-session-cookie.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const caps=['claims.read','claims.write','clients.read','activity.read'];
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;
const second='d2315000-0000-4000-8000-000000000004';
const route=id=>'/v1/claims/'+id;

async function portalReader(app,origin,holder){
  const prior=(await rows("SELECT identity_id FROM policyholder_portal_identities WHERE agency_id=$1 AND policyholder_id=$2 AND status='active'",[ids.agency,holder]))[0];
  const identity=prior?.identity_id??randomUUID();
  if(!prior){
    await admin.query("INSERT INTO auth_principals(id,status) VALUES($1,'active')",[identity]);
    await admin.query("INSERT INTO policyholder_portal_identities(agency_id,policyholder_id,identity_id,status) VALUES($1,$2,$3,'active')",[ids.agency,holder,identity]);
  }
  const session=createOpaquePortalSession();
  await admin.query("INSERT INTO policyholder_portal_sessions(token_hash,agency_id,policyholder_id,identity_id,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour')",[session.tokenHash,ids.agency,holder,identity]);
  return url=>app.inject({method:'GET',url,headers:{host:new URL(origin).host,cookie:'__Host-ocs_portal_session='+session.token}});
}

test('Staff adds a single authorized holder while keeping archived membership and independent Portal document audiences',{timeout:300000},async t=>{
  const {page,origin,session,events,hashes,errors,external,fixture,bundle,holdRead,holdWrite,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const [twin,added]=[randomUUID(),randomUUID()].sort();
  const archived=randomUUID(),label='ZZZ Synthetic addition',archiveLabel='ZZZ Archived linked';
  const root=route(ids.claim),catalog='/v1/clients/'+ids.client+'/policyholders';
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  await access(caps);
  await admin.query("UPDATE agency_access_policies SET claim_scope='agency_wide',client_scope='agency_wide',client_contact_visibility='hidden',mortgage_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query("UPDATE claims SET claim_number='SYN-HOLDER-'||CASE WHEN id=$2 THEN 'MAIN' ELSE 'CONTROL' END, assignee_membership_id=$4 WHERE agency_id=$1 AND id IN($2,$3)",[ids.agency,ids.claim,second,session.membershipId]);
  await admin.query("UPDATE policyholders SET display_name='A Existing active' WHERE agency_id=$1 AND id=$2",[ids.agency,ids.holder]);
  const earlier=(await rows("SELECT count(*)::int n FROM policyholders WHERE agency_id=$1 AND client_id=$2 AND status='active' AND display_name<$3",[ids.agency,ids.client,label]))[0].n;
  assert.ok(earlier>=1&&earlier<15);
  const fillers=await rows("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) SELECT gen_random_uuid(),$1,$2,'F Synthetic '||lpad(n::text,2,'0'),'active' FROM generate_series(1,$3::int)n RETURNING id",[ids.agency,ids.client,24-earlier]);
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,$4,'archived'),($5,$2,$3,$6,'active'),($7,$2,$3,$6,'active')",[archived,ids.agency,ids.client,archiveLabel,added,label,twin]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,ids.claim,archived]);
  const alien=randomUUID(),otherClient=randomUUID();await admin.query("INSERT INTO clients(id,agency_id,display_name,status) VALUES($1,$2,'Synthetic other client','active')",[otherClient,ids.agency]);
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic unrelated policyholder','active')",[alien,ids.agency,otherClient]);
  const foreign=(await rows('SELECT id FROM policyholders WHERE agency_id<>$1 LIMIT 1',[ids.agency]))[0].id;
  const originalPortal=await portalReader(fixture.app,origin,ids.holder),newPortal=await portalReader(fixture.app,origin,added),twinPortal=await portalReader(fixture.app,origin,twin);
  async function portalClaims(reader){const r=await reader('/v1/portal/claims?limit=50');assert.equal(r.statusCode,200);return r.json().items;}
  const initialOwner=await portalClaims(originalPortal);assert.ok(initialOwner.find(c=>c.id===ids.claim).documents.some(d=>d.id===ids.document));
  assert.deepEqual(await portalClaims(newPortal),[]);assert.deepEqual(await portalClaims(twinPortal),[]);
  const stable=async()=>({
    claim:(await rows("SELECT to_jsonb(c)-'updated_at'-'version' AS row FROM claims c WHERE agency_id=$1 AND id=$2",[ids.agency,ids.claim]))[0],
    documents:await rows('SELECT to_jsonb(d) AS row FROM documents d WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    requests:await rows('SELECT to_jsonb(r) AS row FROM portal_requests r WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    people:await rows('SELECT to_jsonb(p) AS row FROM policyholders p WHERE agency_id=$1 AND client_id=$2 ORDER BY id',[ids.agency,ids.client]),
    approvals:await rows('SELECT to_jsonb(a) AS row FROM approval_requests a WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    outbox:await rows('SELECT id FROM portal_delivery_outbox WHERE agency_id=$1 ORDER BY id',[ids.agency]),
    identities:await rows('SELECT identity_id,policyholder_id,status FROM policyholder_portal_identities WHERE agency_id=$1 ORDER BY identity_id',[ids.agency])
  });
  const listed=async id=>(await rows('SELECT policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 ORDER BY policyholder_id',[ids.agency,id])).map(row=>row.policyholder_id);
  const audit=()=>rows("SELECT actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.updated' ORDER BY occurred_at,id",[ids.agency,ids.claim]);
  const history=()=>rows("SELECT changed_by,change_kind,policyholder_id FROM claim_relationship_history WHERE agency_id=$1 AND next_claim_id=$2 AND relation_type='claim_policyholder' ORDER BY id",[ids.agency,ids.claim]);
  const before=await stable(),priorAudit=await audit(),priorHistory=await history(),original=[ids.holder,archived].sort(),result=[...original,added].sort();
  assert.deepEqual(await listed(ids.claim),original);assert.ok(before.documents.length&&before.requests.length);
  async function record(id){const r=await session.request(route(id));assert.equal(r.status,200);return r.json();}
  const version=(await record(ids.claim)).version;
  const el=k=>page.locator('[data-staff-claim-holders-'+k+']');
  const item=(k,id)=>page.locator('[data-staff-claim-holders-'+k+'="'+id+'"]');
  const enter=async loc=>{await loc.focus();await loc.press('Enter');};
  const wire=(method,pathname)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===pathname);
  async function openClaim(id){
    await page.goto(origin);await enter(page.locator('[data-staff-portfolio-open]'));
    const search=page.locator('input[name=q]');await search.fill('SYN-HOLDER-');await search.press('Enter');
    await enter(page.locator('[data-staff-claim-open="'+id+'"]'));await enter(el('open'));
  }
  async function pageTwo(){
    await item('linked',ids.holder).waitFor();await el('next').waitFor();
    const firstTwin=await item('choice',twin).innerText();assert.ok(firstTwin.includes(label)&&firstTwin.includes(twin));
    assert.equal(await item('choice',added).count(),0);await enter(el('next'));await item('choice',added).waitFor();
    const secondTwin=await item('choice',added).innerText();assert.ok(secondTwin.includes(label)&&secondTwin.includes(added));assert.equal(await item('choice',twin).count(),0);
    for(const id of [archived,ids.holder,alien,foreign])assert.equal(await item('choice',id).count(),0);
  }
  const requests=[];let race=false;
  await page.route(origin+'/v1/claims/*',async intercepted=>{
    const r=intercepted.request();if(r.method()!=='PATCH')return intercepted.continue();
    const captured={key:r.headers()['idempotency-key'],version:Number(r.headers()['if-match'].replaceAll('"','')),body:r.postDataJSON(),id:new URL(r.url()).pathname.split('/').at(-1)};
    requests.push(captured);assert.deepEqual(Object.keys(captured.body),['policyholderIds']);
    if(race){
      race=false;assert.equal(captured.id,second);
      const concurrent=await session.request(route(second),{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+captured.version+'"','idempotency-key':randomUUID()},body:JSON.stringify({lossType:'mold'})});assert.equal(concurrent.status,200);
    }
    return intercepted.continue();
  });
  await openClaim(second);await pageTwo();await enter(item('choice',added));await el('confirm').waitFor();
  race=true;const conflict=wire('PATCH',route(second));await enter(el('confirm'));assert.equal((await conflict).status(),412);
  assert.deepEqual(await listed(second),[ids.holder]);
  await openClaim(ids.claim);await item('linked',archived).waitFor();assert.match(await item('linked',archived).innerText(),new RegExp(archiveLabel));await pageTwo();
  const held=holdRead(catalog);await enter(item('choice',added));assert.equal(await held.received,200);
  try{await access(caps.filter(c=>c!=='clients.read'));}finally{held.release();}
  await page.waitForFunction(()=>document.querySelector('[data-staff-claim-holders]')?.getAttribute('aria-busy')==='false');
  assert.equal(await el('choice').count(),0);assert.equal(await el('confirm').count(),0);assert.equal(await el('linked').count(),0);
  assert.ok(!(await page.locator('body').innerText()).includes(archiveLabel));assert.equal(events.filter(e=>e.method==='PATCH'&&e.path===root).length,0);
  await access(caps);await reserveReadWindow(70);await openClaim(ids.claim);await pageTwo();await enter(item('choice',added));await el('confirm').waitFor();
  const chosen=await item('selected',added).innerText();assert.ok(chosen.includes(label)&&chosen.includes(added));assert.equal(await item('selected',twin).count(),0);
  const review=await page.locator('body').innerText();assert.ok(!review.includes(twin));for(const text of [label,archiveLabel,'A Existing active'])assert.ok(review.includes(text));
  const lost=holdWrite(root,'PATCH');await enter(el('confirm'));assert.equal(await lost,200);
  assert.deepEqual(requests.at(-1).body,{policyholderIds:result});assert.equal(requests.at(-1).version,version);
  const markerKey='ocs.claim-update.v2:'+ids.agency+':'+session.membershipId+':'+ids.claim;
  const marker=()=>page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),markerKey);
  const stored=await marker();assert.equal(stored.key,requests.at(-1).key);
  for(const privateValue of [...result,label,archiveLabel])assert.ok(!JSON.stringify(stored).includes(privateValue));
  assert.deepEqual(await listed(ids.claim),result);assert.equal((await record(ids.claim)).version,version+1);
  assert.deepEqual(await stable(),before);
  await reserveReadWindow(70);await openClaim(ids.claim);const offset=events.length,receipt=wire('GET',root+'/update-write-intent');await enter(el('recover'));
  assert.equal((await (await receipt).json()).state,'committed');await el('saved').waitFor();
  for(const id of result)await item('linked',id).waitFor();assert.equal(await marker(),null);
  assert.ok(events.slice(offset).every(e=>e.method==='GET'));assert.equal(await item('choice',added).count(),0);
  assert.deepEqual(await portalClaims(twinPortal),[]);const customerAfter=await portalClaims(newPortal);assert.deepEqual(customerAfter.map(c=>c.id),[ids.claim]);assert.equal(Object.hasOwn(customerAfter[0],'policyholderIds'),false);
  assert.ok(!customerAfter[0].documents.some(d=>d.id===ids.document));
  const content=await newPortal('/v1/portal/claims/'+ids.claim+'/documents/'+ids.document+'/content');assert.equal(content.statusCode,404);
  assert.deepEqual((await portalClaims(originalPortal)).find(c=>c.id===ids.claim),initialOwner.find(c=>c.id===ids.claim));
  const portalRequests=await newPortal('/v1/portal/claims/'+ids.claim+'/requests');assert.equal(portalRequests.statusCode,200);assert.deepEqual(portalRequests.json().items,[]);
  assert.deepEqual((await history()).slice(priorHistory.length),[{changed_by:session.principalId,change_kind:'linked',policyholder_id:added}]);
  const delta=(await audit()).slice(priorAudit.length);assert.equal(delta.length,1);assert.equal(delta[0].actor_id,session.principalId);assert.deepEqual(delta[0].changes.changedFields,['policyholderIds']);
  await page.reload();await enter(page.locator('[data-staff-directory-open]'));await enter(page.locator('[data-staff-directory-client="'+ids.client+'"]'));
  const clientList=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/v1/claims'&&u.searchParams.get('clientId')===ids.client;});
  await enter(page.locator('[data-staff-directory-tab="claims"]'));const fromClient=(await (await clientList).json()).items.find(c=>c.id===ids.claim);
  assert.deepEqual([...fromClient.policyholderIds].sort(),result);
  await page.locator('[data-staff-directory-claim="'+ids.claim+'"]').waitFor();
  await reserveReadWindow(60);
  const extraIds=fillers.slice(0,9).map(row=>row.id);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) SELECT $1,$2,x FROM unnest($3::uuid[]) x',[ids.agency,second,extraIds]);
  await openClaim(second);await page.getByText('El expediente ya tiene diez titulares.',{exact:true}).waitFor();
  assert.equal(await el('linked').count(),10);assert.equal(await el('choice').count(),0);
  const ten=await listed(second);
  await admin.query("UPDATE policyholders SET status='deleted',version=version+1 WHERE agency_id=$1 AND id=$2",[ids.agency,extraIds[0]]);
  await enter(el('refresh'));await page.getByText('No se pudo verificar el conjunto completo de titulares vinculados.',{exact:true}).waitFor();
  assert.equal(await el('choice').count(),0);assert.equal(await el('confirm').count(),0);assert.equal(await el('linked').count(),0);assert.deepEqual(await listed(second),ten);
  assert.deepEqual(await listed(ids.claim),result);assert.equal((await record(ids.claim)).version,version+1);
  const writes=events.filter(e=>e.method!=='GET');assert.deepEqual(writes.map(e=>[e.method,e.status]),[['PATCH',412],['PATCH',200]]);
  assert.equal(events.some(e=>e.path===root+'/policyholders'||e.path.startsWith(catalog+'/')),false);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.equal(fixture.providerCalls,0);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await writeFile(path.join(evidence,'holder-addition-verified.json'),JSON.stringify({bundle,hashes,viewport:320,browserReads:events.length-writes.length,
    browserPatchStatuses:writes.map(e=>e.status),previousHolders:2,priorArchived:1,activeCandidatePage:2,resultingHolders:3,
    homonymsAcrossPages:true,unselectedHomonymPortalStillEmpty:true,chosenIdVisibleInReview:true,canonicalCompleteUnion:true,oneVersion:true,oneLinkedHistory:true,oneClaimUpdatedAudit:true,
    clientReadRevokedDuringAuthorized200:true,missingLinkedIdentityBlocked:true,maximumTenBlocked:true,
    readOnlyReceiptRecovery:true,portalClaimBefore:false,portalClaimAfter:true,priorDocumentRemainedRestricted:true,
    newHolderDocumentContent:404,otherHolderRequestCount:0,unchangedPortalOutbox:true,providerCalls:0},null,2));
});
