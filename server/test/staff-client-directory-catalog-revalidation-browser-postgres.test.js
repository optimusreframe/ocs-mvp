import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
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
async function openDirectory(page,origin){
 await page.goto(origin);await press(page.locator(directoryOpen));
 await page.locator(searchSelector).waitFor();await personal(page,'choose').waitFor();await waitEnabled(page,'personal-view','refresh');
}
async function applyFilters(page,data,{q=data.query,status='active',sort='name_asc'}={}){
 const search=page.locator(searchSelector),statusControl=page.locator(statusSelector),sortControl=page.locator(sortSelector);
 const priorQuery=await search.inputValue(),priorSort=await sortControl.inputValue();
 if(await statusControl.inputValue()!==status){const statusRead=page.waitForResponse(listRead({q:priorQuery,status,sort:priorSort}));await statusControl.selectOption(status);await json(await statusRead);}
 if(await sortControl.inputValue()!==sort){const sortRead=page.waitForResponse(listRead({q:priorQuery,status,sort}));await sortControl.selectOption(sort);await json(await sortRead);}
 await search.fill(q);const pending=page.waitForResponse(listRead({q,status,sort}));await press(search);return json(await pending);
}
async function waitEnabled(page,kind,key){
 await page.waitForFunction(({kind,key})=>{const node=document.querySelector(`[data-${kind}-focus="${key}"]`);return Boolean(node&&!node.disabled);},{kind,key},{timeout:10000});
}
async function waitDirectoryReady(page,{next=false}={}){
 await page.waitForFunction(next=>{
  const controls=['[data-staff-directory-search]','[data-staff-directory-status]','[data-staff-directory-sort]'].map(selector=>document.querySelector(selector));
  const more=document.querySelector('[data-staff-directory-next]');
  const loading=[...document.querySelectorAll('[role="status"]')].some(node=>['Consultando…','Loading…'].includes(node.textContent.trim()));
  return !document.querySelector('[aria-busy="true"]')&&!loading&&controls.every(node=>node&&!node.disabled)&&(!next||more&&!more.disabled);
 },next,{timeout:10000});
}
async function showColumn(page,query,key){
 const field=personal(page,`column-custom:${key}`);await field.check();
 const pending=page.waitForResponse(listRead({q:query,keys:[key]}));await personal(page,'showColumns').click();
 const body=await json(await pending),label=body.customFieldColumns.find(item=>item.fieldKey===key)?.label;
 assert.ok(label);await page.getByRole('columnheader',{name:label,exact:true}).waitFor();return body;
}
async function configureClientReaders(){
 const capabilities=await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read'],version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(capabilities.rowCount,2);
 const policies=await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
 assert.equal(policies.rowCount,2);
}

