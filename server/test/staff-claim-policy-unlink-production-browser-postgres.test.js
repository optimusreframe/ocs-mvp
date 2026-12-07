import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const caps=['claims.read','claims.write','clients.read','clients.write','activity.read','documents.read','documents.review_extraction'];
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;
const claimPath=id=>'/v1/claims/'+id;
const second='d2315000-0000-4000-8000-000000000004';

test('Explicitly unlinking a policy once preserves its source, and its approved draft excludes the now-unlinked claim',{timeout:240000},async t=>{
  const {page,session,origin,hashes,bundle,fixture,errors,external,events,holdWrite,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const root=claimPath(ids.claim),document=randomUUID(),draft=randomUUID(),alternative=randomUUID(),number='SYN-UNLINK';
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  await access(caps);
  await admin.query("UPDATE agency_access_policies SET claim_scope='agency_wide',client_scope='agency_wide',mortgage_visibility='hidden',client_contact_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await admin.query("UPDATE claims SET claim_number=$4||CASE WHEN id=$2 THEN '-A' ELSE '-B' END,assignee_membership_id=$5 WHERE agency_id=$1 AND id IN($2,$3)",[ids.agency,ids.claim,second,number,session.membershipId]);
  const original=(await rows('SELECT version,policy_id,property_id FROM claims WHERE id=$1 AND agency_id=$2',[ids.claim,ids.agency]))[0];assert.ok(original.policy_id);
  const privateNumber='PRIVATE-UNLINK-'+randomUUID();
  await admin.query('UPDATE policies SET policy_number=$1 WHERE agency_id=$2 AND id=$3',[privateNumber,ids.agency,original.policy_id]);
  await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,status) VALUES($1,$2,$3,$4,'Synthetic alternative','UNLINK-ALTERNATIVE',CURRENT_DATE,'active')",[alternative,ids.agency,ids.client,original.property_id]);
  const checksum=createHash('sha256').update('synthetic policy source').digest('hex');
  await admin.query("INSERT INTO documents(id,agency_id,client_id,property_id,policy_id,claim_id,document_type,file_name,media_type,byte_size,content_sha256,storage_key,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,$4,$5,$6,'policy_source','source-unlink.pdf','application/pdf',23,$7,$8,'internal','clean','available_internal','internal',$9)",[document,ids.agency,ids.client,original.property_id,original.policy_id,ids.claim,checksum,ids.agency+'/'+document+'/synthetic.fixture',session.principalId]);
  await admin.query("INSERT INTO policy_extraction_drafts(id,agency_id,client_id,document_id,source_content_sha256,candidates,accepted_fields,status,version,created_by,reviewed_by,reviewed_at) VALUES($1,$2,$3,$4,$5,$6,$7,'approved',3,$8,$9,now())",[draft,ids.agency,ids.client,document,checksum,{claim:{lossType:{value:'hurricane',sourcePage:1,confidence:0.9}}},JSON.stringify(['claim.lossType']),ids.actor,session.principalId]);
  await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,status,priority,created_by,assignee_membership_id) VALUES($1,$2,$3,'Synthetic unchanged task','open','normal',$4,$5)",[randomUUID(),ids.agency,ids.claim,session.principalId,session.membershipId]);
  const historical='/v1/clients/'+ids.client+'/policy-documents/'+document+'/extraction-drafts/'+draft;
  async function read(url){const response=await session.request(url);assert.equal(response.status,200,url);return response.json();}
  const reviewer=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});
  t.after(()=>reviewer.close());
  assert.equal((await session.request(historical+'/apply-targets')).status,404);
  const getTargets=async()=>{const response=await reviewer.request(historical+'/apply-targets');assert.equal(response.status,200);return response.json();};
  const priorTargets=await getTargets();assert.ok(priorTargets.claims.some(c=>c.id===ids.claim&&c.policyId===original.policy_id));
  const state=async()=>({
    claim:(await rows("SELECT to_jsonb(c)-'updated_at'-'version'-'policy_id' AS row FROM claims c WHERE agency_id=$1 AND id=$2",[ids.agency,ids.claim]))[0],
    policy:await rows('SELECT to_jsonb(p) AS row FROM policies p WHERE agency_id=$1 AND id=$2',[ids.agency,original.policy_id]),
    documents:await rows('SELECT to_jsonb(d) AS row FROM documents d WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    holders:await rows('SELECT to_jsonb(h) AS row FROM claim_policyholders h WHERE agency_id=$1 AND claim_id=$2 ORDER BY policyholder_id',[ids.agency,ids.claim]),
    tasks:await rows('SELECT to_jsonb(t) AS row FROM tasks t WHERE agency_id=$1 AND claim_id=$2 ORDER BY id',[ids.agency,ids.claim]),
    draft:await rows('SELECT to_jsonb(d) AS row FROM policy_extraction_drafts d WHERE agency_id=$1 AND id=$2',[ids.agency,draft])
  });
  const audit=()=>rows("SELECT id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.updated' ORDER BY occurred_at,id",[ids.agency,ids.claim]);
  const history=()=>rows("SELECT changed_by,change_kind,previous_policy_id,next_policy_id FROM claim_relationship_history WHERE agency_id=$1 AND claim_id=$2 AND relation_type='claim_policy' ORDER BY id",[ids.agency,ids.claim]);
  const baseline=await state(),oldAudit=await audit(),oldHistory=await history();
  assert.ok(baseline.holders.length&&baseline.tasks.length&&baseline.documents.some(d=>d.row.id===document&&d.row.policy_id===original.policy_id));
  const patch=(id,key,version,policyId)=>session.request(claimPath(id),{method:'PATCH',headers:{'idempotency-key':key,'if-match':'"'+version+'"','content-type':'application/json'},body:JSON.stringify({policyId})});
  const p=key=>page.locator('[data-staff-claim-policy-'+key+']');
  const enter=async locator=>{await locator.focus();await locator.press('Enter');};
  const wire=(method,url)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===url);
  async function open(id){
    await page.goto(origin);await enter(page.locator('[data-staff-portfolio-open]'));
    const search=page.locator('input[name=q]');await search.fill(number);await search.press('Enter');
    await enter(page.locator('[data-staff-claim-open="'+id+'"]'));await enter(p('open'));
  }
  async function review(){await enter(p('unlink'));await p('confirm').waitFor();assert.match(await p('confirm').innerText(),/desvincula/i);}
  let attempt=null,interleave=false;
  await page.route(origin+'/v1/claims/*',async intercepted=>{
    const req=intercepted.request();if(req.method()!=='PATCH')return intercepted.continue();
    assert.deepEqual(req.postDataJSON(),{policyId:null});const id=new URL(req.url()).pathname.split('/').at(-1);
    attempt={key:req.headers()['idempotency-key'],version:Number(req.headers()['if-match'].replaceAll('"',''))};
    if(interleave){assert.equal(id,second);interleave=false;assert.equal((await patch(second,randomUUID(),attempt.version,alternative)).status,200);}
    return intercepted.continue();
  });
  await open(second);await review();interleave=true;const stale=wire('PATCH',claimPath(second));await enter(p('confirm'));assert.equal((await stale).status(),412);
  assert.equal((await read(claimPath(second))).policyId,alternative);
  await open(ids.claim);await review();await access(caps.filter(c=>c!=='clients.read'));
  await enter(p('confirm'));await p('refresh').waitFor();assert.equal(await p('confirm').count(),0);assert.equal(await p('current').count(),0);
  assert.equal((await read(root)).policyId,original.policy_id);
  assert.equal(events.filter(e=>e.method==='PATCH'&&e.path===root).length,0);
  await access(caps);await reserveReadWindow(55);await open(ids.claim);await review();await enter(p('back'));await p('unlink').waitFor();
  assert.equal(events.filter(e=>e.method==='PATCH'&&e.path===root).length,0);
  await review();const lost=holdWrite(root,'PATCH');await enter(p('confirm'));assert.equal(await lost,200);
  assert.equal(attempt.version,original.version);
  const slot='ocs.claim-update.v2:'+ids.agency+':'+session.membershipId+':'+ids.claim;
  const marker=()=>page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),slot);
  const stored=await marker();assert.equal(stored.key,attempt.key);assert.ok(!JSON.stringify(stored).includes(original.policy_id));
  const afterUnlink=await read(root);assert.ok(Object.hasOwn(afterUnlink,'policyId'));assert.equal(afterUnlink.policyId,null);assert.equal(afterUnlink.version,original.version+1);
  await open(ids.claim);const offset=events.length,receipt=wire('GET',root+'/update-write-intent');await enter(p('recover'));
  assert.equal((await (await receipt).json()).state,'committed');await p('saved').waitFor();await p('current').waitFor();
  assert.match(await p('current').innerText(),/sin póliza/i);assert.equal(await p('unlink').count(),0);assert.equal(await marker(),null);
  assert.ok(events.slice(offset).every(event=>event.method==='GET'));assert.doesNotMatch(await page.locator('body').innerText(),new RegExp(privateNumber));
  await enter(p('history'));await page.getByText(new RegExp(original.policy_id+'.*Sin póliza')).waitFor();
  const targets=await getTargets();assert.ok(targets.policies.some(p=>p.id===original.policy_id));
  assert.ok(!targets.claims.some(c=>c.id===ids.claim));
  const apply=await reviewer.request(historical+'/apply',{method:'POST',headers:{'content-type':'application/json','if-match':'"3"','idempotency-key':randomUUID()},body:JSON.stringify({targets:{clientVersion:targets.client.version,propertyId:original.property_id,propertyVersion:targets.properties.find(p=>p.id===original.property_id).version,claimId:ids.claim,claimVersion:afterUnlink.version}})});
  assert.equal(apply.status,404,await apply.text());
  await reserveReadWindow(25);await page.reload();await enter(page.locator('[data-staff-directory-open]'));
  await enter(page.locator('[data-staff-directory-client="'+ids.client+'"]'));
  await enter(page.locator('[data-staff-directory-tab="policies"]'));await page.locator('[data-staff-directory-related="'+original.policy_id+'"]').waitFor();
  const listing=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/v1/claims'&&u.searchParams.get('clientId')===ids.client;});
  await enter(page.locator('[data-staff-directory-tab="claims"]'));const clientClaim=(await (await listing).json()).items.find(c=>c.id===ids.claim);
  assert.ok(clientClaim&&Object.hasOwn(clientClaim,'policyId'));assert.equal(clientClaim.policyId,null);assert.equal(clientClaim.version,afterUnlink.version);
  await page.locator('[data-staff-directory-claim="'+ids.claim+'"]').waitFor();
  assert.equal((await read('/v1/policies/'+original.policy_id)).status,'active');
  assert.deepEqual(await state(),baseline);const facts=(await history()).slice(oldHistory.length),audits=(await audit()).slice(oldAudit.length);
  assert.deepEqual(facts,[{changed_by:session.principalId,change_kind:'unlinked',previous_policy_id:original.policy_id,next_policy_id:null}]);
  assert.equal(audits.length,1);assert.equal(audits[0].actor_id,session.principalId);assert.deepEqual(audits[0].changes.changedFields,['policyId']);
  assert.deepEqual(events.filter(e=>e.method!=='GET').map(e=>[e.method,e.status]),[['PATCH',412],['PATCH',200]]);
  assert.equal(fixture.providerCalls,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await writeFile(path.join(evidence,'policy-unlink-verified.json'),JSON.stringify({bundle,hashes,viewport:320,browserReads:events.filter(e=>e.method==='GET').length,
    browserPatchStatuses:[412,200],successfulUnlinks:1,historyUnlinked:1,updateAudits:1,currentClaimPolicyExplicitNull:true,client360PolicyExplicitNull:true,
    policyStillActive:true,historicalDraftIncludedBefore:true,historicalDraftExcludedAfter:true,historicalApplyDenied:404,restrictedSourceDenied:404,
    preserved:{claimMetadata:true,holders:baseline.holders.length,tasks:baseline.tasks.length,documents:baseline.documents.length,sourcePolicy:true,draft:true},
    increment:1,readOnlyRecovery:true,reviewInvalidatedWithoutClientRead:true,providerCalls:0},null,2));
});
