import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createPortalStaffCookieFixture} from './portal-staff-cookie-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const customFieldsRoute='/v1/agency/custom-fields';
const directorySearch='[data-staff-directory-search]';
const directoryOpen='[data-staff-directory-open]';
const personal= (page,key)=>page.locator(`[data-personal-view-focus="${key}"]`);
const press=async locator=>{await locator.focus();await locator.press('Enter');};
const servedBuildMetadata=run=>{
 const testedArtifact=Object.keys(run.hashes).find(name=>/^assets\/staff-entry-client-directory-[^/]+\.js$/.test(name));
 const testedStylesheet=Object.keys(run.hashes).find(name=>/^assets\/staff-[^/]+\.css$/.test(name));
 assert.ok(testedArtifact,'browser served the Client Directory entry asset');assert.ok(testedStylesheet,'browser served Staff stylesheet');
 return{bundle:run.bundle??null,profile:run.profile,testedArtifact,testedArtifactSha256:run.hashes[testedArtifact],
  testedStylesheet,testedStylesheetSha256:run.hashes[testedStylesheet],hashes:run.hashes,runtimeVersion:process.version};
};
const matches=(response,{method='GET',pathname,query={}})=>{
 if(response.request().method()!==method)return false;
 const url=new URL(response.url());return url.pathname===pathname&&Object.entries(query).every(([key,value])=>url.searchParams.get(key)===value);
};
function directoryRead({query,customField=null}){return response=>{
 if(!matches(response,{pathname:'/v1/clients',query:{q:query,status:'all',sort:'name_asc',cursor:null}}))return false;
 return customField===null||(new URL(response.url()).searchParams.get('customFields')??'').split(',').includes(customField);
}}
async function readJson(response,expected=200){
 if(response.status()!==expected)assert.equal(response.status(),expected,await response.text());return response.json();
}
async function waitForAdmin(page,origin){
 await page.goto(origin);await page.locator('[data-staff-custom-fields-admin-open]').waitFor();
 await press(page.locator('[data-staff-custom-fields-admin-open]'));
 await page.locator('.staff-custom-field-admin').waitFor();
 await page.locator('.staff-custom-field-admin [data-staff-custom-field-form], .staff-custom-field-admin .staff-custom-field-empty, .staff-custom-field-admin .staff-custom-field-item').first().waitFor();
}
async function openDirectory(page,origin){
 await page.goto(origin);await page.locator(directoryOpen).waitFor();await page.locator(directoryOpen).click();
 await page.locator(directorySearch).waitFor();await personal(page,'choose').waitFor();
 await page.waitForFunction(()=>{
  const search=document.querySelector('[data-staff-directory-search]');
  const loading=document.querySelector('[aria-busy="true"]');
  return Boolean(search&&!search.disabled&&!loading);
 });
}
async function filterDirectory(page,query){
 const search=page.locator(directorySearch),pending=page.waitForResponse(directoryRead({query}));
 await search.fill(query);await press(search);return readJson(await pending);
}
async function noOverflow(page){
 const measured=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth}));
 assert.equal(measured.viewport,320);assert.equal(measured.documentWidth,320);assert.equal(measured.bodyWidth,320);return measured;
}

 test('Admin edits a Client field and the new Directory projects its allowed label and rows by role',{timeout:180000},async t=>{
  const run=await createStaffBrowserFixture(t,evidence,{useProductionRateLimit:true,locale:'es-ES'});
  const {page,session,origin,fixture,events,errors,external}=run;
  const upstream='http://127.0.0.1:'+fixture.app.server.address().port;
  const adminSession=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream,publicOrigin:origin,role:'agency_admin'});
  const assistantSession=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream,publicOrigin:origin,role:'assistant'});
  const assistantContext=await page.context().browser().newContext({ignoreHTTPSErrors:true,locale:'en-US',viewport:{width:320,height:900}});
  const assistantPage=await assistantContext.newPage();assistantPage.setDefaultTimeout(7500);
  const assistantErrors=[],assistantExternal=[];
  assistantPage.on('pageerror',error=>assistantErrors.push(error.message));
  await assistantContext.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();
   assistantExternal.push(url.origin);return route.abort();
  });
  await assistantSession.installBrowserSession(assistantContext);
  t.after(async()=>{await assistantContext.close();await adminSession.close();await assistantSession.close();});

  const capability=await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['clients.read']::text[],version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
  assert.equal(capability.rowCount,2);
  const policy=await admin.query("UPDATE agency_access_policies SET client_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role=ANY($2::text[])",[ids.agency,['adjuster','assistant']]);
  assert.equal(policy.rowCount,2);

  await adminSession.installBrowserSession(page.context());
  await waitForAdmin(page,origin);
  const clientCatalog=page.waitForResponse(response=>matches(response,{pathname:customFieldsRoute,query:{entityType:'client'}}));
  await page.locator('.staff-custom-field-admin select[name="entity"]').selectOption('client');
  await readJson(await clientCatalog);
  const fieldKey='admin_client_projection_'+randomUUID().replaceAll('-','').slice(0,10);
  const labelBefore='Admin client field before edit '+fieldKey;
  const labelAfter='Adjuster-visible client field '+fieldKey;
  await page.getByRole('button',{name:'＋ Nuevo campo',exact:true}).click();
  const form=page.locator('.staff-custom-field-admin [data-staff-custom-field-form]');await form.waitFor();
  await form.locator('[name="entityType"]').selectOption('client');
  await form.locator('[name="fieldKey"]').fill(fieldKey);
  await form.locator('[name="label"]').fill(labelBefore);
  await form.locator('[name="fieldType"]').selectOption('text');
  const createRead=page.waitForResponse(response=>matches(response,{method:'POST',pathname:customFieldsRoute}));
  await form.getByRole('button',{name:'Crear campo',exact:true}).click();
  const created=await readJson(await createRead,201);
  assert.equal(created.entityType,'client');assert.equal(created.fieldKey,fieldKey);assert.equal(created.label,labelBefore);assert.equal(created.version,1);

  const item=page.locator('.staff-custom-field-item').filter({hasText:fieldKey});
  await item.getByRole('button',{name:'Editar',exact:true}).click();
  const editForm=page.locator('.staff-custom-field-admin [data-staff-custom-field-form]');
  await editForm.locator('[name="label"]').fill(labelAfter);
  await editForm.locator('[name="readRoles"][value="assistant"]').uncheck();
  await editForm.locator('[name="readRoles"][value="accounting"]').uncheck();
  for(const role of ['adjuster','assistant','accounting'])await editForm.locator(`[name="writeRoles"][value="${role}"]`).uncheck();
  const updateRead=page.waitForResponse(response=>matches(response,{method:'PATCH',pathname:customFieldsRoute+'/'+created.id}));
  await editForm.getByRole('button',{name:'Guardar cambios',exact:true}).click();
  const updated=await readJson(await updateRead);
  assert.equal(updated.id,created.id);assert.equal(updated.entityType,'client');assert.equal(updated.label,labelAfter);assert.equal(updated.version,2);
  assert.deepEqual(updated.readRoles,['adjuster']);assert.deepEqual(updated.writeRoles,[]);
  await item.getByText(labelAfter,{exact:true}).waitFor();
  const definition=(await admin.query('SELECT id,entity_type,field_key,label,version,classification,read_roles,write_roles,status FROM agency_custom_fields WHERE agency_id=$1 AND id=$2',[ids.agency,created.id])).rows[0];
  assert.deepEqual(definition,{id:created.id,entity_type:'client',field_key:fieldKey,label:labelAfter,version:2,classification:'internal',read_roles:['adjuster'],write_roles:[],status:'active'});
  await page.screenshot({path:path.join(evidence,'client-field-edited-in-admin-es-320.png'),fullPage:true});

  const suffix=randomUUID().replaceAll('-','').slice(0,10).toUpperCase(),query='T8CLIENT-'+suffix;
  const allowedRows=[
   {id:randomUUID(),displayName:query+'-ADJUSTER-001',value:query+'-ADJUSTER-VALUE-001',principalId:session.principalId},
   {id:randomUUID(),displayName:query+'-ADJUSTER-002',value:query+'-ADJUSTER-VALUE-002',principalId:session.principalId},
  ];
  const assistantRows=[{id:randomUUID(),displayName:query+'-ASSISTANT-001',value:query+'-ASSISTANT-PRIVATE-001',principalId:assistantSession.principalId}];
  for(const row of [...allowedRows,...assistantRows]){
   await admin.query(`INSERT INTO clients(id,agency_id,display_name,status,created_by,custom_values,created_at)
    VALUES($1,$2,$3,'active',$4,$5::jsonb,now())`,[row.id,ids.agency,row.displayName,row.principalId,JSON.stringify({[fieldKey]:row.value})]);
  }
  const allClientIds=[...allowedRows,...assistantRows].map(row=>row.id);
  const clientSnapshot=async()=> (await admin.query('SELECT id,display_name,status,version,custom_values FROM clients WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id',[ids.agency,allClientIds])).rows;
  const clientRowsBefore=await clientSnapshot();

  await session.installBrowserSession(page.context());
  await openDirectory(page,origin);
  assert.equal(await page.locator('[data-staff-custom-fields-admin-open]').count(),0,'adjuster can open the Directory but not Admin field management');
  const adjusterInitial=await filterDirectory(page,query);
  assert.deepEqual(adjusterInitial.items.map(row=>row.id).sort(),allowedRows.map(row=>row.id).sort(),'adjuster sees only rows in their assigned-or-created scope');
  assert.ok(adjusterInitial.customFieldColumns.some(field=>field.fieldKey===fieldKey&&field.label===labelAfter),'Directory uses the edited Admin label for the authorized role');
  assert.ok(!adjusterInitial.items.some(row=>assistantRows.some(other=>other.id===row.id)));
  await personal(page,`column-custom:${fieldKey}`).waitFor();
  await personal(page,`column-custom:${fieldKey}`).check();
  const adjusterProjectionRead=page.waitForResponse(directoryRead({query,customField:fieldKey}));
  await personal(page,'showColumns').click();
  const adjusterProjection=await readJson(await adjusterProjectionRead);
  assert.equal(adjusterProjection.items.length,2);
  assert.ok(adjusterProjection.customFieldColumns.some(field=>field.fieldKey===fieldKey&&field.label===labelAfter));
  assert.deepEqual(adjusterProjection.items.map(row=>row.id).sort(),allowedRows.map(row=>row.id).sort());
  assert.deepEqual(adjusterProjection.items.map(row=>row.customFields[fieldKey]).sort(),allowedRows.map(row=>row.value).sort());
  await page.getByRole('columnheader',{name:labelAfter,exact:true}).waitFor();
  const adjusterText=await page.locator('body').innerText();
  assert.ok(adjusterText.includes(labelAfter));assert.ok(allowedRows.every(row=>adjusterText.includes(row.value)));
  assert.ok(!adjusterText.includes(labelBefore));assert.ok(!adjusterText.includes(assistantRows[0].displayName));assert.ok(!adjusterText.includes(assistantRows[0].value));
  const adjusterLayout=await noOverflow(page);
  await page.screenshot({path:path.join(evidence,'client-directory-adjuster-projection-es-320.png'),fullPage:true});

  await assistantPage.goto(origin);await assistantPage.locator(directoryOpen).waitFor();await assistantPage.locator(directoryOpen).click();
  await assistantPage.locator(directorySearch).waitFor();
  const assistantInitialRead=assistantPage.waitForResponse(directoryRead({query}));
  await assistantPage.locator(directorySearch).fill(query);await press(assistantPage.locator(directorySearch));
  const assistantInitial=await readJson(await assistantInitialRead);
  assert.deepEqual(assistantInitial.items.map(row=>row.id),[assistantRows[0].id],'assistant retains its permitted row without seeing the adjuster-owned rows');
  assert.ok(!assistantInitial.customFieldColumns.some(field=>field.fieldKey===fieldKey),'the edited definition is not projected to a role outside readRoles');
  assert.equal(await personal(assistantPage,`column-custom:${fieldKey}`).count(),0);
  const assistantText=await assistantPage.locator('body').innerText();
  assert.ok(!assistantText.includes(labelAfter));assert.ok(!assistantText.includes(labelBefore));
  assert.ok(!assistantText.includes(assistantRows[0].value));assert.ok(!assistantText.includes(allowedRows[0].value));
  const assistantLayout=await noOverflow(assistantPage);
  await assistantPage.screenshot({path:path.join(evidence,'client-directory-assistant-field-redacted-en-320.png'),fullPage:true});

  assert.deepEqual(await clientSnapshot(),clientRowsBefore,'editing the field and reading the Directory leave client rows and values intact');
  assert.equal(events.filter(event=>event.status===429).length,0);
  assert.equal(events.some(event=>event.path.includes('/backfills')||event.path.includes('/v1/claims')),false,'this composition read performs no claim backfill or Claim workflow');
  assert.equal(external.length+assistantExternal.length,0);assert.deepEqual([...errors,...assistantErrors],[]);
  assert.ok(events.every(event=>['GET','POST','PATCH','DELETE'].includes(event.method)));
  const metrics={admin:events.filter(event=>event.membership===adminSession.membershipId).length,
   adjuster:events.filter(event=>event.membership===session.membershipId).length,
   assistant:events.filter(event=>event.membership===assistantSession.membershipId).length};
  assert.ok(Object.values(metrics).every(count=>count>0&&count<100));
  await writeFile(path.join(evidence,'client-admin-field-directory-projection-verified.json'),JSON.stringify({
   ...servedBuildMetadata(run),fieldId:created.id,fieldKey,fieldVersionBefore:created.version,fieldVersionAfter:updated.version,
   entityType:'client',labelBefore,labelAfter,readRolesAfter:updated.readRoles,writeRolesAfter:updated.writeRoles,
   adjusterRowsVisible:adjusterProjection.items.map(row=>row.id),assistantRowsVisible:assistantInitial.items.map(row=>row.id),
   fieldVisibleToAdjuster:adjusterProjection.customFieldColumns.some(field=>field.fieldKey===fieldKey&&field.label===labelAfter),
   fieldHiddenFromAssistant:!assistantInitial.customFieldColumns.some(field=>field.fieldKey===fieldKey),clientRowsUnchanged:true,
   noClaimBackfill:true,viewport:{adjuster:adjusterLayout,assistant:assistantLayout},events:metrics,productionRateLimit:true,
   rateLimit429Responses:0,externalRequests:0,errors:[...errors,...assistantErrors],syntheticOnly:true,
  },null,2));
 });
