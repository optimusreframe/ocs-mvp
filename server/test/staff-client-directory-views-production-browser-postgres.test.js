import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {seedStaffClientDirectoryViews} from './staff-client-directory-views-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const directoryOpen='[data-staff-directory-open]';
const searchSelector='[data-staff-directory-search]';
const statusSelector='[data-staff-directory-status]';
const sortSelector='[data-staff-directory-sort]';
function servedBuildMetadata(run){
 const testedArtifact=Object.keys(run.hashes).find(name=>/^assets\/staff-entry-client-directory-[^/]+\.js$/.test(name));
 const testedStylesheet=Object.keys(run.hashes).find(name=>/^assets\/staff-[^/]+\.css$/.test(name));
 assert.ok(testedArtifact,'the browser fixture served the Client Directory entry asset');
 assert.ok(testedStylesheet,'the browser fixture served the Staff stylesheet');
 return{bundle:run.bundle??null,profile:run.profile,testedArtifact,testedArtifactSha256:run.hashes[testedArtifact],
  testedStylesheet,testedStylesheetSha256:run.hashes[testedStylesheet],hashes:run.hashes,runtimeVersion:process.version};
}
const press=async locator=>{await locator.focus();await locator.press('Enter');};
const json=async(response,expected=200)=>{if(response.status()!==expected)assert.equal(response.status(),expected,await response.text());return response.json()};
const isResponse=({method='GET',pathname,query={}}={})=>response=>{
 if(response.request().method()!==method)return false;
 const url=new URL(response.url());if(url.pathname!==pathname)return false;
 return Object.entries(query).every(([key,value])=>url.searchParams.get(key)===value);
};
const listRead=({q,status='active',sort='name_asc',cursor=null,keys=[]})=>response=>{
 if(response.request().method()!=='GET')return false;
 const url=new URL(response.url());if(url.pathname!=='/v1/clients')return false;
 if(url.searchParams.get('q')!==(q||null)||url.searchParams.get('status')!==status||url.searchParams.get('sort')!==sort||url.searchParams.get('cursor')!==cursor)return false;
 const requested=(url.searchParams.get('customFields')??'').split(',').filter(Boolean);
 return keys.every(key=>requested.includes(key));
};
function personal(page,key){return page.locator(`[data-personal-view-focus="${key}"]`)}
function shared(page,key){return page.locator(`[data-shared-view-focus="${key}"]`)}
async function openDirectory(page,origin){
 await page.goto(origin);await press(page.locator(directoryOpen));
 await page.locator(searchSelector).waitFor();await personal(page,'choose').waitFor();await waitEnabled(page,'personal-view','refresh');
}
async function applyFilters(page,data,{q=data.query,status='active',sort='name_asc'}={}){
 const search=page.locator(searchSelector),statusControl=page.locator(statusSelector),sortControl=page.locator(sortSelector);
 const priorQuery=await search.inputValue(),priorSort=await sortControl.inputValue();
 if(await statusControl.inputValue()!==status){
  const statusRead=page.waitForResponse(listRead({q:priorQuery,status,sort:priorSort}));
  await statusControl.selectOption(status);await json(await statusRead);
 }
 if(await sortControl.inputValue()!==sort){
  const sortRead=page.waitForResponse(listRead({q:priorQuery,status,sort}));
  await sortControl.selectOption(sort);await json(await sortRead);
 }
 await search.fill(q);
 const pending=page.waitForResponse(listRead({q,status,sort}));await press(search);return json(await pending);
}
async function waitEnabled(page,kind,key){
 await page.waitForFunction(({kind,key})=>{const node=document.querySelector(`[data-${kind}-focus="${key}"]`);return Boolean(node&&!node.disabled);},{kind,key},{timeout:10000});
}
async function waitDirectoryReady(page,{focusSelector=null,next=false}={}){
 await page.waitForFunction(({focusSelector,next})=>{
  const controls=['[data-staff-directory-search]','[data-staff-directory-status]','[data-staff-directory-sort]'].map(selector=>document.querySelector(selector));
  const more=document.querySelector('[data-staff-directory-next]'),focus=focusSelector&&document.querySelector(focusSelector);
  const loading=[...document.querySelectorAll('[role="status"]')].some(node=>['Consultando…','Loading…'].includes(node.textContent.trim()));
  return !document.querySelector('[aria-busy="true"]')&&!loading&&controls.every(node=>node&&!node.disabled)&&(!next||more&&!more.disabled)&&(!focusSelector||focus&&!focus.disabled&&document.activeElement===focus);
 },{focusSelector,next},{timeout:10000});
}
async function showColumn(page,query,key){
 const field=personal(page,`column-custom:${key}`);await field.check();
 const pending=page.waitForResponse(listRead({q:query,keys:[key]}));await personal(page,'showColumns').click();
 const body=await json(await pending),label=body.customFieldColumns.find(item=>item.fieldKey===key)?.label;
 assert.ok(label);await page.getByRole('columnheader',{name:label,exact:true}).waitFor();return body;
}
async function openSharedViews(page){
 const trigger=page.locator('[data-shared-view-open]');await trigger.waitFor();await trigger.click();await shared(page,'owned').waitFor();await waitEnabled(page,'shared-view','owned');
}
async function configureClientReaders(){
 const capabilities=await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read'],version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(capabilities.rowCount,2,'both directory operators need clients.read only');
 const policies=await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(policies.rowCount,2);
}



