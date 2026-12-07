import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

export async function verifyClientDirectory({admin,agencyId,claim,session,page,events,evidence,bundle,holdRead,archived}){
  const clientId=claim.client_id,propertyId=claim.property_id,policyId=claim.policy_id;
  const searchText='Synthetic Directory',displayName='Synthetic Client A · '+searchText+' ZZZ';
  const email='synthetic-directory-private@example.invalid',phone='5550100009';
  const lender='Synthetic confidential directory lender',policyNumber='Synthetic private directory policy';
  const foreign=(await admin.query('SELECT agency_id,id FROM clients WHERE agency_id<>$1 ORDER BY id LIMIT 1',[agencyId])).rows[0];
  const decoy=randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status) VALUES($1,$2,$3,'active')",[decoy,foreign.agency_id,searchText+' FOREIGN']);
  // Keep all 25 filler names sorting ahead of the selected client.
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) SELECT gen_random_uuid(),$1,'AAA '||$2||' '||lpad(n::text,2,'0'),'active',$3 FROM generate_series(1,25) n",[agencyId,searchText,session.principalId]);
  await admin.query('UPDATE clients SET display_name=$1,email=$2,phone=$3 WHERE agency_id=$4 AND id=$5',[displayName,email,phone,agencyId,clientId]);
  await admin.query('UPDATE policies SET policy_number=$1 WHERE agency_id=$2 AND id=$3',[policyNumber,agencyId,policyId]);
  await admin.query("INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,loan_status,escrow_status,status,created_by) VALUES($1,$2,$3,$4,'unknown','unknown','active',$5)",[randomUUID(),agencyId,propertyId,lender,session.principalId]);
  await admin.query(`INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status,updated_at)
    SELECT gen_random_uuid(),$1,$2,'Synthetic paginated property '||n,'Orlando','FL','32801','active',now()-interval '30 days' FROM generate_series(1,25) n`,[agencyId,clientId]);
  const setContact=async visible=>assert.equal((await admin.query("UPDATE agency_access_policies SET client_contact_visibility=$1,mortgage_visibility='hidden',version=version+1 WHERE agency_id=$2 AND role='adjuster'",[visible?'visible':'hidden',agencyId])).rowCount,1);
  const setReadCaps=async caps=>assert.equal((await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[caps,agencyId])).rowCount,1);
  await setReadCaps(['clients.read','claims.read']);await setContact(true);
  const domainDigest=async()=>{
    const facts={};
    for(const table of ['clients','properties','policies','property_mortgages','policyholders','claims','claim_policyholders','tasks','documents','idempotency_records']){
      facts[table]=(await admin.query(`SELECT count(*)::int AS count,md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'[]')) AS digest FROM ${table} t WHERE agency_id=$1`,[agencyId])).rows[0];
    }
    facts.businessAudit=(await admin.query("SELECT count(*)::int AS count FROM audit_events WHERE agency_id=$1 AND result='success' AND object_type IN ('client','property','policy','property_mortgage','claim','task','document')",[agencyId])).rows[0];
    return facts;
  };
  const start=events.length,baseline=await domainDigest();
  const el=name=>page.locator('[data-staff-directory-'+name+']');
  const idEl=(name,id)=>page.locator('[data-staff-directory-'+name+'="'+id+'"]');
  const target=idEl('client',clientId),profile=idEl('profile',clientId);
  const press=async locator=>{await locator.focus();await locator.press('Enter');};
  const list=(cursor=null)=>page.waitForResponse(res=>{
    const url=new URL(res.url());return url.pathname==='/v1/clients'&&url.searchParams.get('q')===searchText&&url.searchParams.get('cursor')===cursor;
  });
  const detail=()=>page.waitForResponse(res=>new URL(res.url()).pathname==='/v1/clients/'+clientId);
  const parentList=kind=>page.waitForResponse(res=>{
    const url=new URL(res.url());return url.pathname==='/v1/'+kind&&url.searchParams.get('clientId')===clientId;
  });
  await page.reload();await press(el('open'));const search=el('search');
  await search.fill(searchText);const initial=list();await search.press('Enter');
  const first=await (await initial).json();assert.equal(first.items.length,25);assert.ok(first.nextCursor);
  await idEl('client',first.items[0].id).waitFor();
  assert.equal(await target.count(),0);assert.equal(await idEl('client',decoy).count(),0);
  const next=list(first.nextCursor);await press(el('next'));const second=await (await next).json();
  assert.deepEqual(second.items.map(i=>i.id),[clientId]);assert.equal(second.nextCursor,null);await target.waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes(email));
  const readable=detail();await press(target);assert.equal((await (await readable).json()).email,email);
  await profile.waitFor();await idEl('related',propertyId).waitFor();
  const visible=await page.locator('body').innerText();assert.ok(visible.includes(email));assert.ok(visible.includes(phone));
  assert.ok(!visible.includes(lender));
  await setContact(false);
  const previousCursor=new URLSearchParams({q:searchText,limit:'25',sort:'name_asc',status:'all',cursor:first.nextCursor});
  assert.equal((await session.request('/v1/clients?'+previousCursor)).status,400);
  const freshPage=list();await press(el('back-list'));const freshFirst=await (await freshPage).json();
  assert.equal(freshFirst.items.length,25);assert.notEqual(freshFirst.nextCursor,first.nextCursor);
  await idEl('client',freshFirst.items[0].id).waitFor();assert.equal(await search.inputValue(),searchText);
  const filtered=list(freshFirst.nextCursor);await press(el('next'));const refreshed=await (await filtered).json();
  assert.deepEqual(refreshed.items.map(({id,email,phone})=>({id,email,phone})),[{id:clientId,email:null,phone:null}]);
  await target.waitFor();
  const hidden=detail(),properties=parentList('properties');await press(target);
  const hiddenContact=await (await hidden).json();assert.equal(hiddenContact.email,null);assert.equal(hiddenContact.phone,null);
  const propertyPage=await (await properties).json(),propertyRows=propertyPage.items;assert.equal(propertyRows.length,25);assert.ok(propertyPage.nextCursor);assert.ok(propertyRows.every(item=>item.clientId===clientId));assert.ok(!JSON.stringify(propertyRows).includes(lender));
  const ownProperty=propertyRows.find(item=>item.id===propertyId);assert.ok(ownProperty);
  await idEl('related',propertyId).waitFor();assert.equal(await idEl('related',archived.property).count(),0);
  const moreProperties=parentList('properties');await press(el('related-next'));
  const more=await (await moreProperties).json();assert.ok(more.items.length>0);assert.ok(more.items.every(item=>item.clientId===clientId&&item.status==='active'&&!propertyRows.some(first=>first.id===item.id)));
  await idEl('related',more.items[0].id).waitFor();await press(el('related-previous'));await idEl('related',propertyId).waitFor();
  const policyRead=parentList('policies');await press(idEl('tab','policies'));
  const policies=(await (await policyRead).json()).items;assert.ok(policies.every(item=>item.clientId===clientId));
  assert.ok(policies.every(item=>!Object.hasOwn(item,'policyNumber')));
  const ownPolicy=policies.find(item=>item.id===policyId);assert.equal(ownPolicy.propertyId,propertyId);
  await idEl('related',policyId).waitFor();
  const text=await page.locator('body').innerText();assert.ok(text.includes(ownPolicy.carrierName));
  for(const value of [email,phone,lender,policyNumber,searchText+' FOREIGN'])assert.ok(!text.includes(value));
  await page.screenshot({path:path.join(evidence,'directory-policy-320.png'),fullPage:true});
  assert.equal(await idEl('related',archived.policy).count(),0);
  await el('relation-status').selectOption('archived');await idEl('related',archived.policy).waitFor();assert.equal(await idEl('related',policyId).count(),0);
  const claimList=parentList('claims');await press(idEl('tab','claims'));
  const relatedClaims=(await (await claimList).json()).items;
  assert.ok(relatedClaims.some(item=>item.id===claim.id));assert.ok(relatedClaims.every(item=>item.clientId===clientId));
  await press(idEl('claim',claim.id));await page.locator('[data-staff-claim-summary="'+claim.id+'"]').waitFor();
  await press(el('back-client'));await idEl('claim',claim.id).waitFor();
  const returned=list(freshFirst.nextCursor);await press(el('back-list'));
  const restored=await (await returned).json();assert.deepEqual(restored.items.map(i=>i.id),[clientId]);await target.waitFor();
  assert.equal(await search.inputValue(),searchText);await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryClient===id,clientId);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const prev=list();await press(el('previous'));const previous=await (await prev).json();assert.deepEqual(previous.items.map(i=>i.id),first.items.map(i=>i.id));
  await press(el('next'));await target.waitFor();await press(target);await idEl('related',propertyId).waitFor();
  // Leaving while the authorized policy response is buffered must never repaint the departed profile.
  const abandoned=holdRead('/v1/policies');
  await press(idEl('tab','policies'));assert.equal(await abandoned.received,200);
  try{await press(el('back-list'));await target.waitFor();}finally{abandoned.release();}
  await press(target);await idEl('related',propertyId).waitFor();
  assert.equal(await idEl('related',policyId).count(),0);
  // With only clients.read the directory and related assets remain available; Claim access is denied.
  await press(idEl('tab','claims'));await idEl('claim',claim.id).waitFor();
  await setReadCaps(['clients.read']);await press(idEl('claim',claim.id));
  await idEl('related',propertyId).waitFor();assert.equal(await page.locator('[data-staff-claim-summary]').count(),0);assert.equal(await idEl('tab','claims').count(),0);
  await press(idEl('tab','policies'));await idEl('related',policyId).waitFor();
  assert.equal(await idEl('claim',claim.id).count(),0);assert.equal((await session.request('/v1/claims/'+claim.id)).status,403);
  await press(idEl('tab','properties'));await idEl('related',propertyId).waitFor();
  const foreignDenied=await session.request('/v1/clients/'+decoy),missing=await session.request('/v1/clients/'+randomUUID());
  assert.equal(foreignDenied.status,404);assert.equal(missing.status,404);assert.equal((await foreignDenied.json()).detail,(await missing.json()).detail);
  const mortgageDenied=await session.request('/v1/clients/'+clientId+'/mortgages');assert.equal(mortgageDenied.status,404);
  // Hold the real authorized response between the relational query and the browser's authority recheck.
  const held=holdRead('/v1/policies');const stale=parentList('policies');
  await press(idEl('tab','policies'));assert.equal(await held.received,200);
  try{await setReadCaps(['claims.read']);}finally{held.release();}
  const staleRows=(await (await stale).json()).items;assert.ok(staleRows.some(item=>item.id===policyId));
  await page.locator('[data-staff-directory] [role=alert]').waitFor();
  await page.waitForFunction(id=>!document.querySelector('[data-staff-directory-profile="'+id+'"]'),clientId);
  for(const value of [displayName,ownPolicy.carrierName,ownProperty.addressLine1,email,phone,lender,policyNumber])assert.ok(!(await page.locator('body').innerText()).includes(value));
  assert.equal((await session.request('/v1/clients/'+clientId)).status,403);
  const traffic=events.slice(start);assert.ok(traffic.length);assert.ok(traffic.every(event=>event.method==='GET'));
  assert.ok(!traffic.some(event=>event.path.includes('/mortgages')));assert.deepEqual(await domainDigest(),baseline);
  await writeFile(path.join(evidence,'directory-verified.json'),JSON.stringify({bundle,clientId,claimId:claim.id,propertyId,policyId,
    propertiesPagedWithoutDuplicates:true,archivedPolicyFilterVerified:true,firstPageSize:25,secondPageSize:1,returnPreservedSearchCursorAndFocus:true,contactVisibleThenRedacted:true,
    claimsReadAloneWithdrawn:true,abandonedAuthorizedResponseDiscarded:true,foreignNotFound:404,hiddenMortgageNotFound:404,revokedDuringRead:true,finalClientReadDenied:403,privatePolicyNumberOmitted:true,
    unchangedBusinessTables:10,browserGetCount:traffic.length,browserMutationCount:0,viewport:320},null,2));
}
