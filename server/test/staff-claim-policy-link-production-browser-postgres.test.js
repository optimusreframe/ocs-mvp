import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const caps=['clients.read','claims.read','claims.write','activity.read'];
const number='SYN-POLICY-LINK';
const second='d2315000-0000-4000-8000-000000000004';
const route=id=>'/v1/claims/'+id;
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;

test('Staff links and replaces a claim policy with a versioned receipt, scoped choices and an immutable document source',{timeout:420000},async t=>{
  const {page,session,origin,bundle,hashes,events,fixture,errors,external,holdWrite,holdRead,reserveReadWindow}=await createStaffBrowserFixture(t,evidence);
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  await access(caps);
  await admin.query("UPDATE agency_access_policies SET client_scope='agency_wide',claim_scope='agency_wide',mortgage_visibility='hidden',client_contact_visibility='hidden',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  const [original]=await rows('SELECT property_id, policy_id FROM claims WHERE agency_id=$1 AND id=$2',[ids.agency,ids.claim]);
  assert.ok(original.policy_id);
  await admin.query("UPDATE claims SET claim_number=$4||CASE WHEN id=$2 THEN '-A' ELSE '-B' END,assignee_membership_id=$5,policy_id=CASE WHEN id=$2 THEN policy_id ELSE null END WHERE agency_id=$1 AND id IN($2,$3)",[ids.agency,ids.claim,second,number,session.membershipId]);
  await admin.query("INSERT INTO documents(id,agency_id,client_id,property_id,policy_id,claim_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES($1,$2,$3,$4,$5,$6,'policy_source','synthetic-origin.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$7)",[randomUUID(),ids.agency,ids.client,original.property_id,original.policy_id,ids.claim,session.principalId]);
  await admin.query("INSERT INTO tasks(id,agency_id,claim_id,title,status,priority,created_by,assignee_membership_id) VALUES($1,$2,$3,'Unchanged synthetic task','open','normal',$4,$5)",[randomUUID(),ids.agency,ids.claim,session.principalId,session.membershipId]);
  const choices=await rows(`INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,expiration_date,status,updated_at)
    SELECT gen_random_uuid(),$1,$2,$3,'Carrier synthetic '||i,'PRIVATE-POLICY-'||i,DATE '2022-01-01',DATE '2023-01-01','active',TIMESTAMPTZ '2001-01-01'+i*interval '1 minute' FROM generate_series(1,27)i RETURNING id,carrier_name`,[ids.agency,ids.client,original.property_id]);
  const otherProperty=randomUUID();
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Synthetic other property','Orlando','FL','32801','active')",[otherProperty,ids.agency,ids.client]);
  const otherClient=randomUUID(),unrelatedProperty=randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status) VALUES($1,$2,'Synthetic unrelated client','active')",[otherClient,ids.agency]);
  await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,'Synthetic unrelated property','Orlando','FL','32801','active')",[unrelatedProperty,ids.agency,otherClient]);
  const rejected=[];
  for(const [client,prop,status] of [[ids.client,otherProperty,'active'],[ids.client,original.property_id,'archived'],[otherClient,unrelatedProperty,'active']]){
    const id=randomUUID();rejected.push(id);
    await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,status) VALUES($1,$2,$3,$4,'Forbidden synthetic carrier',$5,CURRENT_DATE,$6)",[id,ids.agency,client,prop,id,status]);
  }
  const foreign=(await rows('SELECT id FROM policies WHERE agency_id<>$1 LIMIT 1',[ids.agency]))[0].id;
  rejected.push(foreign);
  async function invariants(){
    const select=(sql)=>rows(sql,[ids.agency,[ids.claim,second]]);
    return {
      claims:await select('SELECT id,client_id,property_id,stage,status,workflow_id,workflow_version,assignee_membership_id,loss_type,loss_date,region FROM claims WHERE agency_id=$1 AND id=ANY($2) ORDER BY id'),
      documents:await select('SELECT id,policyholder_id,claim_id,policy_id,property_id,client_id,classification,visibility,content_version FROM documents WHERE agency_id=$1 AND claim_id=ANY($2) ORDER BY id'),
      holders:await select('SELECT claim_id,policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=ANY($2) ORDER BY claim_id,policyholder_id'),
      tasks:await select('SELECT to_jsonb(t) AS task FROM tasks t WHERE agency_id=$1 AND claim_id=ANY($2) ORDER BY id')
    };
  }
  const invariant=await invariants();
  assert.ok(invariant.documents.some(d=>d.policy_id===original.policy_id)&&invariant.holders.length&&invariant.tasks.length);
  const record=async id=>(await rows('SELECT version,policy_id FROM claims WHERE agency_id=$1 AND id=$2',[ids.agency,id]))[0];
  const history=id=>rows("SELECT changed_by,change_kind,previous_policy_id,next_policy_id FROM claim_relationship_history WHERE agency_id=$1 AND claim_id=$2 AND relation_type='claim_policy' ORDER BY id",[ids.agency,id]);
  const audit=id=>rows("SELECT id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='claim.updated' ORDER BY occurred_at,id",[ids.agency,id]);
  const state=async id=>({record:await record(id),history:await history(id),audit:await audit(id)});
  const aStart=await state(ids.claim),bStart=await state(second);
  const send=(id,key,version,policyId)=>session.request(route(id),{method:'PATCH',headers:{'idempotency-key':key,'if-match':'"'+version+'"','content-type':'application/json'},body:JSON.stringify({policyId})});
  const wire=(method,pathname)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===pathname);
  const el=name=>page.locator('[data-staff-claim-policy-'+name+']');
  const choice=id=>page.locator('[data-staff-claim-policy-choice="'+id+'"]');
  const press=async loc=>{await loc.focus();await loc.press('Enter');};
  const list=()=>page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/v1/claims'&&u.searchParams.get('q')===number&&u.searchParams.get('status')==='open';});
  async function portfolio(){
    await reserveReadWindow(55);
    await press(page.locator('[data-staff-portfolio-open]'));
    await page.locator('input[name=q]').fill(number);
    const response=list();await page.locator('[data-staff-portfolio-status]').selectOption('open');assert.equal((await response).status(),200);
  }
  async function open(id){
    await press(page.locator('[data-staff-claim-open="'+id+'"]'));
    await press(el('open'));
  }
  async function optionsPage(next=false){
    const response=wire('GET','/v1/policies');await press(next?el('next'):el('open'));
    return checkOptions(await response,next);
  }
  async function checkOptions(response,next){
    const url=new URL(response.url());assert.equal(response.status(),200);
    assert.equal(url.searchParams.get('clientId'),ids.client);assert.equal(url.searchParams.get('propertyId'),original.property_id);
    assert.equal(url.searchParams.get('status'),'active');assert.equal(url.searchParams.has('cursor'),next);
    const {items}=await response.json();assert.ok(items.length);
    assert.ok(items.every(p=>p.clientId===ids.client&&p.propertyId===original.property_id&&p.status==='active'&&!rejected.includes(p.id)));
    return items;
  }
  const marker=id=>page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)), 'ocs.claim-update.v2:'+ids.agency+':'+session.membershipId+':'+id);
  const captured=[];let onPatch;
  await page.route(origin+'/v1/claims/*',async intercept=>{
    const req=intercept.request();if(req.method()!=='PATCH')return intercept.continue();
    const payload={id:new URL(req.url()).pathname.split('/').at(-1),key:req.headers()['idempotency-key'],version:Number(req.headers()['if-match'].replaceAll('"','')),body:req.postDataJSON()};
    assert.deepEqual(Object.keys(payload.body),['policyId']);captured.push(payload);
    const hook=onPatch;onPatch=null;
    if(hook&&await hook(payload)==='abort')return intercept.abort();
    return intercept.continue();
  });
  await page.goto(origin);await portfolio();
  const first=wire('GET','/v1/policies');await open(second);assert.equal((await checkOptions(await first,false)).length,25);
  const remaining=await optionsPage(true);const eligible=remaining.find(p=>choices.some(c=>c.id===p.id));assert.ok(eligible);
  await reserveReadWindow(55);await press(choice(eligible.id));await el('confirm').waitFor();
  assert.match(await page.locator('body').innerText(),new RegExp(eligible.carrierName));
  assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE-POLICY|Forbidden synthetic carrier/);
  const save=wire('PATCH',route(second));await press(el('confirm'));assert.equal((await save).status(),200);
  await el('saved').waitFor();assert.deepEqual(captured[0].body,{policyId:eligible.id});assert.equal(captured[0].version,bStart.record.version);
  assert.deepEqual(await record(second),{version:bStart.record.version+1,policy_id:eligible.id});
  const issuedHistory=wire('GET',route(second)+'/relationship-history');await press(el('history'));assert.equal((await issuedHistory).status(),200);
  await page.getByText(new RegExp(eligible.id)).waitFor();
  const returned=list();await press(page.locator('[data-staff-claim-back-portfolio]'));assert.equal((await returned).status(),200);assert.equal(await page.locator('input[name=q]').inputValue(),number);
  await reserveReadWindow(60);const firstA=wire('GET','/v1/policies');await open(ids.claim);const options=await checkOptions(await firstA,false);
  const [replacement,later]=options.filter(p=>choices.some(c=>c.id===p.id));
  await press(choice(replacement.id));await el('confirm').waitFor();
  const lost=holdWrite(route(ids.claim),'PATCH');await press(el('confirm'));assert.equal(await lost,200);
  assert.equal(captured[1].version,aStart.record.version);assert.deepEqual(captured[1].body,{policyId:replacement.id});
  const opaque=await marker(ids.claim);assert.equal(opaque.key,captured[1].key);assert.doesNotMatch(JSON.stringify(opaque),new RegExp([original.policy_id,replacement.id,'PRIVATE-POLICY','Carrier synthetic'].join('|')));
  assert.deepEqual(await record(ids.claim),{version:aStart.record.version+1,policy_id:replacement.id});
  assert.equal((await send(ids.claim,randomUUID(),aStart.record.version+1,later.id)).status,200);
  await page.reload();await portfolio();await open(ids.claim);
  const offset=events.length,receiptPath=route(ids.claim)+'/update-write-intent',heldReceipt=holdRead(receiptPath),receipt=wire('GET',receiptPath);
  await press(el('recover'));assert.equal(await heldReceipt.received,200);
  try{await access(caps.filter(cap=>cap!=='clients.read'));}finally{heldReceipt.release();}
  const result=await receipt;assert.equal((await result.json()).state,'committed');
  await el('saved').waitFor();assert.match(await el('saved').innerText(),/versión posterior/);assert.equal(await marker(ids.claim),null);
  assert.ok(events.slice(offset).every(e=>e.method==='GET'&&e.path!==route(ids.claim)&&!e.path.startsWith('/v1/policies')&&!e.path.startsWith('/v1/properties')));
  assert.equal(await el('current').count(),0);assert.doesNotMatch(await page.locator('body').innerText(),/Carrier synthetic/);
  await access(caps);await press(el('refresh'));await el('current').waitFor();
  assert.ok(events.slice(offset).every(e=>e.method==='GET'));
  assert.ok(events.slice(offset).some(e=>e.path===route(ids.claim))&&events.slice(offset).some(e=>e.path==='/v1/policies/'+later.id));
  assert.match(await page.locator('body').innerText(),new RegExp(later.carrierName));
  const currentVersion=aStart.record.version+2;
  const replay=await send(ids.claim,opaque.key,opaque.version,replacement.id);assert.equal(replay.status,200);
  assert.deepEqual(await record(ids.claim),{version:currentVersion,policy_id:later.id});
  for(const id of rejected)assert.equal((await send(ids.claim,randomUUID(),currentVersion,id)).status,404);
  assert.equal((await session.request('/v1/policies/'+foreign)).status,404);
  async function freshPanel(){
    await page.reload();await portfolio();
    const response=wire('GET','/v1/policies');await open(ids.claim);return checkOptions(await response,false);
  }
  await reserveReadWindow(70);
  await freshPanel();await press(choice(replacement.id));await el('confirm').waitFor();
  await access(caps.filter(cap=>cap!=='clients.read'));const deniedAt=captured.length;
  await press(el('confirm'));await el('refresh').waitFor();await el('confirm').waitFor({state:'detached'});
  assert.equal(await el('choice').count(),0);assert.equal(captured.length,deniedAt);
  assert.doesNotMatch(await page.locator('body').innerText(),/Carrier synthetic/);
  assert.equal((await session.request('/v1/policies/'+replacement.id)).status,403);
  await access(caps.filter(cap=>cap!=='claims.write'));await page.reload();await portfolio();await open(ids.claim);
  await el('current').waitFor();assert.match(await el('current').innerText(),new RegExp(later.carrierName));assert.equal(await el('choice').count(),0);
  assert.equal((await send(ids.claim,randomUUID(),currentVersion,replacement.id)).status,403);
  await access(caps);await freshPanel();await press(choice(replacement.id));await el('confirm').waitFor();
  onPatch=async payload=>{assert.equal((await send(ids.claim,randomUUID(),payload.version,eligible.id)).status,200);};
  const raced=wire('PATCH',route(ids.claim));await press(el('confirm'));assert.equal((await raced).status(),412);
  assert.deepEqual(await record(ids.claim),{version:currentVersion+1,policy_id:eligible.id});
  await reserveReadWindow(70);await freshPanel();await press(choice(replacement.id));await el('confirm').waitFor();
  const dropped=Promise.withResolvers();onPatch=async payload=>{dropped.resolve(payload);return 'abort';};
  await press(el('confirm'));const late=await dropped.promise;
  await page.reload();await portfolio();await open(ids.claim);
  const checking=wire('GET',route(ids.claim)+'/update-write-intent');await press(el('recover'));assert.equal((await (await checking).json()).state,'unknown');
  await press(el('prepare-fence'));const cancellation=wire('POST',route(ids.claim)+'/update-write-intent/cancel');await press(el('confirm-fence'));assert.equal((await (await cancellation).json()).state,'cancelled');
  assert.equal((await send(ids.claim,late.key,late.version,late.body.policyId)).status,409);
  assert.deepEqual(await invariants(),invariant);
  const aEnd=await state(ids.claim),bEnd=await state(second);
  for(const [start,end,changes] of [[bStart,bEnd,[[null,eligible.id]]],[aStart,aEnd,[[original.policy_id,replacement.id],[replacement.id,later.id],[later.id,eligible.id]]]]){
    assert.equal(end.record.version,start.record.version+changes.length);
    const historyDelta=end.history.slice(start.history.length),auditDelta=end.audit.slice(start.audit.length);
    assert.deepEqual(historyDelta.map(row=>[row.previous_policy_id,row.next_policy_id]),changes);
    assert.deepEqual(historyDelta.map(row=>row.change_kind),changes.map(([old])=>old?'reassigned':'linked'));
    assert.ok(historyDelta.every(row=>row.changed_by===session.principalId));
    assert.equal(auditDelta.length,changes.length);assert.ok(auditDelta.every(row=>row.actor_id===session.principalId));
    for(const row of auditDelta)assert.deepEqual(row.changes.changedFields,['policyId']);
  }
  const activity=await session.request(route(ids.claim)+'/activity?limit=100');assert.equal(activity.status,200);
  const activityIds=(await activity.json()).items.map(row=>row.id);assert.ok(aEnd.audit.slice(aStart.audit.length).every(row=>activityIds.includes(row.id)));
  await reserveReadWindow(20);await page.reload();await press(page.locator('[data-staff-directory-open]'));
  await press(page.locator('[data-staff-directory-client="'+ids.client+'"]'));
  const directoryResponse=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/v1/claims'&&u.searchParams.get('clientId')===ids.client;});
  await press(page.locator('[data-staff-directory-tab="claims"]'));
  const directory=await directoryResponse;assert.equal(directory.status(),200);
  for(const id of [ids.claim,second])await page.locator('[data-staff-directory-claim="'+id+'"]').waitFor();
  const currentLinks=(await directory.json()).items;for(const id of [ids.claim,second])assert.ok(currentLinks.some(row=>row.id===id&&row.policyId===eligible.id&&row.propertyId===original.property_id));
  const gatewayWrites=events.filter(event=>event.method!=='GET');
  assert.deepEqual(gatewayWrites.map(e=>[e.method,e.status]),[['PATCH',200],['PATCH',200],['PATCH',412],['POST',200]]);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.equal(fixture.providerCalls,0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await writeFile(path.join(evidence,'policy-link-verified.json'),JSON.stringify({bundle,hashes,viewport:320,reads:events.length-gatewayWrites.length,
    gatewayWrites:gatewayWrites.map(({method,status})=>({method,status})),browserPatchAttempts:captured.length,
    initialLink:true,replacement:true,optionOnSecondPage:true,readOnlyProjection:true,clientReadRevocation:true,committedReceiptReadOnly:true,
    receiptWithoutClientReadHidLink:true,newerPolicyShown:true,exactReplayNoDuplicate:true,staleVersion:412,lateFencedWrite:409,foreignPolicy:404,
    beforeAfterChanges:{emptyClaim:1,existingClaim:3},historyFacts:4,updateAudits:4,documentOriginPreserved:true,providerCalls:0},null,2));
});