test('Dedicated Client Directory saves personal views, applies a shared view to recipient-owned Clients, returns from Client360 to page 2, and rejects a held read after revocation',{timeout:240000},async t=>{
 const run=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,locale:'es-ES'});
 const {page,session,origin,events,errors,external,fixture,holdRead,reserveReadWindow}=run;
 const recipientSession=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,
  upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin,role:'assistant'});
 t.after(()=>recipientSession.close());
 const browser=page.context().browser();
 const recipientContext=await browser.newContext({ignoreHTTPSErrors:true,locale:'en-US',viewport:{width:320,height:900}});
 t.after(()=>recipientContext.close());await recipientSession.installBrowserSession(recipientContext);
 const recipientErrors=[],recipientExternal=[];
 await recipientContext.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();recipientExternal.push(url.origin);return route.abort()});
 const recipientPage=await recipientContext.newPage();recipientPage.setDefaultTimeout(7500);recipientPage.on('pageerror',error=>recipientErrors.push(error.message));
 await configureClientReaders();
 const data=await seedStaffClientDirectoryViews({admin,agencyId:ids.agency,ownerActorId:session.principalId,recipientActorId:recipientSession.principalId});
 const allIds=[...data.ownerRows,...data.ownerArchived,...data.recipientRows,...data.decoyRows].map(row=>row.id);
 const snapshot=()=>admin.query('SELECT id,display_name,status,version,custom_values FROM clients WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id',[ids.agency,allIds]);
 const baseline=(await snapshot()).rows;
 const tableText=async target=>target.locator('body').innerText();
 let ownerOverflow=null,recipientOverflow=null;

 // The operator can use the Client Directory with no claims.read or write capabilities.
 await openDirectory(page,origin);
 let first=await applyFilters(page,data);assert.equal(first.items.length,25);assert.ok(first.nextCursor);
 assert.deepEqual(first.items.map(row=>row.id),data.ownerRows.slice(0,25).map(row=>row.id));
 assert.ok(!first.items.some(row=>data.recipientRows.some(recipient=>recipient.id===row.id)));
 first=await showColumn(page,data.query,data.sharedKey);
 assert.ok(first.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.ok(first.customFieldColumns.some(field=>field.fieldKey===data.ownerOnlyKey));
 await personal(page,'name').fill(data.query+' personal directory');
 await waitEnabled(page,'personal-view','create');
 const lostWrite=run.loseWriteAcknowledgement('/v1/client-views');
 const personalCreate=page.waitForResponse(isResponse({method:'POST',pathname:'/v1/client-views'}));
 await personal(page,'create').click();const committed=await lostWrite;const lostAck=await personalCreate;
 assert.equal(committed.statusCode,201);assert.equal(lostAck.status(),502);
 const personalView=JSON.parse(committed.body.toString());
 assert.equal(personalView.configuration.schemaVersion,2);assert.equal(personalView.configuration.q,data.query);
 assert.equal(personalView.configuration.status,'active');assert.equal(personalView.configuration.sort,'name_asc');
 assert.ok(personalView.configuration.columns.includes('custom:'+data.sharedKey));
 const storedPersonal=(await admin.query('SELECT owner_membership_id AS owner,configuration,status,version FROM staff_client_views WHERE agency_id=$1 AND id=$2',[ids.agency,personalView.id])).rows[0];
 assert.equal(storedPersonal.owner,session.membershipId);assert.equal(storedPersonal.status,'active');assert.deepEqual(storedPersonal.configuration,personalView.configuration);

 await page.reload();await openDirectory(page,origin);
 await waitEnabled(page,'personal-view','read');
 const recoveryIntent=page.waitForResponse(isResponse({pathname:'/v1/client-views/creation-intent'}));
 await personal(page,'read').click();const recovered=await json(await recoveryIntent);
 assert.deepEqual(recovered,{state:'created',viewId:personalView.id});
 await personal(page,'read').waitFor({state:'detached'});
 const lostPost=events.find(event=>event.path==='/v1/client-views'&&event.method==='POST'&&event.lostAcknowledgement);
 const recoveredRead=events.findLast(event=>event.path==='/v1/client-views/creation-intent'&&event.method==='GET');
 assert.ok(lostPost?.keyHash);assert.equal(recoveredRead?.keyHash,lostPost.keyHash);
 assert.equal(events.filter(event=>event.path==='/v1/client-views'&&event.method==='POST'&&event.keyHash===lostPost.keyHash).length,1,
  'the same nonce recovers the commit without a second write');
 await page.waitForFunction(id=>Array.from(document.querySelector('[data-personal-view-focus="choose"]')?.options??[]).some(option=>option.value===id),personalView.id);
 const selectedPersonal=page.waitForResponse(isResponse({pathname:'/v1/client-views/'+personalView.id}));
 await personal(page,'choose').selectOption(personalView.id);assert.equal((await selectedPersonal).status(),200);
 const personalApply=page.waitForResponse(listRead({q:data.query,keys:[data.sharedKey]}));
 await personal(page,'apply').click();first=await json(await personalApply);
 await waitDirectoryReady(page,{next:true});
 assert.equal(first.items.length,25);assert.ok(first.nextCursor);
 assert.ok(first.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.equal(await page.locator(searchSelector).inputValue(),data.query);
 assert.equal(await page.locator(statusSelector).inputValue(),'active');assert.equal(await page.locator(sortSelector).inputValue(),'name_asc');

 // Page two enters Client360 and returns with the same query, cursor, and focus.
 const pageTwoRead=page.waitForResponse(listRead({q:data.query,cursor:first.nextCursor,keys:[data.sharedKey]}));
 await press(page.locator('[data-staff-directory-next]'));const pageTwo=await json(await pageTwoRead);
 assert.deepEqual(pageTwo.items.map(row=>row.id),data.ownerRows.slice(25).map(row=>row.id));assert.equal(pageTwo.nextCursor,null);
 const selected=pageTwo.items[0];
 const clientRead=page.waitForResponse(isResponse({pathname:'/v1/clients/'+selected.id}));
 await press(page.locator(`[data-staff-directory-client="${selected.id}"]`));assert.equal((await json(await clientRead)).id,selected.id);
 await page.locator(`[data-staff-directory-profile="${selected.id}"]`).waitFor();
 const returnRead=page.waitForResponse(listRead({q:data.query,cursor:first.nextCursor,keys:[data.sharedKey]}));
 await press(page.locator('[data-staff-directory-back-list]'));const returned=await json(await returnRead);
 assert.deepEqual(returned.items.map(row=>row.id),[selected.id]);
 await page.waitForFunction(id=>document.activeElement?.dataset.staffDirectoryClient===id,selected.id);
 const focusStyle=await page.evaluate(()=>{const node=document.activeElement,style=getComputedStyle(node);return{tag:node.tagName,visible:node.matches(':focus-visible'),outlineStyle:style.outlineStyle,outlineWidth:style.outlineWidth};});
 assert.equal(focusStyle.visible,true,'keyboard return focus is visibly indicated');assert.notEqual(focusStyle.outlineStyle,'none');assert.ok(parseFloat(focusStyle.outlineWidth)>0);
 assert.equal(await page.locator(searchSelector).inputValue(),data.query);
 assert.equal(await page.locator(statusSelector).inputValue(),'active');assert.equal(await page.locator(sortSelector).inputValue(),'name_asc');
 assert.equal(await personal(page,'choose').inputValue(),personalView.id);
 await page.screenshot({path:path.join(evidence,'directory-client360-return-320-es.png'),fullPage:true});
 ownerOverflow=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,
  offenders:[...document.querySelectorAll('body *')].map(node=>{const rect=node.getBoundingClientRect(),style=getComputedStyle(node);return{tag:node.tagName,id:node.id,className:String(node.className??''),text:(node.innerText??'').slice(0,140),left:Math.round(rect.left),right:Math.round(rect.right),width:Math.round(rect.width),scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,overflowX:style.overflowX};})
   .filter(node=>node.right>innerWidth+1||node.left< -1||node.scrollWidth>node.clientWidth+1).sort((a,b)=>b.right-a.right).slice(0,30)}));
 await writeFile(path.join(evidence,'directory-client360-return-overflow-320-es.json'),JSON.stringify(ownerOverflow,null,2));

 // A second Staff identity publishes the exact current query/columns to an assistant.
 const ownerProjection=await showColumn(page,data.query,data.ownerOnlyKey);
 assert.ok(ownerProjection.customFieldColumns.some(field=>field.fieldKey===data.ownerOnlyKey));
 assert.ok(ownerProjection.items.some(row=>row.customFields[data.ownerOnlyKey]?.startsWith(data.query+'-OWNER-PRIVATE-')));
 await openSharedViews(page);
 const ownedRead=page.waitForResponse(isResponse({pathname:'/v1/shared-client-views',query:{audience:'owned'}}));
 await shared(page,'owned').click();assert.deepEqual((await json(await ownedRead)).items,[]);
 const recipientsRead=page.waitForResponse(isResponse({pathname:'/v1/shared-client-views/recipients'}));
 await waitEnabled(page,'shared-view','loadRecipients');
 await shared(page,'loadRecipients').click();const recipients=await json(await recipientsRead);
 assert.ok(recipients.items.some(item=>item.membershipId===recipientSession.membershipId&&item.role==='assistant'));
 await shared(page,`person-${recipientSession.membershipId}`).check();
 await shared(page,'name').fill(data.query+' shared directory');await waitEnabled(page,'shared-view','publish');
 await shared(page,'publish').click();await shared(page,'confirmPublish').waitFor();
 const publishRead=page.waitForResponse(isResponse({method:'POST',pathname:'/v1/shared-client-views'}));
 await shared(page,'confirmPublish').click();const published=await json(await publishRead,201);
 assert.equal(published.entityType,'client');assert.equal(published.access,'owner');
 assert.equal(published.configuration.q,data.query);assert.equal(published.configuration.status,'active');assert.equal(published.configuration.sort,'name_asc');
 assert.ok(published.configuration.columns.includes('custom:'+data.sharedKey));
 assert.ok(published.configuration.columns.includes('custom:'+data.ownerOnlyKey));
 const grant=(await admin.query('SELECT id,status,recipient_membership_id AS recipient FROM staff_shared_view_grants WHERE agency_id=$1 AND view_id=$2',[ids.agency,published.id])).rows[0];
 assert.ok(grant);assert.equal(grant.status,'active');assert.equal(grant.recipient,recipientSession.membershipId);
 await shared(page,`revoke-${grant.id}`).waitFor();

 await reserveReadWindow(50);
 const recipientPersonalRead=recipientPage.waitForResponse(isResponse({pathname:'/v1/client-views'}));
 await openDirectory(recipientPage,origin);
 const recipientPersonalViews=await json(await recipientPersonalRead);
 assert.ok(!recipientPersonalViews.items.some(view=>view.id===personalView.id),'another agency member cannot see the owner private preference');
 await openSharedViews(recipientPage);
 const receivedRead=recipientPage.waitForResponse(isResponse({pathname:'/v1/shared-client-views',query:{audience:'received'}}));
 await waitEnabled(recipientPage,'shared-view','received');
 await shared(recipientPage,'received').click();assert.deepEqual((await json(await receivedRead)).items.map(view=>view.id),[published.id]);
 const selectedShared=recipientPage.waitForResponse(isResponse({pathname:'/v1/shared-client-views/'+published.id}));
 await shared(recipientPage,'choose').selectOption(published.id);assert.equal((await selectedShared).status(),200);
 await waitEnabled(recipientPage,'shared-view','apply');
 const appliedRead=recipientPage.waitForResponse(listRead({q:data.query,keys:[data.sharedKey,data.ownerOnlyKey]}));
 await shared(recipientPage,'apply').click();const applied=await json(await appliedRead);
 assert.deepEqual(applied.items.map(row=>row.id),data.recipientRows.map(row=>row.id));
 assert.equal(applied.items.length,2);assert.ok(applied.items.every(row=>!data.ownerRows.some(owner=>owner.id===row.id)));
 assert.ok(applied.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.ok(!applied.customFieldColumns.some(field=>field.fieldKey===data.ownerOnlyKey));
 assert.ok(applied.items.every(row=>!Object.hasOwn(row.customFields??{},data.ownerOnlyKey)));
 assert.ok(applied.items.every(row=>row.customFields[data.sharedKey]?.startsWith(data.query+'-RECIPIENT-VISIBLE-')));
 await waitDirectoryReady(recipientPage,{focusSelector:'[data-shared-view-focus="apply"]'});
 await recipientPage.getByRole('columnheader',{name:data.sharedLabel,exact:true}).waitFor();
 const recipientBody=await tableText(recipientPage);
 assert.ok(recipientBody.includes(data.sharedLabel));assert.ok(!recipientBody.includes(data.ownerOnlyLabel));
 assert.ok(!recipientBody.includes(data.query+'-OWNER-PRIVATE-001'));
 assert.deepEqual(applied.items.map(row=>row.id),data.recipientRows.map(row=>row.id),'shared filters use only the assistant own client scope');
 assert.deepEqual(await recipientPage.locator('[data-staff-directory-client]').evaluateAll(nodes=>nodes.map(node=>node.dataset.staffDirectoryClient)),data.recipientRows.map(row=>row.id));
 recipientOverflow=await recipientPage.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth}));
 await recipientPage.screenshot({path:path.join(evidence,'directory-shared-recipient-320-en.png'),fullPage:true});

 // Revoke while the recipient has an already-authorized 200 held at the browser gateway.
 const decoyPage=await applyFilters(recipientPage,data,{q:data.decoyQuery});assert.deepEqual(decoyPage.items.map(row=>row.id),[data.decoyRows[0].id]);
 await recipientPage.locator(`[data-staff-directory-client="${data.decoyRows[0].id}"]`).waitFor();
 const refreshReceived=recipientPage.waitForResponse(isResponse({pathname:'/v1/shared-client-views',query:{audience:'received'}}));
 await waitEnabled(recipientPage,'shared-view','received');
 await shared(recipientPage,'received').click();assert.deepEqual((await json(await refreshReceived)).items.map(view=>view.id),[published.id]);
 const reselected=recipientPage.waitForResponse(isResponse({pathname:'/v1/shared-client-views/'+published.id}));
 await shared(recipientPage,'choose').selectOption(published.id);assert.equal((await reselected).status(),200);
 await waitEnabled(recipientPage,'shared-view','apply');
 const held=holdRead('/v1/shared-client-views/'+published.id);
 const heldResponse=recipientPage.waitForResponse(isResponse({pathname:'/v1/shared-client-views/'+published.id}));
 const readsBefore=events.filter(event=>event.path==='/v1/clients'&&event.membership===recipientSession.membershipId).length;
 await shared(recipientPage,'apply').click();assert.equal(await held.received,200);
 assert.equal(await recipientPage.locator(searchSelector).inputValue(),data.decoyQuery,'the held configuration has not changed recipient search');
 await shared(page,`revoke-${grant.id}`).click();await shared(page,'confirmRevoke').waitFor();
 const revokeRead=page.waitForResponse(isResponse({method:'DELETE',pathname:`/v1/shared-client-views/${published.id}/grants/${grant.id}`}));
 await shared(page,'confirmRevoke').click();assert.equal((await json(await revokeRead)).status,'revoked');
 const revokedRow=(await admin.query('SELECT status,version FROM staff_shared_view_grants WHERE agency_id=$1 AND id=$2',[ids.agency,grant.id])).rows[0];
 assert.deepEqual(revokedRow,{status:'revoked',version:2});
 const reread=recipientPage.waitForResponse(response=>isResponse({pathname:'/v1/shared-client-views/'+published.id})(response)&&response.status()===404,{timeout:4000}).catch(()=>null);
 held.release();assert.equal((await heldResponse).status(),200,'the original pre-revocation 200 is the body released to Chromium');
 const denied=await reread;assert.ok(denied,'the client shared-view controller rechecks the grant and receives 404');
 assert.equal(denied.status(),404);assert.equal(await recipientPage.locator(searchSelector).inputValue(),data.decoyQuery);
 assert.equal(events.filter(event=>event.path==='/v1/clients'&&event.membership===recipientSession.membershipId).length,readsBefore,
  'a delayed view body does not trigger a client list read');
 assert.deepEqual(await recipientPage.locator('[data-staff-directory-client]').evaluateAll(nodes=>nodes.map(node=>node.dataset.staffDirectoryClient)),[data.decoyRows[0].id]);
 const refreshedAfterRevoke=recipientPage.waitForResponse(isResponse({pathname:'/v1/shared-client-views',query:{audience:'received'}}));
 await waitEnabled(recipientPage,'shared-view','received');
 await shared(recipientPage,'received').click();assert.deepEqual((await json(await refreshedAfterRevoke)).items,[]);
 await waitDirectoryReady(recipientPage);
 const ownDirectoryAfterRevoke=await applyFilters(recipientPage,data,{q:data.decoyQuery});
 assert.deepEqual(ownDirectoryAfterRevoke.items.map(row=>row.id),[data.decoyRows[0].id],
  'the recipient own Client Directory remains usable after the grant disappears');

 // A catalog retirement while the next-page 200 is held rejects the obsolete cursor,
 // then restarts from page one with the currently authorized projection.
 await reserveReadWindow(50);
 await page.reload();await openDirectory(page,origin);
 await page.waitForFunction(id=>Array.from(document.querySelector('[data-personal-view-focus="choose"]')?.options??[]).some(option=>option.value===id),personalView.id);
 const personalReopen=page.waitForResponse(isResponse({pathname:'/v1/client-views/'+personalView.id}));
 await personal(page,'choose').selectOption(personalView.id);assert.equal((await personalReopen).status(),200);
 const reapply=page.waitForResponse(listRead({q:data.query,keys:[data.sharedKey]}));await personal(page,'apply').click();
 const beforeRetirement=await json(await reapply);assert.ok(beforeRetirement.nextCursor);
 await waitDirectoryReady(page,{next:true});
 const heldClientRead=holdRead('/v1/clients');
 const stalePageRequest=page.waitForRequest(request=>{
  if(request.method()!=='GET')return false;const url=new URL(request.url());
  return url.pathname==='/v1/clients'&&url.searchParams.get('q')===data.query&&url.searchParams.get('status')==='active'&&url.searchParams.get('sort')==='name_asc'&&url.searchParams.get('cursor')!==null&&(url.searchParams.get('customFields')??'').split(',').includes(data.sharedKey);
 });
 await page.locator('[data-staff-directory-next]').click();const heldRequest=await stalePageRequest;
 const actualCursor=new URL(heldRequest.url()).searchParams.get('cursor');assert.ok(actualCursor);
 assert.equal(await heldClientRead.received,200);
 const stalePageResponse=page.waitForResponse(response=>response.request()===heldRequest);
 const freshPageRequest=page.waitForRequest(request=>{
  if(request.method()!=='GET')return false;const url=new URL(request.url());
  return url.pathname==='/v1/clients'&&url.searchParams.get('q')===data.query&&url.searchParams.get('status')==='active'&&url.searchParams.get('sort')==='name_asc'&&url.searchParams.get('cursor')===null;
 });
 const freshPageResponse=freshPageRequest.then(request=>page.waitForResponse(response=>response.request()===request));
 await admin.query("UPDATE agency_custom_fields SET classification='restricted',version=version+1 WHERE agency_id=$1 AND entity_type='client' AND field_key=$2",[ids.agency,data.sharedKey]);
 heldClientRead.release();
 const stalePage=await stalePageResponse;assert.equal(stalePage.status(),200,'the cursor response was authorized before the catalog change');
 const authorizedPage=await json(await freshPageResponse);
 assert.equal(authorizedPage.items.length,25);assert.ok(authorizedPage.nextCursor);
 assert.ok(!authorizedPage.customFieldColumns.some(field=>field.fieldKey===data.sharedKey));
 assert.ok(authorizedPage.items.every(row=>!Object.hasOwn(row.customFields??{},data.sharedKey)));
 await page.waitForFunction(({firstId,label,value})=>{
  const text=document.body.innerText,rows=[...document.querySelectorAll('[data-staff-directory-client]')];
  const loading=[...document.querySelectorAll('[role="status"]')].some(node=>['Consultando…','Loading…'].includes(node.textContent.trim()));
  return !document.querySelector('[aria-busy="true"]')&&!loading&&rows.length===25&&rows[0]?.dataset.staffDirectoryClient===firstId
   &&!text.includes(label)&&!text.includes(value);
 },{firstId:data.ownerRows[0].id,label:data.sharedLabel,value:data.query+'-VISIBLE-'});
 assert.deepEqual(await page.locator('[data-staff-directory-client]').evaluateAll(nodes=>nodes.map(node=>node.dataset.staffDirectoryClient)),
  data.ownerRows.slice(0,25).map(row=>row.id),'an obsolete v2 cursor restarts at page one');
 await page.screenshot({path:path.join(evidence,'directory-retired-field-320-es.png'),fullPage:true});

 const capSnapshot=await(await session.request('/v1/agency/my-capabilities')).json();
 assert.ok(capSnapshot.capabilities.includes('clients.read'));assert.ok(!capSnapshot.capabilities.includes('claims.read'));assert.ok(!capSnapshot.capabilities.includes('clients.write'));
 const recipientCaps=await(await recipientSession.request('/v1/agency/my-capabilities')).json();
 assert.ok(recipientCaps.capabilities.includes('clients.read'));assert.ok(!recipientCaps.capabilities.includes('claims.read'));assert.ok(!recipientCaps.capabilities.includes('clients.write'));
 assert.deepEqual((await snapshot()).rows,baseline,'views and browser navigation do not mutate Client business rows');
 assert.equal(external.length+recipientExternal.length,0);assert.deepEqual([...errors,...recipientErrors],[]);
 assert.equal(events.filter(event=>event.status===429).length,0);
 assert.ok(events.every(event=>['GET','POST','PATCH','DELETE'].includes(event.method)));
 const counts={owner:events.filter(event=>event.membership===session.membershipId).length,recipient:events.filter(event=>event.membership===recipientSession.membershipId).length};
 assert.ok(Object.values(counts).every(count=>count>0&&count<120));
 await writeFile(path.join(evidence,'client-directory-views-verified.json'),JSON.stringify({...servedBuildMetadata(run),query:data.query,
  personalViewId:personalView.id,sharedViewId:published.id,grantId:grant.id,ownerMembershipId:session.membershipId,
  recipientMembershipId:recipientSession.membershipId,ownerVisibleClients:26,recipientVisibleClients:2,
  ownerHasClientsReadOnly:true,ownerPersonalV2:true,sharedRecipientUsesOwnRows:true,ownerOnlyFieldOmitted:true,
  pageTwoReturnedWithFocus:true,pageTwoReturnFocus:focusStyle,retained200RecheckedAs404:true,noStaleClientListReadAfterRevocation:true,
  heldCatalogPageRestartsWithCurrentAllowedProjection:true,
  viewport:{owner:{width:ownerOverflow.viewport,documentWidth:ownerOverflow.documentWidth,locale:'es-ES',horizontalOverflow:ownerOverflow.documentWidth>ownerOverflow.viewport},
   recipient:{width:recipientOverflow.viewport,documentWidth:recipientOverflow.documentWidth,locale:'en-US',horizontalOverflow:recipientOverflow.documentWidth>recipientOverflow.viewport}},
  requests:counts,productionRateLimit:true,
  rateLimit429Responses:0,externalRequests:0,errors,syntheticOnly:true},null,2));
 assert.equal(ownerOverflow.documentWidth<=ownerOverflow.viewport,true,'the 320px Spanish directory has no horizontal overflow');
 assert.equal(recipientOverflow.documentWidth<=recipientOverflow.viewport,true,'the 320px English directory has no horizontal overflow');
});
