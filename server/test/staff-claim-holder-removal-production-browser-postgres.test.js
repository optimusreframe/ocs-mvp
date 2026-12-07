import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {portalSessionForHolder,portalBrowser} from './staff-holder-removal-portal-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;
const second='d2315000-0000-4000-8000-000000000004';

test('Removing one holder discards a committed but undelivered Portal response and preserves the same session on another claim',{timeout:300000},async t=>{
  const {page,origin,session,events,hashes,errors,external,fixture,bundle,holdRead,holdWrite,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const removed=randomUUID(),docOnly=randomUUID(),requestOnly=randomUUID(),key=randomUUID();
  const root='/v1/claims/'+ids.claim,portalPath=id=>'/v1/portal/claims/'+id,main=portalPath(ids.claim),other=portalPath(second);
  const holderText='Synthetic removable holder',welcomeText='Private synthetic welcome '+randomUUID();
  const caps=['claims.read','claims.write','clients.read','activity.read'];
  await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,ids.agency]);
  await admin.query("UPDATE agency_access_policies SET claim_scope='agency_wide',client_scope='agency_wide',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query("UPDATE claims SET claim_number=CASE WHEN id=$2 THEN 'SYN-REMOVAL-A' ELSE 'SYN-REMOVAL-B' END WHERE agency_id=$1 AND id IN ($2,$3)",[ids.agency,ids.claim,second]);
  await admin.query("UPDATE approval_requests SET preview=preview||jsonb_build_object('subject',$3::text,'subjectEs',$3::text) WHERE agency_id=$1 AND claim_id=$2 AND action_type='email_draft' AND status='approved'",[ids.agency,ids.claim,welcomeText]);
  for(const [id,name] of [[removed,holderText],[docOnly,'Synthetic document owner'],[requestOnly,'Synthetic request owner']]){
    await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,$4,'active')",[id,ids.agency,ids.client,name]);
    await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,ids.claim,id]);
  }
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,second,removed]);
  const docId=randomUUID(),requestId=randomUUID();
  await admin.query("INSERT INTO documents(id,agency_id,claim_id,policyholder_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,$4,'estimate','Private dependency.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$5)",[docId,ids.agency,ids.claim,docOnly,session.principalId]);
  await admin.query("INSERT INTO portal_requests(id,agency_id,claim_id,policyholder_id,category,title,body,status) VALUES($1,$2,$3,$4,'general','Private dependency request','Private dependency body',DEFAULT)",[requestId,ids.agency,ids.claim,requestOnly]);
  const cookieFor=holderId=>portalSessionForHolder({admin,agencyId:ids.agency,holderId,app:fixture.app,origin});
  const former=await cookieFor(removed),staying=await cookieFor(ids.holder);
  const portal=await portalBrowser(t,{staffPage:page,session:former,origin,errors,external});
  const initial=await session.request(root);assert.equal(initial.status,200);const claim=await initial.json();
  const remaining=claim.policyholderIds.filter(id=>id!==removed).sort();assert.equal(remaining.length,3);
  const ver=claim.version;
  const policyholders=id=>rows('SELECT policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 ORDER BY policyholder_id',[ids.agency,id]).then(s=>s.map(r=>r.policyholder_id));
  const audits=()=>rows("SELECT id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.updated' ORDER BY occurred_at,id",[ids.agency,ids.claim]);
  const history=()=>rows("SELECT changed_by,change_kind,policyholder_id FROM claim_relationship_history WHERE agency_id=$1 AND previous_claim_id=$2 AND relation_type='claim_policyholder' ORDER BY id",[ids.agency,ids.claim]);
  const invariants=async()=>({
    claims:await rows("SELECT to_jsonb(c)-'version'-'updated_at' AS row FROM claims c WHERE agency_id=$1 AND id=$2",[ids.agency,ids.claim]),
    control:await rows('SELECT to_jsonb(c) AS row FROM claims c WHERE agency_id=$1 AND id=$2',[ids.agency,second]),controlHolders:await policyholders(second),
    holders:await rows('SELECT to_jsonb(p) AS row FROM policyholders p WHERE agency_id=$1 AND client_id=$2 ORDER BY id',[ids.agency,ids.client]),
    documents:await rows('SELECT to_jsonb(d) AS row FROM documents d WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    requests:await rows('SELECT to_jsonb(r) AS row FROM portal_requests r WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    invitations:await rows('SELECT id,status FROM portal_delivery_outbox WHERE agency_id=$1 ORDER BY id',[ids.agency])
  });
  const before=await invariants(),priorAudit=await audits(),priorHistory=await history();
  const send=(target,version=ver)=>session.request(root,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+version+'"','idempotency-key':randomUUID()},body:JSON.stringify({policyholderIds:claim.policyholderIds.filter(id=>id!==target)})});
  for(const target of [docOnly,requestOnly]){
    const r=await send(target);assert.equal(r.status,409);assert.equal(r.headers.get('x-ocs-claim-holder-conflict'),'LINK_PROTECTED');
    assert.doesNotMatch(await r.text(),/Private dependency/);
  }
  const race=await send(removed,ver+1);assert.equal(race.status,412);assert.equal(race.headers.get('x-ocs-claim-holder-conflict'),null);
  const manager=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});t.after(()=>manager.close());
  const createHold=await manager.request('/v1/agency/retention-holds',{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({dataClass:'claim_relationship_record',reference:'Synthetic dependency control'})});assert.equal(createHold.status,201);const hold=await createHold.json();
  const heldConflict=await send(removed);assert.equal(heldConflict.status,409);assert.equal(heldConflict.headers.get('x-ocs-claim-holder-conflict'),'LINK_PROTECTED');
  const releaseHold=await manager.request('/v1/agency/retention-holds/'+hold.id+'/release',{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+hold.version+'"','idempotency-key':randomUUID()},body:'{}'});assert.equal(releaseHold.status,200);
  assert.deepEqual(await audits(),priorAudit);assert.deepEqual(await history(),priorHistory);
  const scope=await former.read(main+'/scope');assert.equal(scope.statusCode,200);assert.equal(scope.headers['cache-control'],'private, no-store');assert.equal(scope.headers.vary,'Cookie');
  const listBefore=(await former.read('/v1/portal/claims')).json();assert.deepEqual(scope.json(),{claimId:ids.claim,visibilityVersion:listBefore.visibility.version});assert.ok(listBefore.items.some(c=>c.id===second));
  const el=k=>page.locator('[data-staff-claim-holders-'+k+']');
  const remove=id=>page.locator('[data-staff-claim-holders-remove="'+id+'"]');
  const enter=async loc=>{await loc.focus();await loc.press('Enter');};
  async function open(){
    await page.goto(origin);await enter(page.locator('[data-staff-portfolio-open]'));await enter(page.locator('[data-staff-claim-open="'+ids.claim+'"]'));await enter(el('open'));
  }
  await open();await enter(remove(docOnly));await el('confirm').waitFor();
  const protectedWrite=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===root);
  await enter(el('confirm'));const protectedResponse=await protectedWrite;
  assert.equal(protectedResponse.status(),409);assert.equal(protectedResponse.headers()['x-ocs-claim-holder-conflict'],'LINK_PROTECTED');
  await page.getByText('El vínculo está protegido por una retención o por registros asociados.',{exact:true}).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(),/Private dependency/);
  assert.equal(await el('recover').count(),0);await enter(el('refresh'));await enter(remove(removed));await el('confirm').waitFor();assert.ok((await page.locator('body').innerText()).includes(holderText));
  await enter(el('back'));await remove(removed).waitFor();assert.equal(events.filter(e=>e.method==='PATCH').length,1);
  await enter(remove(removed));await el('confirm').waitFor();
  await portal.page.goto(origin+'/#portal');
  const card=(id)=>portal.page.locator('article').filter({has:portal.page.getByRole('heading',{name:id,exact:true})});
  const cardA=card('SYN-REMOVAL-A'),cardB=card('SYN-REMOVAL-B');await cardA.waitFor();await cardB.waitFor();
  await portal.page.evaluate(text=>{
    window.stalePortalText=false;
    window.staleObserver=new MutationObserver(records=>{
      const contains=node=>node?.textContent?.includes(text);
      if(records.some(r=>contains(r.target)||[...r.addedNodes,...r.removedNodes].some(contains)))window.stalePortalText=true;
    });
    window.staleObserver.observe(document.body,{subtree:true,childList:true,characterData:true});
  },welcomeText);
  const old=holdRead(main+'/welcome'),delivered=portal.page.waitForResponse(r=>new URL(r.url()).pathname===main+'/welcome');
  await cardA.getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();assert.equal(await old.received,200);
  let outgoing=null;
  await page.route(origin+root,intercept=>{const r=intercept.request();if(r.method()==='PATCH')outgoing={key:r.headers()['idempotency-key'],version:Number(r.headers()['if-match'].replaceAll('"','')),body:r.postDataJSON()};return intercept.continue();});
  try{
    const lost=holdWrite(root,'PATCH');await enter(el('confirm'));assert.equal(await lost,200);
    assert.deepEqual(outgoing.body,{policyholderIds:remaining});assert.equal(outgoing.version,ver);
    assert.deepEqual(await policyholders(ids.claim),remaining);assert.equal((await former.read(main+'/scope')).statusCode,404);
  }finally{old.release();}
  const actual=await delivered;assert.equal(actual.status(),200);assert.ok((await actual.text()).includes(welcomeText));
  await cardA.waitFor({state:'detached'});await cardB.waitFor();assert.equal(await portal.page.locator('[data-portal-claim-workspace]').count(),0);
  assert.equal(await portal.page.evaluate(()=>{window.staleObserver.disconnect();return window.stalePortalText;}),false);
  assert.ok(await former.stillInstalled(portal.context));assert.equal((await former.read('/v1/auth/portal/session')).statusCode,200);
  await cardB.getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();await portal.page.locator('[data-portal-claim-workspace]').waitFor();
  assert.ok(portal.wire.some(e=>e.path===main+'/scope')&&portal.wire.some(e=>e.path===other+'/scope'));
  const afterList=(await former.read('/v1/portal/claims')).json().items;assert.deepEqual(afterList.map(c=>c.id),[second]);
  assert.equal((await staying.read(main+'/scope')).statusCode,200);assert.equal((await former.read(other+'/scope')).statusCode,200);
  const unknown=portalPath(randomUUID());
  for(const suffix of ['/scope','/welcome','/requests','/appointments','/documents/'+ids.document+'/content']){
    const a=await former.read(main+suffix),b=await former.read(unknown+suffix);assert.equal(a.statusCode,404);assert.equal(b.statusCode,404);
    for(const field of ['title','status','detail'])assert.deepEqual(a.json()[field],b.json()[field]);
    if(suffix==='/scope'){assert.equal(a.headers['cache-control'],'private, no-store');assert.equal(b.headers['cache-control'],'private, no-store');assert.equal(a.headers.vary,'Cookie');}
  }
  const create=(parent,nonce)=>former.read(parent+'/requests',{method:'POST',headers:{'content-type':'application/json','idempotency-key':nonce},payload:{category:'general',title:'Synthetic unauthorized request',body:'Synthetic denial'}});
  const denied=await create(main,key);assert.equal(denied.statusCode,404);assert.equal((await create(main,key)).statusCode,404);assert.equal((await create(unknown,randomUUID())).json().detail,denied.json().detail);
  await reserveReadWindow(40);await open();const offset=events.length;await enter(el('recover'));await el('saved').waitFor();
  assert.ok(events.slice(offset).every(e=>e.method==='GET'));assert.equal(await remove(removed).count(),0);
  const current=await session.request(root);assert.deepEqual((await current.json()).policyholderIds,remaining);assert.equal(current.headers.get('etag'),'"'+(ver+1)+'"');
  const auditDelta=(await audits()).slice(priorAudit.length);assert.equal(auditDelta.length,1);assert.equal(auditDelta[0].actor_id,session.principalId);assert.deepEqual(auditDelta[0].changes.changedFields,['policyholderIds']);
  assert.deepEqual((await history()).slice(priorHistory.length),[{changed_by:session.principalId,change_kind:'unlinked',policyholder_id:removed}]);assert.deepEqual(await invariants(),before);
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.method,e.status]),[['PATCH',409],['PATCH',200]]);assert.ok(portal.wire.every(e=>e.method==='GET'));
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'holder-removal-verified.json'),JSON.stringify({bundle,hashes,portalBundle:portal.portalBundle,portalHashes:portal.hashes,
    viewport:320,reads:events.filter(e=>e.method==='GET').length,portalBrowserReads:portal.wire.length,retainedRead:200,revokedExactRead:404,staleRendered:false,
    keptCookie:true,otherClaimVisible:true,remainingHolderStillAuthorized:true,documentConflict:409,requestConflict:409,retentionConflict:409,staleVersion:412,
    versionIncrement:1,unlinkedHistoryFacts:1,claimUpdatedAudits:1,lostAckRecoveredByGet:true,genericProtectedNoticeWithoutDocumentName:true,portalQueuesUnchanged:true,providerCalls:0},null,2));
});
