import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {admin} from './staff-shared-view-api-fixture.js';
import {portalPostgresIds as ids} from './portal-production-postgres-fixture.js';
import {createStaffBrowserFixture} from './staff-dedicated-browser-fixture.js';
import {portalSessionForHolder,portalBrowser} from './staff-holder-removal-portal-fixture.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';

const evidence=apiTestEvidenceDirectory(import.meta.url);
const other='d2315000-0000-4000-8000-000000000004';

test('Portal reconciles a received creation receipt with fresh scope after a transient post-commit proof failure',{timeout:120000},async t=>{
  const {page:staffPage,origin,fixture,holdResponse,errors,external,session:staff,bundle}=await createStaffBrowserFixture(t,evidence);
  const former=await portalSessionForHolder({admin,agencyId:ids.agency,holderId:ids.holder,app:fixture.app,origin});
  const {page,wire,context,hashes,portalBundle}=await portalBrowser(t,{staffPage,origin,session:former,errors,external});
  const title='Synthetic receipt '+randomUUID(),body='Private receipt body '+randomUUID();
  const pathFor=(id,part)=>'/v1/portal/claims/'+id+'/'+part;
  const createPath=pathFor(ids.claim,'requests'),scope=pathFor(ids.claim,'scope');
  const otherTitle='Synthetic refused '+randomUUID(),otherNumber='SYN-PORTAL-RETRY-B',number='SYN-PORTAL-RETRY-A';
  await admin.query('UPDATE claims SET claim_number=CASE WHEN id=$2 THEN $4 ELSE $5 END WHERE agency_id=$1 AND id IN($2,$3)',[ids.agency,ids.claim,other,number,otherNumber]);
  const extra=randomUUID();
  await admin.query("INSERT INTO policyholders(id,agency_id,client_id,display_name,status)VALUES($1,$2,$3,'Synthetic remaining holder','active')",[extra,ids.agency,ids.client]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id)VALUES($1,$2,$3)',[ids.agency,other,extra]);
  const count=async id=>(await admin.query("SELECT count(*)::integer AS n FROM portal_requests WHERE agency_id=$1 AND claim_id=$2 AND title=$3",[ids.agency,id,id===ids.claim?title:otherTitle])).rows[0].n;
  const posts=id=>wire.filter(r=>r.method==='POST'&&r.path===pathFor(id,'requests'));
  let fault=null;const faults=[];
  await page.route(origin+'/v1/portal/claims/*/scope',async route=>{
    const url=new URL(route.request().url());if(fault===url.pathname){fault=null;faults.push(url.pathname);return route.fulfill({status:503,contentType:'application/problem+json',body:JSON.stringify({status:503,title:'Synthetic scope service unavailable'})});}
    return route.continue();
  });
  const card=name=>page.locator('article').filter({has:page.getByRole('heading',{name,exact:true})});
  const panel=page.locator('[data-portal-claim-workspace]');
  async function open(name){await card(name).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();await panel.waitFor();await panel.getByText('Cargando…',{exact:true}).first().waitFor({state:'hidden'});}
  async function fill(subject,message){await panel.getByLabel('Categoría',{exact:true}).selectOption('general');await panel.getByLabel('Asunto',{exact:true}).fill(subject);await panel.getByLabel('Descripción',{exact:true}).fill(message);}
  const submit=()=>panel.getByRole('button',{name:'Enviar solicitud',exact:true}).click();
  const recover=()=>page.getByRole('button',{name:'Reintentar',exact:true});
  const scopeResponse=path=>page.waitForResponse(r=>new URL(r.url()).pathname===path);
  await page.goto(origin+'/#portal');await open(number);await fill(title,body);
  const held=holdResponse(createPath,'POST'),receipt=page.waitForResponse(r=>new URL(r.url()).pathname===createPath&&r.request().method()==='POST');
  await submit();assert.equal(await held.received,201);assert.equal(await count(ids.claim),1);
  const postproof=scopeResponse(scope);fault=scope;held.release();
  const response=await receipt;assert.equal(response.status(),201);const created=await response.json();assert.equal(created.title,title);
  assert.equal((await postproof).status(),503);await recover().waitFor();
  const redacted=await page.evaluate(()=>({screen:document.body.innerText,fields:[...document.querySelectorAll('input,textarea')].map(e=>e.value)}));
  for(const privateString of [title,body,number,otherNumber,'Synthetic precondition request','Bienvenida sintética PG'])assert.ok(!JSON.stringify(redacted).includes(privateString));
  assert.equal(await page.locator('[name=claimNumber]').count(),0);assert.equal(await panel.count(),0);
  assert.ok(await former.stillInstalled(context));assert.equal((await former.read('/v1/auth/portal/session')).statusCode,200);
  assert.equal(posts(ids.claim).length,1);
  const offset=wire.length,renewed=scopeResponse(scope);await recover().click();assert.equal((await renewed).status(),200);
  await open(number);await panel.getByText('Solicitud registrada. La agencia la revisará.',{exact:true}).waitFor();
  assert.equal(await panel.getByRole('button',{name:'Enviar solicitud',exact:true}).count(),0);
  await page.getByText(title,{exact:true}).waitFor();assert.ok(wire.slice(offset).every(e=>e.method==='GET'));
  assert.equal(await count(ids.claim),1);assert.equal(posts(ids.claim).length,1);
  const audits=await admin.query("SELECT actor_id FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='portal_request.created'",[ids.agency,created.id]);assert.equal(audits.rowCount,1);
  await page.reload();await open(otherNumber);await fill(otherTitle,'Private unsubmitted message');
  const secondScope=pathFor(other,'scope'),preflight=scopeResponse(secondScope);fault=secondScope;await submit();assert.equal((await preflight).status(),503);await recover().waitFor();
  assert.equal(posts(other).length,0);assert.ok(!(await page.locator('body').innerText()).includes(otherTitle));
  await recover().click();await card(otherNumber).waitFor();
  const revokeId='/v1/claims/'+other,prior=await staff.request(revokeId);assert.equal(prior.status,200);
  const membership=await prior.json();assert.ok(membership.policyholderIds.includes(ids.holder));
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read','claims.write'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  const revoked=await staff.request(revokeId,{method:'PATCH',headers:{'content-type':'application/json','idempotency-key':randomUUID(),'if-match':'"'+membership.version+'"'},body:JSON.stringify({policyholderIds:[extra]})});
  assert.equal(revoked.status,200);
  const denial=scopeResponse(secondScope);await card(otherNumber).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();assert.equal((await denial).status(),404);
  await card(otherNumber).waitFor({state:'detached'});await card(number).waitFor();
  assert.equal(await page.locator('[data-portal-claim-request]').count(),0);assert.equal(posts(other).length,0);assert.equal(await count(other),0);
  assert.equal(await count(ids.claim),1);assert.deepEqual(faults,[scope,secondScope]);assert.ok(await former.stillInstalled(context));
  assert.equal(wire.some(r=>r.path==='/v1/auth/portal/logout'),false);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.equal(fixture.providerCalls,0);
  await writeFile(path.join(evidence,'portal-request-recovery-verified.json'),JSON.stringify({bundle,portalBundle,hashes,viewport:320,
    creation:201,postCommitProof:503,recoveredProof:200,privateDraftAndPriorRowsHidden:true,recoveredWithReadsOnly:true,portalCreationPosts:1,
    requestsPersisted:1,requestCreatedAudits:1,preSubmitRevocation:404,deniedRequestPosts:0,deniedRequestsPersisted:0,
    originalSessionStillActive:true,logoutRequests:0,providerCalls:0},null,2));
});