test('Dedicated Client Directory never renders a page-two value from a held cursor after its custom field is retired',{timeout:180000},async t=>{
 const run=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,locale:'es-ES'});
 const {page,session,origin,holdRead}=run;
 await configureClientReaders();
 const data=await seedStaffClientDirectoryViews({admin,agencyId:ids.agency,ownerActorId:session.principalId,recipientActorId:'71111111-1111-4111-8111-111111111112'});
 await openDirectory(page,origin);
 await applyFilters(page,data);
 const firstProjection=await showColumn(page,data.query,data.sharedKey);
 assert.equal(firstProjection.items.length,25);assert.ok(firstProjection.nextCursor);
 await waitDirectoryReady(page,{next:true});
 const pageTwoValue=data.query+'-VISIBLE-026';
 assert.ok(!await page.locator('body').innerText().then(text=>text.includes(pageTwoValue)));
 const held=holdRead('/v1/clients');
 const staleRequestPromise=page.waitForRequest(request=>{
  if(request.method()!=='GET')return false;const url=new URL(request.url());
  return url.pathname==='/v1/clients'&&url.searchParams.get('q')===data.query&&url.searchParams.get('status')==='active'
   &&url.searchParams.get('sort')==='name_asc'&&url.searchParams.get('cursor')!==null
   &&(url.searchParams.get('customFields')??'').split(',').includes(data.sharedKey);
 });
 await page.locator('[data-staff-directory-next]').click();
 const staleRequest=await staleRequestPromise,staleCursor=new URL(staleRequest.url()).searchParams.get('cursor');assert.ok(staleCursor);
 assert.equal(await held.received,200,'the page-two response is already authorized and held at the browser gateway');
 const staleResponsePromise=page.waitForResponse(response=>response.request()===staleRequest);
 await page.evaluate(markers=>{
  const watch={markers,hits:[],observer:null};
  const inspect=node=>{const value=node.nodeType===Node.TEXT_NODE?node.nodeValue:node.textContent??'';for(const marker of watch.markers)if(value.includes(marker))watch.hits.push(marker);};
  const collect=records=>{for(const record of records){if(record.type==='characterData')inspect(record.target);for(const node of record.addedNodes??[])inspect(node);}};
  watch.observer=new MutationObserver(collect);watch.observer.observe(document.body,{subtree:true,childList:true,characterData:true});window.__directoryCatalogWatch=watch;
 },[pageTwoValue,data.sharedLabel]);
 const pageOneRequestPromise=page.waitForRequest(request=>{
  if(request.method()!=='GET')return false;const url=new URL(request.url());
  return url.pathname==='/v1/clients'&&url.searchParams.get('q')===data.query&&url.searchParams.get('status')==='active'
   &&url.searchParams.get('sort')==='name_asc'&&url.searchParams.get('cursor')===null;
 });
 await admin.query("UPDATE agency_custom_fields SET classification='restricted',version=version+1 WHERE agency_id=$1 AND entity_type='client' AND field_key=$2",[ids.agency,data.sharedKey]);
 held.release();
 const staleResponse=await staleResponsePromise;assert.equal(staleResponse.status(),200);
 const pageOneRequest=await pageOneRequestPromise;
 const pageOneResponse=page.waitForResponse(response=>response.request()===pageOneRequest);
 const authorized=await json(await pageOneResponse);
 assert.equal(authorized.items.length,25);assert.ok(authorized.nextCursor);
 assert.equal(authorized.customFieldColumns.some(field=>field.fieldKey===data.sharedKey),false);
 assert.ok(authorized.items.every(row=>!Object.hasOwn(row.customFields??{},data.sharedKey)));
 await page.waitForFunction(firstId=>{
  const rows=[...document.querySelectorAll('[data-staff-directory-client]')];
  return !document.querySelector('[aria-busy="true"]')&&rows.length===25&&rows[0]?.dataset.staffDirectoryClient===firstId;
 },data.ownerRows[0].id);
 const observation=await page.evaluate(()=>{const watch=window.__directoryCatalogWatch;if(!watch)return{hits:['observer missing']};watch.observer.takeRecords().forEach(record=>{if(record.type==='characterData'){const value=record.target.nodeValue??'';for(const marker of watch.markers)if(value.includes(marker))watch.hits.push(marker);}for(const node of record.addedNodes??[]){const value=node.nodeType===Node.TEXT_NODE?node.nodeValue:node.textContent??'';for(const marker of watch.markers)if(value.includes(marker))watch.hits.push(marker);}});watch.observer.disconnect();return{hits:watch.hits,active:document.activeElement?.getAttribute('data-staff-directory-search')!==null,body:document.body.innerText};});
 assert.deepEqual(observation.hits,[],'no DOM mutation exposes the held page-two value or retired field label');
 assert.ok(!observation.body.includes(pageTwoValue));assert.ok(!observation.body.includes(data.sharedLabel));
 await page.screenshot({path:path.join(evidence,'directory-catalog-retirement-no-stale-dom-320-es.png'),fullPage:true});
 await writeFile(path.join(evidence,'directory-catalog-retirement-no-stale-dom.json'),JSON.stringify({staleCursorCaptured:true,staleResponseStatus:staleResponse.status(),authorizedPageOneStatus:200,pageOneCursor:null,
  forbiddenTransientValues:[pageTwoValue,data.sharedLabel],mutationObserverHits:observation.hits,firstPageRows:authorized.items.map(row=>row.id),
  fieldAbsentFromResponse:!authorized.customFieldColumns.some(field=>field.fieldKey===data.sharedKey),viewport:await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth})),
  ...servedBuildMetadata(run),fixtureSource:'synthetic client-directory rows + local native PostgreSQL 17'},null,2));
 assert.deepEqual(run.errors,[]);assert.deepEqual(run.external,[]);
 assert.equal(run.events.filter(event=>event.status===429).length,0);
 assert.ok(run.events.some(event=>event.status===400),'the stale catalog-bound cursor is rejected after reclassification');
});

