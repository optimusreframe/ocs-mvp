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
const workflowStages=[
  {key:'initial_inspection',label:'Initial inspection'},
  {key:'desk_review',label:'Desk review'},
  {key:'awaiting_report',label:'Awaiting report'},
];
const workflowTransitions=[{key:'advance_review',from:'initial_inspection',to:'desk_review'}];
const nextWorkflowStages='initial_inspection|Initial inspection\ndesk_review|Desk review\nawaiting_report|Awaiting report';
const nextWorkflowTransitions='advance_review|initial_inspection|desk_review\nrequire_estimate|initial_inspection|awaiting_report|estimate';

test('Staff publishes a reviewed Workflow Studio proposal, keeps Claim A pinned, and applies the new version to Claim B from Portfolio',{timeout:420000},async t=>{
  const {page,origin,session,fixture,events,errors,external,bundle,hashes,holdWrite}=await createStaffBrowserFixture(t,evidence,{locale:'es-ES'});
  const capabilities=['clients.read','claims.read','claims.write','workflows.manage','workflows.publish'];
  await admin.query("UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role='adjuster'",[capabilities,ids.agency]);
  await admin.query("UPDATE agency_access_policies SET client_scope='agency_wide',claim_scope='agency_wide',version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);

  const latest=Number((await admin.query("SELECT COALESCE(max(version),0)::int version FROM claim_workflows WHERE agency_id=$1 AND status='published'",[ids.agency])).rows[0].version);
  const pinnedVersion=latest+1,workflowId=randomUUID(),claimNumber='SYN-WF-A-'+randomUUID().slice(0,8);
  await admin.query(`INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)
    VALUES($1,$2,$3,'published','initial_inspection',$4::jsonb,$5::jsonb)`,
    [workflowId,ids.agency,pinnedVersion,JSON.stringify(workflowStages),JSON.stringify(workflowTransitions)]);
  const originalLinks=(await admin.query('SELECT property_id,policy_id FROM claims WHERE agency_id=$1 AND id=$2',[ids.agency,ids.claim])).rows[0];
  assert.ok(originalLinks?.property_id&&originalLinks?.policy_id);
  await admin.query(`UPDATE clients SET created_by=$1 WHERE agency_id=$2 AND id=$3`,[session.principalId,ids.agency,ids.client]);
  await admin.query(`UPDATE claims SET workflow_id=$3,workflow_version=$4,stage='initial_inspection',claim_number=$5,
      created_by=$6,assignee_membership_id=$7 WHERE agency_id=$1 AND id=$2`,
    [ids.agency,ids.claim,workflowId,pinnedVersion,claimNumber,session.principalId,session.membershipId]);
  const claimFact=async id=>(await admin.query(`SELECT id,stage,status,version,workflow_id,workflow_version
    FROM claims WHERE agency_id=$1 AND id=$2`,[ids.agency,id])).rows[0];
  const audit=async(type,id)=>(await admin.query(`SELECT actor_id,event_type,object_id,changes FROM audit_events
    WHERE agency_id=$1 AND event_type=$2 AND object_id=$3 ORDER BY occurred_at,id`,[ids.agency,type,id])).rows;
  const aBefore=await claimFact(ids.claim);
  assert.deepEqual(aBefore,{id:ids.claim,stage:'initial_inspection',status:'open',version:aBefore.version,workflow_id:workflowId,workflow_version:pinnedVersion});

  const press=async locator=>{await locator.focus();await locator.press('Enter');};
  const button=name=>page.getByRole('button',{name,exact:true});
  async function assertPortfolioReturnFocus(claimId){
    const target=page.locator('[data-staff-claim-open="'+claimId+'"]');
    await target.waitFor({state:'visible'});
    await page.waitForFunction(id=>document.activeElement?.dataset.staffClaimOpen===id,claimId);
    const focused=await target.evaluate(element=>({active:element===document.activeElement,tag:element.tagName,
      name:element.innerText.trim(),focusVisible:element.matches(':focus-visible')}));
    assert.deepEqual(focused,{active:true,tag:'BUTTON',name:'Abrir resumen',focusVisible:true});
    const accessibleNameMatches=await button('Abrir resumen').evaluateAll((elements,id)=>elements.some(element=>element.dataset.staffClaimOpen===id),claimId);
    assert.equal(accessibleNameMatches,true,'the exact restored row button is exposed with the accessible name “Abrir resumen”');
    return {claimId,tag:focused.tag,accessibleName:focused.name,focusVisible:focused.focusVisible};
  }
  const studioOpen=page.locator('[data-staff-workflow-studio-open]');
  const draftName='T2506 Synthetic Cartera workflow '+randomUUID().slice(0,8);
  await page.goto(origin);
  await press(studioOpen);
  const studio=page.locator('[data-staff-workflow-studio]');
  await studio.waitFor();
  await press(studio.locator('[data-workflow-focus-key="write-create"]'));
  await studio.locator('input[name="name"]').fill(draftName);
  await studio.locator('input[name="initialStage"]').fill('initial_inspection');
  await studio.locator('textarea[name="stagesText"]').fill(nextWorkflowStages);
  await studio.locator('textarea[name="transitionsText"]').fill(nextWorkflowTransitions);
  await press(studio.locator('[data-workflow-focus-key="write-review"]'));
  await button('Confirmar y guardar borrador').waitFor();
  await page.screenshot({path:path.join(evidence,'studio-draft-review-320.png'),fullPage:true});
  const draftCreateResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/v1/agency/workflow-drafts');
  await press(button('Confirmar y guardar borrador'));
  assert.equal((await draftCreateResponse).status(),201);
  await page.getByText(draftName,{exact:true}).waitFor();
  const draft=(await admin.query(`SELECT id,status,version FROM agency_workflow_drafts WHERE agency_id=$1 AND name=$2`,[ids.agency,draftName])).rows[0];
  assert.deepEqual(draft,{id:draft.id,status:'draft',version:1});
  assert.equal((await audit('agency.workflow_draft.created',draft.id)).length,1);
  const draftCard=studio.locator('[data-workflow-draft-id="'+draft.id+'"]');

  const manager=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,
    upstream:'http://127.0.0.1:'+fixture.app.server.address().port,publicOrigin:origin,role:'assistant'});
  const managerContext=await page.context().browser().newContext({ignoreHTTPSErrors:true,locale:'es-ES',viewport:{width:320,height:900}});
  t.after(async()=>{await managerContext.close();await manager.close();});
  await managerContext.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();
    external.push(url.origin);return route.abort();
  });
  const managerPage=await managerContext.newPage();
  managerPage.setDefaultTimeout(7500);managerPage.on('pageerror',error=>errors.push(error.message));
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['workflows.manage']::text[],version=version+1 WHERE agency_id=$1 AND role='assistant'",[ids.agency]);
  await manager.installBrowserSession(managerContext);
  await managerPage.goto(origin);
  const managerStudioOpen=managerPage.locator('[data-staff-workflow-studio-open]');
  await managerStudioOpen.waitFor();
  assert.equal(await managerPage.locator('[data-staff-portfolio-open]').count(),1);
  await press(managerStudioOpen);
  const managerStudio=managerPage.locator('[data-staff-workflow-studio]');
  await managerStudio.waitFor();
  const managerDraft=managerStudio.locator('[data-workflow-draft-id="'+draft.id+'"]');
  await press(managerDraft.getByRole('button',{name:'Ver configuración',exact:true}));
  const managerPreviewResponse=managerPage.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/v1/agency/workflow-drafts/'+draft.id+'/preview');
  await press(managerPage.getByRole('button',{name:'Validar conectividad',exact:true}));
  const managerPreview=await managerPreviewResponse;
  assert.equal(managerPreview.status(),200);
  assert.equal((await managerPreview.json()).publishAuthorized,false);
  assert.equal(await managerPage.getByRole('button',{name:'Publicar propuesta',exact:true}).count(),0);
  await press(managerPage.locator('[data-staff-workflow-studio-back]'));
  await managerPage.locator('[data-staff-portfolio-open]').waitFor();
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['workflows.publish']::text[],version=version+1 WHERE agency_id=$1 AND role='assistant'",[ids.agency]);
  await managerPage.reload();
  await managerPage.locator('[data-staff-portfolio-open]').waitFor();
  assert.equal(await managerPage.locator('[data-staff-portfolio-open]').count(),1);
  assert.equal(await managerPage.locator('[data-staff-workflow-studio-open]').count(),0);
  assert.equal((await manager.request('/v1/agency/workflow-drafts')).status,403);
  await managerContext.close();

  await press(draftCard.getByRole('button',{name:'Ver configuración',exact:true}));
  await press(button('Validar conectividad'));
  await page.getByText('Todas las fases son alcanzables. Esta vista previa no activa el workflow.',{exact:true}).waitFor();
  assert.equal((await claimFact(ids.claim)).workflow_version,pinnedVersion);
  assert.equal((await admin.query('SELECT count(*)::int n FROM claim_workflows WHERE agency_id=$1 AND id=$2',[ids.agency,workflowId])).rows[0].n,1);
  await press(button('Publicar propuesta'));
  await press(button('Revisar cambios'));
  await button('Confirmar publicación').waitFor();
  assert.equal(events.filter(event=>event.method==='POST'&&event.path.startsWith('/v1/agency/workflow-drafts/')&&event.path.endsWith('/publish')).length,0);
  await page.screenshot({path:path.join(evidence,'studio-publication-review-320.png'),fullPage:true});
  const publishPath='/v1/agency/workflow-drafts/'+draft.id+'/publish';
  const lostAck=holdWrite(publishPath);
  const confirm=press(button('Confirmar publicación'));
  assert.equal(await lostAck,201);
  await page.reload();
  await studioOpen.waitFor();
  await press(studioOpen);
  await studio.locator('[data-workflow-focus-key="write-lookup"]').waitFor();
  const ackResponse=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname==='/v1/agency/workflow-publication-write-intent');
  await press(studio.locator('[data-workflow-focus-key="write-lookup"]'));
  const ack=await ackResponse;
  assert.equal(ack.status(),200);
  const receipt=await ack.json();
  assert.deepEqual({kind:receipt.kind,state:receipt.state,targetId:receipt.targetId,version:receipt.version,workflowId:receipt.workflowId,workflowVersion:receipt.workflowVersion},
    {kind:'publish',state:'committed',targetId:draft.id,version:1,workflowId,workflowVersion:pinnedVersion+1});
  await button('Consultar resultado pendiente').waitFor({state:'detached'});
  await draftCard.waitFor();
  await page.waitForFunction(()=>{
    const root=document.querySelector('[data-staff-workflow-studio]');
    return root&&root.querySelectorAll('[aria-busy="true"]').length===0&&!root.textContent.includes('Consultando…');
  });
  assert.equal(await studio.getByText('Consultando…',{exact:true}).count(),0,'the recovered receipt view is stable before capture');
  const recoveredWriteBusy=await studio.locator('.staff-workflow-write').getAttribute('aria-busy');
  assert.equal(recoveredWriteBusy,'false');
  assert.match(await draftCard.innerText(),/Publicado · Versión 2/);
  await confirm.catch(()=>{});
  const publicationPosts=events.filter(event=>event.method==='POST'&&event.path===publishPath);
  const receiptGets=events.filter(event=>event.method==='GET'&&event.path==='/v1/agency/workflow-publication-write-intent');
  assert.deepEqual(publicationPosts.map(event=>event.status),[201]);
  assert.deepEqual(receiptGets.map(event=>event.status),[200]);
  assert.equal(events.filter(event=>event.method==='POST'&&event.path===publishPath).length,1);
  await page.screenshot({path:path.join(evidence,'studio-publication-recovered-320.png'),fullPage:true});

  const versionRows=(await admin.query(`SELECT version,status,initial_stage,transitions FROM claim_workflows
    WHERE agency_id=$1 AND id=$2 ORDER BY version`,[ids.agency,workflowId])).rows;
  assert.deepEqual(versionRows.map(row=>row.version),[pinnedVersion,pinnedVersion+1]);
  assert.deepEqual(versionRows.map(row=>row.status),['published','published']);
  const history=[];let cursor=null;
  do{
    const query=new URLSearchParams({limit:'100'});if(cursor)query.set('cursor',cursor);
    const historyResponse=await session.request('/v1/agency/workflow-versions?'+query);
    assert.equal(historyResponse.status,200);
    const page=await historyResponse.json();history.push(...page.items);cursor=page.nextCursor;
  }while(cursor);
  const currentVersions=history.filter(row=>row.isCurrent);
  assert.deepEqual((await claimFact(ids.claim)),aBefore);
  assert.equal((await audit('agency.workflow_draft.published',draft.id)).length,1);
  assert.equal((await admin.query(`SELECT count(*)::int n FROM workflow_activation_write_intents
    WHERE agency_id=$1 AND actor_id=$2 AND kind='publish' AND target_id=$3 AND state='committed'`,[ids.agency,session.principalId,draft.id])).rows[0].n,1);

  await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'workflows.publish'),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await page.reload();
  await studioOpen.waitFor();
  await press(studioOpen);
  await studio.waitFor();
  const manageOnlyCard=studio.locator('[data-workflow-draft-id="'+draft.id+'"]');
  await press(manageOnlyCard.getByRole('button',{name:'Ver configuración',exact:true}));
  const managePreviewResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/v1/agency/workflow-drafts/'+draft.id+'/preview');
  await press(button('Validar conectividad'));
  const managePreview=await managePreviewResponse;
  assert.equal(managePreview.status(),200);
  assert.equal((await managePreview.json()).publishAuthorized,false);
  await page.getByText('Todas las fases son alcanzables. Esta vista previa no activa el workflow.',{exact:true}).waitFor();
  assert.equal(await button('Publicar propuesta').count(),0);
  assert.equal(await studio.locator('[data-workflow-focus-key^="write-rollback:"]').count(),0);
  assert.equal(events.filter(event=>event.method==='POST'&&event.path===publishPath).length,1);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(array_remove(capabilities,'workflows.manage'),'workflows.publish'),version=version+1 WHERE agency_id=$1 AND role='adjuster'",[ids.agency]);
  await page.reload();
  await page.locator('[data-staff-portfolio-open]').waitFor();
  assert.equal(await studioOpen.count(),0,'Workflow Studio entry is removed after both grants are withdrawn.');
  assert.equal((await session.request('/v1/agency/workflow-drafts')).status,403);
  await page.locator('[data-staff-portfolio-open]').waitFor();
  await press(page.locator('[data-staff-portfolio-open]'));
  const portfolioSearchQuery='Synthetic Client A',search=page.locator('input[type="search"][name="q"]');
  await search.fill(portfolioSearchQuery);
  const portfolioRead=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname==='/v1/claims'&&new URL(response.url()).searchParams.get('q')===portfolioSearchQuery);
  await press(button('Buscar'));
  const portfolioSearchResponse=await portfolioRead;
  assert.equal(portfolioSearchResponse.status(),200);
  assert.equal(new URL(portfolioSearchResponse.url()).searchParams.get('q'),portfolioSearchQuery);
  await page.locator('[data-staff-claim-open="'+ids.claim+'"]').waitFor();
  await press(page.locator('[data-staff-claim-open="'+ids.claim+'"]'));
  const claimSummary=page.locator('[data-staff-claim-summary="'+ids.claim+'"]');
  await claimSummary.waitFor();
  const claimSummaryMeasure=()=>claimSummary.evaluate(element=>({
    columns:getComputedStyle(element).gridTemplateColumns.split(/\s+/).length,
    cells:[...element.children].map(cell=>({label:cell.tagName==='DT',text:cell.textContent,width:cell.clientWidth,scrollWidth:cell.scrollWidth})),
    fits:element.scrollWidth<=element.clientWidth,
  }));
  const claimSummary320=await claimSummaryMeasure();
  assert.equal(claimSummary320.columns,1);
  assert.equal(claimSummary320.fits,true);
  assert.ok(claimSummary320.cells.every(cell=>cell.scrollWidth<=cell.width));
  await page.screenshot({path:path.join(evidence,'claim-a-summary-320.png'),fullPage:true});
  await page.setViewportSize({width:1280,height:900});
  const claimSummaryDesktop=await claimSummaryMeasure();
  assert.equal(claimSummaryDesktop.columns,2);
  assert.equal(claimSummaryDesktop.fits,true);
  assert.ok(claimSummaryDesktop.cells.every(cell=>cell.scrollWidth<=cell.width));
  await page.screenshot({path:path.join(evidence,'claim-a-summary-desktop.png'),fullPage:true});
  await page.setViewportSize({width:320,height:900});
  await press(page.locator('[data-staff-workflow-open]'));
  const claimWorkflow=page.locator('[data-staff-claim-workflow]');
  await claimWorkflow.waitFor();
  await page.waitForFunction(()=>{
    const root=document.querySelector('[data-staff-claim-workflow]');
    return root?.getAttribute('aria-busy')==='false'&&document.activeElement===root.querySelector('[data-staff-workflow-heading]');
  });
  const workflowHeadingFocus=await page.locator('[data-staff-workflow-heading]').evaluate(element=>({
    active:element===document.activeElement,visible:element.matches(':focus-visible'),
    outlineStyle:getComputedStyle(element).outlineStyle,outlineWidth:getComputedStyle(element).outlineWidth,
  }));
  assert.deepEqual(workflowHeadingFocus,{active:true,visible:true,outlineStyle:'solid',outlineWidth:'3px'});
  assert.equal(await claimWorkflow.locator('[data-staff-workflow-heading]').innerText(),'Flujo del expediente');
  await page.getByText('Flujo fijado '+workflowId+' · Versión '+pinnedVersion,{exact:true}).waitFor();
  assert.deepEqual(await claimFact(ids.claim),aBefore);
  await press(page.locator('[data-staff-claim-back-portfolio]'));
  await page.locator('[data-staff-claim-open="'+ids.claim+'"]').waitFor();
  assert.equal(await search.inputValue(),'Synthetic Client A');
  const claimAFocus=await assertPortfolioReturnFocus(ids.claim);

  await press(page.locator('[data-staff-manual-claim-open]'));
  const clientSearch=page.locator('[data-staff-claim-client-search] input[name="q"]');
  await clientSearch.fill('Synthetic Client A');
  const clientsRead=page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname==='/v1/clients');
  await press(page.locator('[data-staff-claim-client-search] button[type="submit"]'));
  assert.equal((await clientsRead).status(),200);
  await press(page.locator('[data-staff-claim-client="'+ids.client+'"]'));
  const claimForm=page.locator('[data-client-asset-form="claim"]');
  await claimForm.waitFor();
  await claimForm.locator('select[name="propertyId"]').selectOption(originalLinks.property_id);
  await claimForm.locator('select[name="policyId"]').selectOption(originalLinks.policy_id);
  const holders=(await admin.query('SELECT policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 ORDER BY policyholder_id',[ids.agency,ids.claim])).rows.map(row=>row.policyholder_id);
  assert.ok(holders.length);
  for(const holderId of holders)await claimForm.locator('input[value="'+holderId+'"]').check();
  await claimForm.locator('[name="lossType"]').selectOption('fire');
  await claimForm.locator('[name="lossDate"]').fill('2026-10-15');
  await press(claimForm.locator('[data-client-relation-focus="asset:review"]'));
  await claimForm.locator('[data-client-relation-focus="asset:confirm"]').waitFor();
  await page.screenshot({path:path.join(evidence,'claim-b-create-review-320.png'),fullPage:true});
  const beforeClaimIds=(await admin.query('SELECT id FROM claims WHERE agency_id=$1',[ids.agency])).rows.map(row=>row.id);
  const createResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/v1/claims');
  await press(claimForm.locator('[data-client-relation-focus="asset:confirm"]'));
  const created=await createResponse;
  assert.equal(created.status(),201);
  const newClaimIds=(await admin.query('SELECT id FROM claims WHERE agency_id=$1',[ids.agency])).rows.map(row=>row.id).filter(id=>!beforeClaimIds.includes(id));
  assert.equal(newClaimIds.length,1);
  const claimBId=newClaimIds[0];
  const bInitial=await claimFact(claimBId);
  assert.deepEqual({stage:bInitial.stage,status:bInitial.status,version:bInitial.version,workflow_id:bInitial.workflow_id,workflow_version:bInitial.workflow_version},
    {stage:'initial_inspection',status:'open',version:1,workflow_id:workflowId,workflow_version:pinnedVersion+1});
  assert.equal((await audit('claim.created',claimBId)).length,1);

  await press(button('Abrir expediente guardado'));
  await page.locator('[data-staff-claim-open="'+claimBId+'"]').waitFor({state:'detached'});
  await press(page.locator('[data-staff-workflow-open]'));
  await claimWorkflow.waitFor();
  await page.locator('[data-staff-workflow-transition="advance_review"]').waitFor();
  const required=page.locator('[data-staff-workflow-transition="require_estimate"]');
  await required.waitFor();
  assert.equal(await required.isDisabled(),true);
  assert.match(await claimWorkflow.innerText(),/Faltan documentos limpios · estimate/);
  await page.screenshot({path:path.join(evidence,'claim-b-initial-320.png'),fullPage:true});
  const denied=await session.request('/v1/claims/'+claimBId+'/transitions',{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID(),'if-match':'"'+bInitial.version+'"'},body:JSON.stringify({transitionKey:'require_estimate'})});
  assert.equal(denied.status,422);
  assert.deepEqual(await claimFact(claimBId),bInitial);
  assert.equal((await audit('claim.transitioned',claimBId)).length,0);

  const valid=page.locator('[data-staff-workflow-transition="advance_review"]');
  await press(valid);
  await claimWorkflow.locator('[data-staff-workflow-confirm]').waitFor();
  await page.screenshot({path:path.join(evidence,'claim-b-transition-review-320.png'),fullPage:true});
  assert.deepEqual(await claimFact(claimBId),bInitial);
  const transitionResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/v1/claims/'+claimBId+'/transitions');
  await press(claimWorkflow.locator('[data-staff-workflow-confirm]'));
  assert.equal((await transitionResponse).status(),200);
  const bFinal=await claimFact(claimBId);
  assert.deepEqual(bFinal,{...bInitial,stage:'desk_review',version:bInitial.version+1});
  const transitionAudits=await audit('claim.transitioned',claimBId);
  assert.equal(transitionAudits.length,1);
  assert.deepEqual(transitionAudits[0].changes,{fromPresent:true,toPresent:true,keyPresent:true});

  await press(page.locator('[data-staff-claim-back-portfolio]'));
  await page.locator('[data-staff-claim-open="'+claimBId+'"]').waitFor();
  assert.equal(await search.inputValue(),'Synthetic Client A');
  const claimBFocus=await assertPortfolioReturnFocus(claimBId);
  await press(page.locator('[data-staff-claim-open="'+claimBId+'"]'));
  await press(page.locator('[data-staff-workflow-open]'));
  await claimWorkflow.waitFor();
  await page.getByText('Flujo fijado '+workflowId+' · Versión '+(pinnedVersion+1),{exact:true}).waitFor();
  assert.match(await claimWorkflow.innerText(),/Etapa actual · desk_review/);
  assert.deepEqual(currentVersions.map(row=>({id:row.id,version:row.version})),[{id:workflowId,version:pinnedVersion+1}]);
  assert.deepEqual(await claimFact(ids.claim),aBefore);
  assert.deepEqual(await claimFact(claimBId),bFinal);
  assert.deepEqual(await audit('claim.created',claimBId).then(rows=>rows.map(row=>row.actor_id)),[session.principalId]);
  assert.equal(fixture.providerCalls,0);
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await writeFile(path.join(evidence,'workflow-studio-verified.json'),JSON.stringify({bundle,hashes,actor:session.principalId,
    workflowId,draftId:draft.id,pinnedVersion,publicationVersion:pinnedVersion+1,claimA:{id:ids.claim,version:pinnedVersion,unchanged:true},
    claimB:{id:claimBId,version:bFinal.workflow_version,stage:bFinal.stage,workflowId:bFinal.workflow_id,claimVersion:bFinal.version},
    draftPreviewBeforePublish:true,publicationReviewedInBrowser:true,publicationStatus:201,publicationReceiptRecoveredByGet:true,
    publicationPosts:publicationPosts.length,receiptGets:receiptGets.length,publicationAudits:(await audit('agency.workflow_draft.published',draft.id)).length,
    claimCreatedAudits:(await audit('claim.created',claimBId)).length,transitionAuditCount:transitionAudits.length,
    portfolioSearch:{query:portfolioSearchQuery,status:portfolioSearchResponse.status(),claimAFound:true},
    portfolioReturnFocus:{claimA:claimAFocus,claimB:claimBFocus},
    missingRequiredDocumentStatus:denied.status,deniedTransitionPreservedClaim:true,managerWithoutClientReadCanOpenStudio:true,
    manageOnlyCanReadAndPreview:true,publishOnlyCannotOpenStudio:true,
    workflowGrantsWithdrawnBeforePortfolio:true,
    workflowEntryRemovedAfterRevocation:await studioOpen.count()===0,externalRequests:external.length,providerCalls:fixture.providerCalls,
    studioRecoveredWithoutLoading:true,recoveredWriteAriaBusy:recoveredWriteBusy,claimSummaryMobileColumns:claimSummary320.columns,claimSummaryDesktopColumns:claimSummaryDesktop.columns,
    claimSummaryCellsFitMobile:claimSummary320.cells.every(cell=>cell.scrollWidth<=cell.width),claimSummaryCellsFitDesktop:claimSummaryDesktop.cells.every(cell=>cell.scrollWidth<=cell.width),
    claimWorkflowHeadingFocusedOnEntry:workflowHeadingFocus.active,claimWorkflowFocusVisible:workflowHeadingFocus.visible,
    claimWorkflowFocusOutline:{style:workflowHeadingFocus.outlineStyle,width:workflowHeadingFocus.outlineWidth},viewport:320},null,2));
});
