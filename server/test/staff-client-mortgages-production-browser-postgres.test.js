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

const evidence=apiTestEvidenceDirectory(import.meta.url);
const rows=async(sql,args)=>(await admin.query(sql,args)).rows;
const caps=['clients.read','clients.write'];

test('Cliente360 pages through client and property mortgages and recovers a versioned edit under current Mortgage visibility',{timeout:240000},async t=>{
  const {page,session,origin,fixture,holdRead,holdWrite,reserveReadWindow,events,hashes,bundle,errors,external}=await createStaffBrowserFixture(t,evidence);
  const client=randomUUID(),property=randomUUID(),sibling=randomUUID(),decoyClient=randomUUID(),decoyProperty=randomUUID(),decoy=randomUUID();
  const target=randomUUID(),archived=randomUUID(),siblingMortgage=randomUUID();
  const label='Private Synthetic Mortgage A',term='Synthetic mortgage directory client',ownedStatus=['active','archived'];
  const list='/v1/clients/'+client+'/mortgages',propertyList='/v1/properties/'+property+'/mortgages',detail=propertyList+'/'+target,intent='/v1/properties/'+property+'/mortgage-write-intent';
  const manager=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin});t.after(()=>manager.close());
  const access=values=>admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[values,ids.agency]);
  const visibility=state=>admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',mortgage_visibility=$1,client_contact_visibility='hidden',version=version+1 WHERE agency_id=$2 AND role='adjuster'",[state,ids.agency]);
  await access(caps);await visibility('visible');
  for(const [id,name,owner] of [[client,term,session.principalId],[decoyClient,'Synthetic non-owned client',manager.principalId]]){
    await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,$3,'active',$4)",[id,ids.agency,name,owner]);
  }
  for(const [id,parent,addr] of [[property,client,'Synthetic selected property'],[sibling,client,'Synthetic sibling property'],[decoyProperty,decoyClient,'Synthetic unauthorized property']]){
    await admin.query("INSERT INTO properties(id,agency_id,client_id,address_line1,city,region,postal_code,status) VALUES($1,$2,$3,$4,'Orlando','FL','32801','active')",[id,ids.agency,parent,addr]);
  }
  for(const status of ownedStatus)await admin.query(`INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,status,created_by,created_at)
    SELECT gen_random_uuid(),$1,$2,'Private Synthetic Mortgage filler '||i,$3,$4,TIMESTAMPTZ '2020-01-01'+i*interval '1 minute' FROM generate_series(1,25)i`,[ids.agency,property,status,session.principalId]);
  for(const [id,parent,name,status,date] of [[target,property,label,'active','2000-01-01'],[archived,property,'Private Synthetic Mortgage Archived','archived','2000-01-01'],[siblingMortgage,sibling,label,'active','2010-01-01'],[decoy,decoyProperty,'Private Synthetic Mortgage unauthorized','active','2010-01-01']]){
    await admin.query("INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,status,created_by,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)",[id,ids.agency,parent,name,status,session.principalId,date]);
  }
  const foreign=(await rows("SELECT p.id,p.client_id,p.agency_id FROM properties p WHERE agency_id<>$1 AND status='active' ORDER BY id LIMIT 1",[ids.agency]))[0];
  const foreignMortgage=randomUUID();await admin.query("INSERT INTO property_mortgages(id,agency_id,property_id,lender_name,created_by) SELECT $1,$2,$3,'Private Synthetic Mortgage foreign',user_id FROM memberships WHERE agency_id=$2 AND status='active' LIMIT 1",[foreignMortgage,foreign.agency_id,foreign.id]);
  for(const denied of ['/v1/clients/'+decoyClient+'/mortgages','/v1/properties/'+sibling+'/mortgages/'+target,'/v1/properties/'+decoyProperty+'/mortgages/'+decoy,'/v1/clients/'+foreign.client_id+'/mortgages','/v1/properties/'+foreign.id+'/mortgages/'+foreignMortgage]){
    assert.equal((await session.request(denied)).status,404);
  }
  assert.equal((await rows('SELECT id FROM claims WHERE agency_id=$1 AND client_id=$2',[ids.agency,client])).length,0);
  const audit=()=>rows("SELECT actor_id,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='property_mortgage.updated' ORDER BY occurred_at,id",[ids.agency,target]);
  const fact=async id=>(await rows('SELECT property_id,lender_name,loan_status,escrow_status,last_verified_on::text,status,version FROM property_mortgages WHERE agency_id=$1 AND id=$2',[ids.agency,id]))[0];
  const stable=async()=>{
    const found={};
    for(const table of ['claims','claim_policyholders','documents','clients','properties','policies','policyholders']){
      const result=await rows('SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) AS digest FROM '+table+' t WHERE agency_id=$1',[ids.agency]);
      found[table]=result[0].digest;
    }
    return found;
  };
  const before=await stable(),initial=await fact(target),oldAudit=await audit();
  const dir=(p,key)=>p.locator('[data-staff-directory-'+key+']');
  const el=key=>page.locator('[data-staff-mortgage-'+key+']');
  const mortgage=(p,id)=>p.locator('[data-staff-directory-mortgage="'+id+'"]');
  const tab=(p,name)=>p.locator('[data-staff-directory-tab="'+name+'"]');
  const detailView=id=>page.locator('[data-staff-mortgage-detail="'+id+'"]');
  const enter=async n=>{await n.focus();await n.press('Enter');};
  async function profile(p){
    await p.goto(origin);await enter(dir(p,'open'));
    await dir(p,'search').fill(term);await dir(p,'search').press('Enter');
    await enter(p.locator('[data-staff-directory-client="'+client+'"]'));
    await p.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  }
  const listResponse=(p,base,status,next=false)=>p.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===base&&u.searchParams.get('status')===status&&u.searchParams.has('cursor')===next;});
  async function pageData(p,base,status,next,action){
    const wait=listResponse(p,base,status,next);await action();const res=await wait;assert.equal(res.status(),200);
    const out=await res.json();assert.ok(out.items.every(m=>m.status===status&&!([foreignMortgage,decoy].includes(m.id))));
    if(base===propertyList)assert.ok(out.items.every(m=>m.propertyId===property));return out;
  }
  const activeTab=()=>pageData(page,list,'active',false,()=>enter(tab(page,'mortgages')));
  async function secondPage(base,status){
    const data=await pageData(page,base,status,true,()=>enter(dir(page,'related-next')));
    assert.ok(data.items.length);await mortgage(page,data.items[0].id).waitFor();return data;
  }
  async function openTarget(id){await enter(mortgage(page,id));await detailView(id).waitFor();}
  async function review(loan,escrow,date){
    await enter(el('edit'));await page.locator('[name=loanStatus]').selectOption(loan);await page.locator('[name=escrowStatus]').selectOption(escrow);
    await page.locator('[name=lastVerifiedOn]').fill(date);await enter(el('review'));await el('confirm').waitFor();
  }
  await profile(page);
  const first=await activeTab();assert.equal(first.items.length,25);assert.ok(first.nextCursor);assert.ok(!first.items.some(m=>m.id===target));
  async function correctAddress(expectedVersion,addressLine1){
    const edit=await manager.request('/v1/properties/'+property,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+expectedVersion+'"','idempotency-key':randomUUID()},body:JSON.stringify({addressLine1})});
    assert.equal(edit.status,200);assert.equal((await edit.json()).addressLine1,addressLine1);
    const state=await stable();assert.notEqual(before.properties,state.properties);before.properties=state.properties;assert.deepEqual(state,before);
  }
  const midway='Synthetic mortgage address updated in transit',heldAddress=holdRead(list);
  const firstContinuation=listResponse(page,list,'active',true);await enter(dir(page,'related-next'));assert.equal(await heldAddress.received,200);
  try{await correctAddress(1,midway);}finally{heldAddress.release();}
  const continuation=await (await firstContinuation).json();
  assert.ok(continuation.items.some(m=>m.id===target&&m.propertyAddress.includes('Synthetic selected property'))&&continuation.items.some(m=>m.id===siblingMortgage));
  await mortgage(page,target).waitFor();
  for(const [id,location] of [[target,midway],[siblingMortgage,'Synthetic sibling property']]){
    const name=await mortgage(page,id).getAttribute('aria-label');for(const value of [label,location,id])assert.ok(name.includes(value));
    assert.equal(await page.getByRole('button',{name,exact:true}).count(),1);
  }
  await openTarget(target);const selectedDetail=await detailView(target).innerText();
  for(const value of [label,midway,target])assert.ok(selectedDetail.includes(value));assert.ok(!selectedDetail.includes('Synthetic selected property'));
  await enter(el('back'));
  await mortgage(page,target).waitFor();await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryMortgage===id,target);
  await pageData(page,list,'archived',false,()=>dir(page,'relation-status').selectOption('archived'));
  assert.ok((await secondPage(list,'archived')).items.some(m=>m.id===archived));
  await enter(tab(page,'properties'));const byProperty=page.locator('[data-staff-directory-property-mortgages="'+property+'"]');
  await byProperty.waitFor();
  const changedAddress='Synthetic corrected mortgage address';
  await correctAddress(2,changedAddress);
  const activeByProperty=await pageData(page,propertyList,'active',false,()=>enter(byProperty));assert.equal(activeByProperty.items.length,25);
  const sameRecordName=await mortgage(page,target).getAttribute('aria-label');assert.ok(sameRecordName.includes(changedAddress)&&!sameRecordName.includes('Synthetic selected property'));assert.ok(sameRecordName.includes(target));
  const endActive=await secondPage(propertyList,'active');assert.equal(endActive.items.length,1);
  const archivedByProperty=await pageData(page,propertyList,'archived',false,()=>dir(page,'relation-status').selectOption('archived'));assert.equal(archivedByProperty.items.length,25);
  const archivedEnd=await secondPage(propertyList,'archived');assert.equal(archivedEnd.items.length,1);
  const selectedArchive=archivedEnd.items[0].id;await openTarget(selectedArchive);await enter(el('back'));
  await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryMortgage===id,selectedArchive);
  assert.equal(await dir(page,'relation-status').inputValue(),'archived');await page.getByRole('heading',{name:changedAddress,exact:true}).waitFor();
  await enter(page.locator('[data-staff-mortgage-back-properties]'));await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryPropertyMortgages===id,property);
  await profile(page);await activeTab();await secondPage(list,'active');await openTarget(target);await review('active','escrowed','2026-11-27');
  const description=await el('confirm').evaluate(button=>document.getElementById(button.getAttribute('aria-describedby'))?.textContent);
  for(const value of [changedAddress,property,target])assert.ok(description?.includes(value));
  const approvalOffset=events.length;let captured=null;
  await page.route(origin+detail,async route=>{const r=route.request();if(r.method()==='PATCH')captured={body:r.postDataJSON(),version:r.headers()['if-match'],key:r.headers()['idempotency-key']};return route.continue();});
  const lost=holdWrite(detail,'PATCH');await enter(el('confirm'));assert.equal(await lost,200);
  assert.equal(captured.version,'"'+initial.version+'"');assert.deepEqual(captured.body,{lenderName:label,loanStatus:'active',escrowStatus:'escrowed',lastVerifiedOn:'2026-11-27',status:'active'});
  const saved={...initial,loan_status:'active',escrow_status:'escrowed',last_verified_on:'2026-11-27',version:initial.version+1};
  assert.deepEqual(await fact(target),saved);
  assert.equal((await audit()).length,oldAudit.length+1);assert.equal((await audit()).at(-1).actor_id,session.principalId);
  await profile(page);const offset=events.length,receipt=page.waitForResponse(r=>new URL(r.url()).pathname===intent);
  await enter(el('recover'));const received=await receipt;assert.equal(received.status(),200);assert.equal((await received.json()).state,'committed');
  const recoveredView=detailView(target);
  await recoveredView.getByRole('status').filter({hasText:'Corrección hipotecaria confirmada'}).waitFor();
  for(const value of [label,changedAddress,target,'Versión 2','Activo','Incluido','2026-11-27'])assert.ok((await recoveredView.innerText()).includes(value));
  assert.equal(await recoveredView.getByRole('heading',{name:label,exact:true}).evaluate(heading=>heading===document.activeElement),true);
  assert.equal(await el('recover').count(),0);
  assert.ok(events.slice(offset).every(e=>e.method==='GET'));assert.ok(events.slice(approvalOffset).some(e=>e.path===detail&&e.method==='GET'));
  assert.deepEqual(await fact(target),saved);assert.equal((await audit()).length,oldAudit.length+1);
  await reserveReadWindow(70);await profile(page);await activeTab();await secondPage(list,'active');await openTarget(siblingMortgage);
  const concurrentPath='/v1/properties/'+sibling+'/mortgages/'+siblingMortgage;
  await review('paid_off','not_escrowed','2026-11-30');
  await page.route(origin+concurrentPath,async intercepted=>{
    const req=intercepted.request();if(req.method()==='PATCH'){
      const write=await manager.request(concurrentPath,{method:'PATCH',headers:{'content-type':'application/json','if-match':req.headers()['if-match'],'idempotency-key':randomUUID()},body:JSON.stringify({loanStatus:'active'})});
      assert.equal(write.status,200);
    }
    return intercepted.continue();
  });
  const stale=page.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname===concurrentPath);await enter(el('confirm'));assert.equal((await stale).status(),412);
  const postRace=events.length;
  await page.getByRole('status').filter({hasText:'El registro cambió'}).waitFor();
  await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryMortgage===id,siblingMortgage);
  assert.equal(await dir(page,'relation-status').inputValue(),'active');assert.ok(await dir(page,'related-previous').isVisible());
  assert.equal(await el('recover').count(),0);
  assert.ok(await page.evaluate(()=>Object.entries(sessionStorage).every(([key,value])=>!key.startsWith('ocs.staff-client-asset.')||!value.includes('"entity":"mortgage"'))));
  await openTarget(siblingMortgage);const reread=await detailView(siblingMortgage).innerText();
  assert.match(reread,/Versión\s+2/);assert.match(reread,/Sin confirmar/);for(const value of [label,siblingMortgage,'Synthetic sibling property'])assert.ok(reread.includes(value));
  assert.ok(events.slice(postRace).every(e=>e.method==='GET'));
  assert.equal((await fact(siblingMortgage)).loan_status,'active');assert.equal((await fact(siblingMortgage)).escrow_status,'unknown');
  await access(['clients.read']);await profile(page);await activeTab();await secondPage(list,'active');await openTarget(target);
  const readonly=await detailView(target).innerText();
  for(const value of [label,'2026-11-27','Activo','Incluido',changedAddress])assert.ok(readonly.includes(value));
  assert.equal(await el('edit').count(),0);
  assert.equal((await session.request(detail,{method:'PATCH',headers:{'content-type':'application/json','if-match':'"'+saved.version+'"','idempotency-key':randomUUID()},body:JSON.stringify({loanStatus:'unknown'})})).status,403);
  await profile(page);await activeTab();await dir(page,'related-next').waitFor();
  const held=holdRead(list),response=listResponse(page,list,'active',true);await enter(dir(page,'related-next'));assert.equal(await held.received,200);
  await page.evaluate(privateLabel=>{
    window.lateMortgage=false;window.mortgageObserver=new MutationObserver(records=>{
      if(records.some(record=>[...record.addedNodes,...record.removedNodes].some(n=>n.textContent?.includes(privateLabel))))window.lateMortgage=true;
    });window.mortgageObserver.observe(document.body,{childList:true,characterData:true,subtree:true});
  },label);
  try{await visibility('hidden');}finally{held.release();}
  const late=await response;assert.ok((await late.json()).items.some(m=>m.id===target&&m.lenderName===label));
  await tab(page,'mortgages').waitFor({state:'detached'});await page.locator('[data-staff-directory-profile="'+client+'"]').waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes(label));assert.equal(await mortgage(page,target).count(),0);
  assert.equal(await page.evaluate(()=>{window.mortgageObserver.disconnect();return window.lateMortgage;}),false);
  for(const url of [list,propertyList,detail])assert.equal((await session.request(url)).status,404);
  // The independent Administrator session can still read the same active mortgage under its own role.
  const context=await page.context().browser().newContext({ignoreHTTPSErrors:true,locale:'es-ES',viewport:{width:320,height:900}});
  t.after(()=>context.close());await manager.installBrowserSession(context);
  await context.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===origin||['data:','blob:'].includes(u.protocol))return r.continue();external.push(u.origin);return r.abort();});
  const adminPage=await context.newPage();adminPage.setDefaultTimeout(7500);
  await profile(adminPage);const adminFirst=await pageData(adminPage,list,'active',false,()=>enter(tab(adminPage,'mortgages')));assert.equal(adminFirst.items.length,25);
  await pageData(adminPage,list,'active',true,()=>enter(dir(adminPage,'related-next')));await enter(mortgage(adminPage,target));
  assert.ok((await adminPage.locator('[data-staff-mortgage-detail="'+target+'"]').innerText()).includes(label));
  assert.deepEqual(await stable(),before);assert.deepEqual(await fact(target),saved);assert.equal((await audit()).length,oldAudit.length+1);
  const writes=events.filter(e=>e.method!=='GET');assert.deepEqual(writes.map(e=>[e.method,e.status]),[['PATCH',200],['PATCH',412]]);
  assert.ok(!events.some(e=>/policy-documents|\/content$|\/mortgage-statements/.test(e.path)));assert.equal(fixture.providerCalls,0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await writeFile(path.join(evidence,'client-mortgages-verified.json'),JSON.stringify({bundle,hashes,viewport:320,browserReads:events.length-writes.length,
    statusesPaged:ownedStatus,homonymousLendersByAccessiblePropertyAndId:true,confirmDescribesExactMortgageAndCurrentProperty:true,authorizedMortgageReadHeldThroughPropertyCorrection:true,updatedPropertyAddressUsed:true,clientAndPropertyPagination:true,selectedOnSecondPage:true,returnedFocusToMortgage:true,correctedTargetVersions:[initial.version,saved.version],
    targetUpdateAudits:1,initialResponseLost:true,receiptRecoveredByGet:true,recoveredDetailHasCurrentVersionValuesAndFocus:true,staleConcurrentVersion:412,staleReviewReturnedWithFocus:true,staleReviewReopenedCurrentVersionWithOnlyGets:true,writeRevocationPreservedRead:true,
    authorizedContinuation:200,sensitiveRowsRenderedAfterHiding:0,hiddenMortgageUrls:404,adminReadSameMortgage:true,unrelatedClientAndPropertyAndAgency:404,
    noClaimRequired:true,otherRelationsUnchanged:true,noPolicySourceReads:true,providerCalls:0},null,2));
});
