import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createServer as createViteServer} from 'vite';
import {chromium,nativeChromeExecutable} from './native-browser-runtime.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {manualDraftIntentFixture} from './manual-draft-intent-api-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
const evidence=apiTestEvidenceDirectory(import.meta.url),root=fileURLToPath(new URL('../../',import.meta.url));
const name='T2296 approved <b>full host Carrier</b>';
async function fixture(t,{label='commit',browserActorKey='admin-a'}={}){
 const f=await manualDraftIntentFixture(t),actor=f.h.actors['admin-a'];f.h.setActor(actor);
 const directory=await mkdtemp(path.join(tmpdir(),'ocs-global-policy-carrier-'));
 let vite,gateway,context,page,stage='setup',drop=false;const events=[],pageErrors=[],externalBlocked=[],moduleRequests=[],heldReads=new Map(),allReadGates=[];
 function holdRead(pathname){
  assert.equal(heldReads.has(pathname),false,'one response hold per path: '+pathname);
  const received=Promise.withResolvers(),captured=Promise.withResolvers(),release=Promise.withResolvers(),gate={pathname,received,captured,release};
  heldReads.set(pathname,gate);allReadGates.push(gate);return{received:received.promise,response:captured.promise,release:release.resolve};
 }
 t.after(async()=>{
  if(page)try{await page.screenshot({path:path.join(evidence,label+'-full-host-end.png'),fullPage:true});await writeFile(path.join(evidence,label+'-full-host-end.json'),JSON.stringify({stage,events,pageErrors,externalBlocked,dom:await page.locator('body').innerText(),actualIndexBootstrap:true,actualFullDemoModuleRequested:moduleRequests.includes('/src/full-demo.js'),moduleRequests,syntheticSessionBoundary:true,productionEvidence:false},null,2))}catch{}
  for(const gate of allReadGates)gate.release.resolve();
  if(context)await context.close();if(vite)await vite.close();if(gateway?.listening){gateway.closeAllConnections();await new Promise(r=>gateway.close(r));}await rm(directory,{recursive:true,force:true});
 });
 const upstream=await f.h.app.listen({host:'127.0.0.1',port:0}),sdk=createStaffClaimsWorkspace({agencyId:f.h.agency,fetchImpl:(p,o)=>fetch(new URL(p,upstream),o)});
 const property=await sdk.clientAssets().write(f.clientId,'property','create',null,null,{addressLine1:'T2296 Synthetic property',city:'Synthetic',region:'FL',postalCode:'32801'},randomUUID());
 const policyId=randomUUID(),workflowId=randomUUID(),claimId=randomUUID();
 await admin.query("INSERT INTO policies(id,agency_id,client_id,property_id,carrier_name,policy_number,effective_date,status)VALUES($1,$2,$3,$4,'T2296 Synthetic initial carrier','SYNTH-2296-INITIAL','2026-01-01','active')",[policyId,f.h.agency,f.clientId,property.id]);
 await admin.query("INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)VALUES($1,$2,1,'published','intake','[{\"key\":\"intake\"}]','[]')",[workflowId,f.h.agency]);
 await admin.query("INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,created_by)VALUES($1,$2,$3,$4,$5,'fire','2026-09-01','FL','intake','open',$6,1,$7)",[claimId,f.h.agency,f.clientId,property.id,policyId,workflowId,actor.id]);
 const catalog=[];for(let i=0;i<27;i++)catalog.push(await sdk.carriers().send({kind:'create',targetId:null,version:null,key:randomUUID(),fields:{displayName:i<2?name:'T2296 other Carrier '+i,referenceCode:'SYNTHETIC-'+i}}));
 const cell=value=>({value,confidence:0,sourcePage:1}),candidates={policy:{carrierName:cell(name),policyNumber:cell('SYNTHETIC-PRIVATE-2296'),effectiveDate:cell('2026-01-01')}};
 f.h.setActor(f.actor);let draft=await sdk.createPolicyExtractionDraft(f.clientId,f.documentId,candidates);draft=await sdk.submitPolicyExtractionDraft(f.clientId,f.documentId,draft);
 f.h.setActor(actor);draft=await sdk.reviewPolicyExtractionDraft(f.clientId,f.documentId,draft,{decision:'approve',acceptedFields:['policy.carrierName','policy.policyNumber','policy.effectiveDate'],reviewNote:'T2296 synthetic independent review'});
 const browserActor=f.h.actors[browserActorKey];assert.ok(browserActor);if(browserActorKey!=='admin-a'){await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,browserActor.role,['claims.read','clients.read','clients.write','documents.read','documents.extract','documents.review_extraction']]);await admin.query('UPDATE claims SET assignee_membership_id=$2 WHERE id=$1',[claimId,browserActor.membershipId]);}f.h.setActor(browserActor);
 vite=await createViteServer({root,configFile:path.join(root,'vite.config.js'),cacheDir:path.join(directory,'vite-cache'),base:'/',server:{middlewareMode:true,hmr:false,proxy:{}},logLevel:'error'});
 gateway=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://127.0.0.1');if(['/','/src/bootstrap.js','/src/full-demo.js'].includes(url.pathname))moduleRequests.push(url.pathname);
  if(url.pathname==='/v1/auth/session'||url.pathname==='/v1/auth/agencies'){
   events.push({method:req.method,path:url.pathname,syntheticSessionBoundary:true});res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});
   res.end(JSON.stringify(url.pathname.endsWith('/session')?{authenticated:true,purpose:'staff'}:{items:[{agencyId:f.h.agency,membershipId:browserActor.membershipId,displayName:'T1987 Synthetic reader agency',role:browserActor.role}],nextCursor:null}));return;
  }
  if(url.pathname.startsWith('/v1/')||url.pathname==='/healthz'){
   const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks),entry={at:Date.now(),method:req.method,path:url.pathname,query:url.search,key:req.headers['idempotency-key']??null,ifMatch:req.headers['if-match']??null};
   if(req.method==='POST'&&url.pathname.endsWith('/apply'))entry.body=JSON.parse(body.toString());events.push(entry);
   const response=await fetch(new URL(req.url,upstream),{method:req.method,headers:{...req.headers,host:new URL(upstream).host},...(!['GET','HEAD'].includes(req.method)?{body}:{})});entry.status=response.status;const bytes=Buffer.from(await response.arrayBuffer());if(url.pathname==='/v1/agency/my-capabilities'&&response.status===200){const c=JSON.parse(bytes.toString());entry.capabilityProjection={role:c.role,documentsRead:c.capabilities.includes('documents.read'),clientsRead:c.capabilities.includes('clients.read'),claimsRead:c.capabilities.includes('claims.read'),documentsWrite:c.capabilities.includes('documents.write'),mortgageVisibility:c.accessPolicy?.mortgageVisibility??null};}if(req.method==='GET'&&url.pathname.endsWith('/policy-documents')&&response.status===200){const v=JSON.parse(bytes.toString());entry.policySourceListProjection={itemCount:v.items.length,hasNextCursor:v.nextCursor!==null};}
   if(drop&&req.method==='POST'&&url.pathname.endsWith('/apply')){drop=false;entry.deliveredStatus=503;res.writeHead(503,{'content-type':'application/problem+json'});res.end('{"title":"Synthetic acknowledgement unavailable after commit","status":503}');return;}
   const gate=req.method==='GET'?heldReads.get(url.pathname):null;
   if(gate){heldReads.delete(url.pathname);entry.responseHeld=true;gate.captured.resolve({status:response.status,body:bytes});gate.received.resolve(response.status);await gate.release.promise;}
   if(res.destroyed)return;entry.responseDeliveredAt=Date.now();res.writeHead(response.status,Object.fromEntries([...response.headers].filter(([k])=>!['connection','transfer-encoding','content-encoding','content-length'].includes(k))));res.end(bytes);return;
  }
  if(/(^|\/)(Airtable|AUDITORIA_LOCAL_)[^/]*(\/|$)/i.test(url.pathname)||/\.(csv|md|zip|pdf)$/i.test(url.pathname)){res.writeHead(404);res.end('Reference files are outside this synthetic fixture.');return;}
  vite.middlewares(req,res,()=>{res.writeHead(404);res.end('Synthetic fixture route unavailable');});
 }catch{if(!res.destroyed&&!res.writableEnded){res.writeHead(500);res.end();}}});
 await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
 context=await chromium.launchPersistentContext(path.join(directory,'chrome'),{executablePath:nativeChromeExecutable(),headless:true,viewport:{width:1360,height:1000},locale:'es-ES',args:['--no-first-run','--no-default-browser-check']});context.setDefaultTimeout(12000);page=context.pages()[0];page.on('pageerror',e=>pageErrors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='127.0.0.1'||['data:','blob:'].includes(u.protocol))return route.continue();externalBlocked.push(u.origin);return route.abort();});
 const button=(label,scope=page)=>scope.getByRole('button',{name:label,exact:true});
 async function open({prepare=true,reload=false,sourceExpected=true,selectClaim=true,beforePortfolioClick}={}){
  stage='native-bootstrap';if(reload)await page.reload();else{await page.goto('http://127.0.0.1:'+gateway.address().port);await page.locator('[data-action="skip-onboarding"]').click();}await page.locator('.app-boot-overlay').waitFor({state:'detached'});await button('Abrir cartera de claims').waitFor();
  if(beforePortfolioClick)await beforePortfolioClick();
  assert.ok(moduleRequests.includes('/src/bootstrap.js'));assert.ok(moduleRequests.includes('/src/full-demo.js'));stage='native-portfolio';await button('Abrir cartera de claims').click();if(!selectClaim)return;await page.locator('[data-staff-claim-open="'+claimId+'"]').click();
  stage='native-client-profile';await button('Cargar propiedades, pólizas y documentos').click();
  await page.getByRole('heading',{name:'Propiedades · 1',exact:true}).waitFor();stage='native-draft';if(sourceExpected)await page.getByText('T2038 Synthetic source.pdf',{exact:true}).waitFor();if(prepare){assert.ok(sourceExpected);await button('Borradores de extracción').click();await button('Aplicar campos aprobados').click();await page.locator('[data-staff-policy-apply-form]').waitFor();}
 }
 async function chooseCatalogCarrier(carrier){
  stage='native-carrier-selection';const form=page.locator('[data-staff-policy-apply-form]');await form.locator('select[name=relationPropertyId]').selectOption(property.id);await form.locator('input[name=createPolicy]').check();
  await button('Más aseguradoras para póliza aprobada').click();await page.waitForFunction(()=>document.querySelector('select[name=policyCarrierSelection]')?.options.length===29);await form.locator('select[name=policyCarrierSelection]').selectOption(carrier.id+':'+carrier.version);assert.equal(await form.locator('input[name=createPolicy]').isChecked(),true);return form;
 }
 async function changeBrowserCapabilities(values){
  assert.notEqual(browserActor.role,'agency_admin');const version=(await admin.query('SELECT version FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2',[f.h.agency,browserActor.role])).rows[0].version;
  const result=await f.h.request('PATCH','/v1/agency/role-capabilities/'+browserActor.role,{who:'admin-a',payload:{capabilities:values},headers:{'idempotency-key':randomUUID(),'if-match':'"'+version+'"'}});f.h.setActor(browserActor);assert.equal(result.r.statusCode,200,result.r.body);
 }
 async function changeBrowserMortgageVisibility(mortgageVisibility){
  assert.notEqual(browserActor.role,'agency_admin');const version=(await admin.query('SELECT version FROM agency_access_policies WHERE agency_id=$1 AND role=$2',[f.h.agency,browserActor.role])).rows[0].version;
  const result=await f.h.request('PATCH','/v1/agency/access-policies/'+browserActor.role,{who:'admin-a',payload:{mortgageVisibility},headers:{'idempotency-key':randomUUID(),'if-match':'"'+version+'"'}});f.h.setActor(browserActor);assert.equal(result.r.statusCode,200,result.r.body);
 }
 async function openDirectory({reload=false}={}){
  stage='manual-native-bootstrap';if(reload)await page.reload();else{await page.goto('http://127.0.0.1:'+gateway.address().port);await page.locator('[data-action="skip-onboarding"]').click();}
  await page.locator('.app-boot-overlay').waitFor({state:'detached'});await button('Cartera de clientes').click();stage='manual-native-directory';
  assert.ok(moduleRequests.includes('/src/bootstrap.js'));assert.ok(moduleRequests.includes('/src/full-demo.js'));
 }
 return{...f,sdk,property,catalog,draft,claimId,page,events,pageErrors,externalBlocked,browserActor,button,open,openDirectory,chooseCatalogCarrier,changeBrowserCapabilities,changeBrowserMortgageVisibility,setStage:v=>stage=v,dropNextApply:()=>drop=true,holdRead};
}
test('Actual index bootstrap full-demo legacy Carrier confirmation cancels without writes then applies one reviewed version through API and PostgreSQL',async t=>{
 const f=await fixture(t);await f.open();const form=await f.chooseCatalogCarrier(f.catalog[1]);
 const apply=()=>f.events.filter(e=>e.method==='POST'&&e.path.endsWith('/apply'));
 f.setStage('native-cancel-dialog');let dialogWait=f.page.waitForEvent('dialog'),click=f.button('Aplicar campos aprobados',form).click(),dialog=await dialogWait;
 assert.ok(dialog.message().includes(f.catalog[1].id)&&dialog.message().includes(name)&&dialog.message().includes('v1'));await dialog.dismiss();await click;assert.equal(apply().length,0);assert.ok(f.events.every(e=>e.method==='GET'));assert.equal(await f.count('policies'),1);
 f.setStage('native-confirm-dialog');const responseWait=f.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/apply'));dialogWait=f.page.waitForEvent('dialog');click=f.button('Aplicar campos aprobados',form).click();dialog=await dialogWait;assert.ok(dialog.message().includes(f.catalog[1].id));await dialog.accept();await click;
 assert.equal((await responseWait).status(),200);
 await f.page.getByText('T2296 approved <b>full host Carrier</b>',{exact:true}).first().waitFor();
 assert.equal(apply().length,1);assert.equal(apply()[0].status,200);assert.equal(apply()[0].body.targets.carrierId,f.catalog[1].id);assert.equal(apply()[0].body.targets.carrierVersion,1);assert.ok(apply()[0].key);
 const rows=(await admin.query('SELECT id,carrier_id,carrier_version,carrier_name FROM policies WHERE agency_id=$1 AND carrier_id IS NOT NULL',[f.h.agency])).rows;assert.equal(rows.length,1);assert.equal(rows[0].carrier_id,f.catalog[1].id);assert.equal(rows[0].carrier_version,1);assert.equal(rows[0].carrier_name,name);
 assert.deepEqual((await admin.query('SELECT property_id,policy_id FROM documents WHERE id=$1',[f.documentId])).rows[0],{property_id:f.property.id,policy_id:rows[0].id});assert.equal(await f.count('claims'),1);assert.equal(await f.count('policies'),2);assert.deepEqual(f.pageErrors,[]);assert.deepEqual(f.externalBlocked,[]);
 f.setStage('native-verified');await writeFile(path.join(evidence,'full-host-facts.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,actualGlobalCallerAndDialog:true,syntheticSessionBoundary:true,realSdkApiPostgres:true,cancelZeroApply:true,confirmedApplyCount:1,sourcePropertyPolicyLinked:true,claimCount:1,productionEvidence:false},null,2));
});
test('Actual global full host resolves a committed Carrier apply after lost reply, purge and native reload without resending approved fields',async t=>{
 const f=await fixture(t,{label:'uncertain'});await f.open();const form=await f.chooseCatalogCarrier(f.catalog[0]);
 const applies=()=>f.events.filter(e=>e.method==='POST'&&e.path.endsWith('/apply'));f.setStage('native-lost-reply');f.dropNextApply();
 const response=f.page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/apply')),dialogWait=f.page.waitForEvent('dialog'),click=f.button('Aplicar campos aprobados',form).click(),dialog=await dialogWait;
 assert.ok(dialog.message().includes(f.catalog[0].id)&&dialog.message().includes(name));await dialog.accept();await click;assert.equal((await response).status(),503);
 await f.page.locator('[data-client-asset-message="uncertain"]').waitFor();assert.equal(applies().length,1);assert.equal(applies()[0].status,200);assert.equal(applies()[0].deliveredStatus,503);assert.equal(await f.count('policies'),2);assert.equal(await f.count('claims'),1);
 await f.purge();f.setStage('native-reload-recovery');await f.open({prepare:false,reload:true});await f.button('Consultar resultado guardado').waitFor();assert.equal(await f.button('Reintentar la misma escritura revisada').count(),0);
 const offset=f.events.length;await f.button('Consultar resultado guardado').click();await f.page.locator('[data-client-asset-message="draftCommandSaved"]').waitFor();
 assert.equal(applies().length,1);assert.ok(f.events.slice(offset).every(e=>e.method==='GET'));assert.equal(await f.count('policies'),2);assert.equal(await f.count('claims'),1);
 const rows=(await admin.query('SELECT id,carrier_id,carrier_version,carrier_name FROM policies WHERE agency_id=$1 AND carrier_id IS NOT NULL',[f.h.agency])).rows;assert.equal(rows.length,1);assert.equal(rows[0].carrier_id,f.catalog[0].id);assert.equal(rows[0].carrier_version,1);assert.equal(rows[0].carrier_name,name);
 assert.deepEqual((await admin.query('SELECT property_id,policy_id FROM documents WHERE id=$1',[f.documentId])).rows[0],{property_id:f.property.id,policy_id:rows[0].id});assert.deepEqual(f.pageErrors,[]);assert.deepEqual(f.externalBlocked,[]);
 f.setStage('native-uncertain-verified');await writeFile(path.join(evidence,'uncertain-full-host-facts.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,actualGlobalCallerAndNativeReload:true,syntheticSessionBoundary:true,realSdkApiPostgres:true,committedApplyDelivered503:true,idempotencySnapshotPurged:true,recoveryLookupWithoutResubmission:true,applyCount:1,sourcePropertyPolicyLinked:true,claimCount:1,productionEvidence:false},null,2));
});
test('Actual global Carrier dialog observes current document-read revocation and redacts native private projections without dispatch or replay',async t=>{
 const f=await fixture(t,{label:'authority',browserActorKey:'adjuster-a'});await f.open();const form=await f.chooseCatalogCarrier(f.catalog[1]),caps=['claims.read','clients.read','clients.write','documents.read','documents.extract','documents.review_extraction'];
 const before={policies:await f.count('policies'),claims:await f.count('claims'),intents:await f.count('policy_extraction_write_intents'),draft:(await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0]};
 f.setStage('native-dialog-held-authority');const dialogWait=f.page.waitForEvent('dialog'),click=f.button('Aplicar campos aprobados',form).click(),dialog=await dialogWait;assert.ok(dialog.message().includes(f.catalog[1].id)&&dialog.message().includes(name));
 await f.changeBrowserCapabilities(caps.filter(k=>k!=='documents.read'));const offset=f.events.length;await dialog.accept();await click;
 f.setStage('native-denied-redaction');await f.page.waitForFunction(()=>!document.querySelector('[data-staff-policy-apply-form]')&&!document.body.textContent.includes('T2038 Synthetic source.pdf')&&!document.body.textContent.includes('T2296 approved <b>full host Carrier</b>'));
 const deniedRead=f.events.slice(offset).find(e=>e.path==='/v1/agency/my-capabilities'&&e.status===200&&e.capabilityProjection?.documentsRead===false);assert.ok(deniedRead);assert.deepEqual(deniedRead.capabilityProjection,{role:'adjuster',documentsRead:false,clientsRead:true,claimsRead:true,documentsWrite:false,mortgageVisibility:'visible'});assert.ok(f.events.every(e=>e.method==='GET'));assert.ok(f.events.slice(offset).every(e=>!e.path.includes('/policy-documents/')&&e.path!=='/v1/carriers'&&!/^\/v1\/claims\/[^/]+\/documents(?:\/|$)/.test(e.path)));assert.equal(await f.button('Aplicar campos aprobados').count(),0);
 assert.equal(await f.count('policies'),before.policies);assert.equal(await f.count('claims'),before.claims);assert.equal(await f.count('policy_extraction_write_intents'),before.intents);assert.deepEqual((await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0],before.draft);
 await f.page.screenshot({path:path.join(evidence,'authority-denied.png'),fullPage:true});await writeFile(path.join(evidence,'authority-denied.json'),JSON.stringify({actualChrome:true,actualGlobalCaller:true,syntheticSessionBoundary:true,documentSourceHidden:true,approvedCarrierHidden:true,formRemoved:true,zeroBusinessWrites:true,currentCapsRead200:true,capabilityProjection:deniedRead.capabilityProjection,deniedDom:await f.page.locator('body').textContent(),pageErrors:f.pageErrors,productionEvidence:false},null,2));
 await f.changeBrowserCapabilities(caps);
 const profileBeforeClaims=f.holdRead('/v1/agency'),earlyOffset=f.events.length;
 const themeAfterProfile=f.page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/agency/theme.css'&&response.status()===200);
 f.setStage('native-authority-restored-profile-before-claims');
 await f.open({reload:true,beforePortfolioClick:async()=>{
  assert.equal(await profileBeforeClaims.received,200,'the restored agency profile GET is held after upstream 200');
  profileBeforeClaims.release();assert.equal((await themeAfterProfile).status(),200,'the accepted profile and theme response finish before opening Portfolio');
 }});
 const earlyEvents=f.events.slice(earlyOffset),earlyProfile=earlyEvents.find(e=>e.method==='GET'&&e.path==='/v1/agency'),earlyTheme=earlyEvents.find(e=>e.method==='GET'&&e.path==='/v1/agency/theme.css'),earlyClaims=earlyEvents.find(e=>e.method==='GET'&&e.path==='/v1/claims');
 assert.ok(earlyProfile?.responseHeld&&earlyTheme&&earlyClaims);assert.ok(earlyProfile.responseDeliveredAt<earlyTheme.at&&earlyTheme.at<earlyClaims.at,'profile acceptance and theme finish before the Claims read');
 assert.equal(await f.page.locator('select[name=policyCarrierSelection]').inputValue(),'');

 const profileAfterClaims=f.holdRead('/v1/agency'),claimsHeld=f.holdRead('/v1/claims'),lateOffset=f.events.length;
 const browserClaimsResponse=f.page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).pathname==='/v1/claims'&&response.status()===200);
 f.setStage('native-authority-restored-profile-after-claims');
 const lateOpen=f.open({reload:true}).then(()=>({ok:true}),error=>({ok:false,error:error.message}));
 assert.equal(await profileAfterClaims.received,200,'the same-membership profile response is held after upstream 200');
 assert.equal(await claimsHeld.received,200,'the authorized Claims list also returns 200 while profile is held');
 const capturedClaims=await claimsHeld.response,claimList=JSON.parse(Buffer.from(capturedClaims.body).toString('utf8'));
 assert.equal(capturedClaims.status,200);assert.ok(claimList.items?.some(item=>item.id===f.claimId),'the held authorized response contains the exact synthetic claim');
 claimsHeld.release();const deliveredClaims=await browserClaimsResponse;assert.equal(deliveredClaims.status(),200);await deliveredClaims.body();
 const claimsEvent=f.events.slice(lateOffset).find(e=>e.method==='GET'&&e.path==='/v1/claims'&&e.responseDeliveredAt);
 profileAfterClaims.release();
 const lateOutcome=await lateOpen;
 const lateProfileEvent=f.events.slice(lateOffset).find(e=>e.method==='GET'&&e.path==='/v1/agency'&&e.responseHeld);
 assert.ok(claimsEvent&&lateProfileEvent);assert.ok(claimsEvent.responseDeliveredAt<lateProfileEvent.responseDeliveredAt,'Claims 200 is delivered before the profile body');
 assert.equal(lateOutcome.ok,true,'profile metadata publication does not invalidate the same authorized membership read');
 await f.page.getByRole('heading',{name:'Propiedades · 1',exact:true}).waitFor({state:'visible'});
 assert.equal(await f.page.locator('[data-staff-claim-open="'+f.claimId+'"]').count(),0,'the authorized Claims response was opened into the exact claim detail after profile metadata loads');
 assert.ok(f.events.slice(lateOffset).every(event=>event.method==='GET'),'both orders are read-only');
 const racedDom=await f.page.locator('body').textContent();assert.doesNotMatch(racedDom,/La cartera o la sesión cambió\. Actualiza la cartera\./);
 assert.equal(await f.count('policies'),before.policies);assert.equal(await f.count('claims'),before.claims);assert.equal(await f.count('policy_extraction_write_intents'),before.intents);assert.deepEqual((await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0],before.draft);
 f.setStage('native-authority-verified');await f.page.screenshot({path:path.join(evidence,'authority-profile-order-race-redacted.png'),fullPage:true});
 await writeFile(path.join(evidence,'authority-profile-order-race.json'),JSON.stringify({actualChrome:true,syntheticSessionBoundary:true,sameAdjusterPrincipalMembershipAndRole:true,permissionWasRestoredBeforeRace:true,profileBeforeClaims:{upstreamStatus:earlyProfile.status,deliveredAt:earlyProfile.responseDeliveredAt,themeRequestAt:earlyTheme.at,claimsRequestAt:earlyClaims.at,opensSuccessfully:true},profileAfterClaims:{profileUpstreamStatus:lateProfileEvent.status,claimsUpstreamStatus:claimsEvent.status,claimsDeliveredAt:claimsEvent.responseDeliveredAt,profileDeliveredAt:lateProfileEvent.responseDeliveredAt,profileOnlyPublicationPreservesAuthorizedRead:true,exactClaimRowPresent:true},allBrowserRequestsReadOnly:true,documents:await f.count('documents'),policies:await f.count('policies'),claims:await f.count('claims'),draft:(await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0],pageErrors:f.pageErrors,externalBlocked:f.externalBlocked,productionEvidence:false},null,2));
 await writeFile(path.join(evidence,'authority-full-host-facts.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,actualGlobalNativeDialog:true,syntheticSessionBoundary:true,realRoleCapabilitiesPatchAndCurrentRead:true,role:'adjuster',mortgageVisibilityUnchanged:true,documentReadRevokedBeforeDialogAccept:true,sourceDraftCarrierRedacted:true,entireDomChecked:true,currentReadDocumentsReadFalse:true,noPrivateReadAfterDenial:true,zeroCommandDispatch:true,policyClaimDraftAndIntentUnchanged:true,explicitRestoreAndReloadNoReplay:true,profileBeforeClaimsOrderSucceeded:true,profileAfterClaimsOrderSucceeded:true,readIdentityChangesRetireReads:true,profileRaceMutationCount:0,productionEvidence:false},null,2));
});
test('Actual global Portfolio rejects a held Claims 200 after same-membership claims.read revocation',async t=>{
 const f=await fixture(t,{label:'claims-read-revocation',browserActorKey:'adjuster-a'}),caps=['claims.read','clients.read','clients.write','documents.read','documents.extract','documents.review_extraction'];
 await f.changeBrowserCapabilities(caps);const before={policies:await f.count('policies'),claims:await f.count('claims'),intents:await f.count('policy_extraction_write_intents'),draft:(await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0]};
 const held=f.holdRead('/v1/claims'),offset=f.events.length;f.setStage('native-claims-read-response-held');
 const opening=f.open({prepare:false,sourceExpected:false,selectClaim:false});
 assert.equal(await held.received,200,'the Claims response is emitted while the same adjuster membership remains authorized');
 const captured=await held.response,heldPage=JSON.parse(Buffer.from(captured.body).toString('utf8'));assert.ok(heldPage.items?.some(item=>item.id===f.claimId),'the held 200 contains the exact synthetic Claim');
 await opening;await f.changeBrowserCapabilities(caps.filter(capability=>capability!=='claims.read'));held.release();
 await f.page.getByText('No se pudo leer la cartera. Reintenta la lectura.',{exact:true}).waitFor();
 const currentCaps=f.events.slice(offset).find(e=>e.path==='/v1/agency/my-capabilities'&&e.status===200&&e.capabilityProjection?.claimsRead===false);
 assert.ok(currentCaps,'a new capabilities read observes the real revocation before page adoption');
 assert.equal(await f.page.locator('[data-staff-claim-row]').count(),0);assert.equal(await f.page.locator('[data-staff-claim-open="'+f.claimId+'"]').count(),0);
 const dom=await f.page.locator('body').textContent();assert.doesNotMatch(dom,/T2296 Synthetic property|T2296 approved <b>full host Carrier<\/b>/);
 assert.ok(f.events.slice(offset).every(event=>event.method==='GET'),'the browser performs reads only during the held-response check');
 assert.equal(await f.count('policies'),before.policies);assert.equal(await f.count('claims'),before.claims);assert.equal(await f.count('policy_extraction_write_intents'),before.intents);assert.deepEqual((await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0],before.draft);
 assert.deepEqual(f.pageErrors,[]);assert.deepEqual(f.externalBlocked,[]);f.setStage('native-claims-read-revoked-redacted');
 await f.page.screenshot({path:path.join(evidence,'claims-read-revoked.png'),fullPage:true});
 await writeFile(path.join(evidence,'claims-read-revoked.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,syntheticSessionBoundary:true,sameAdjusterPrincipalMembershipAndRole:true,heldClaimsResponseStatus:captured.status,heldClaimsBodyContainsExactClaim:true,claimsReadRevokedBeforeRelease:true,currentCapabilitiesRead200WithoutClaimsRead:true,heldPageDiscarded:true,exactClaimRowAbsent:true,allBrowserRequestsReadOnly:true,zeroBusinessWrites:true,counts:{documents:await f.count('documents'),policies:await f.count('policies'),claims:await f.count('claims'),intents:await f.count('policy_extraction_write_intents')},draft:(await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0],pageErrors:f.pageErrors,externalBlocked:f.externalBlocked,productionEvidence:false},null,2));
});
test('Actual global hidden Mortgage retires Policy source and intake despite retained document read and write, without command or replay',async t=>{
 const f=await fixture(t,{label:'mortgage',browserActorKey:'adjuster-a'}),caps=['claims.read','clients.read','clients.write','documents.read','documents.write','documents.extract','documents.review_extraction'];await f.changeBrowserCapabilities(caps);await f.open();const form=await f.chooseCatalogCarrier(f.catalog[1]);
 assert.equal(await f.page.locator('[data-policy-upload-form]').count(),1);const before={documents:await f.count('documents'),policies:await f.count('policies'),claims:await f.count('claims'),intents:await f.count('policy_extraction_write_intents'),uploadReceipts:await f.count('policy_source_upload_receipts'),draft:(await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0]};
 f.setStage('native-dialog-held-mortgage');const dialogWait=f.page.waitForEvent('dialog'),click=f.button('Aplicar campos aprobados',form).click(),dialog=await dialogWait;assert.ok(dialog.message().includes(f.catalog[1].id));await f.changeBrowserMortgageVisibility('hidden');const offset=f.events.length;await dialog.accept();await click;
 f.setStage('native-hidden-mortgage-redaction');await f.page.waitForFunction(()=>!document.querySelector('[data-staff-policy-apply-form]')&&!document.querySelector('[data-policy-upload-form]')&&!document.body.textContent.includes('T2038 Synthetic source.pdf')&&!document.body.textContent.includes('T2296 approved <b>full host Carrier</b>'));
 const hiddenRead=f.events.slice(offset).find(e=>e.path==='/v1/agency/my-capabilities'&&e.status===200&&e.capabilityProjection?.mortgageVisibility==='hidden');assert.ok(hiddenRead);assert.deepEqual(hiddenRead.capabilityProjection,{role:'adjuster',documentsRead:true,clientsRead:true,claimsRead:true,documentsWrite:true,mortgageVisibility:'hidden'});assert.ok(f.events.every(e=>e.method==='GET'));assert.ok(f.events.slice(offset).every(e=>!e.path.includes('/policy-documents/')&&e.path!=='/v1/carriers'));
 await f.page.screenshot({path:path.join(evidence,'mortgage-hidden.png'),fullPage:true});await writeFile(path.join(evidence,'mortgage-hidden.json'),JSON.stringify({actualChrome:true,actualGlobalCaller:true,syntheticSessionBoundary:true,capabilityProjection:hiddenRead.capabilityProjection,sourceDraftCarrierAndIntakeRemoved:true,hiddenDom:await f.page.locator('body').textContent(),zeroBusinessCommands:true,productionEvidence:false},null,2));
 f.setStage('native-hidden-mortgage-reload');const coldOffset=f.events.length;await f.open({prepare:false,reload:true,sourceExpected:false});assert.equal(await f.page.locator('[data-policy-upload-form]').count(),0);assert.equal(await f.page.locator('[data-staff-policy-apply-form]').count(),0);assert.equal(await f.page.getByText('T2038 Synthetic source.pdf',{exact:true}).count(),0);await f.page.getByText('T2296 Synthetic property',{exact:true}).waitFor();
 const lists=f.events.slice(coldOffset).filter(e=>e.policySourceListProjection);assert.ok(lists.length);assert.ok(lists.every(e=>e.status===200&&e.policySourceListProjection.itemCount===0&&e.policySourceListProjection.hasNextCursor===false));assert.ok(f.events.every(e=>e.method==='GET'));
 assert.equal(await f.count('documents'),before.documents);assert.equal(await f.count('policies'),before.policies);assert.equal(await f.count('claims'),before.claims);assert.equal(await f.count('policy_extraction_write_intents'),before.intents);assert.equal(await f.count('policy_source_upload_receipts'),before.uploadReceipts);assert.deepEqual((await admin.query('SELECT version,status FROM policy_extraction_drafts WHERE id=$1',[f.draft.id])).rows[0],before.draft);
 await f.page.screenshot({path:path.join(evidence,'mortgage-hidden-cold-read.png'),fullPage:true});await writeFile(path.join(evidence,'mortgage-hidden-cold-read.json'),JSON.stringify({actualChrome:true,syntheticSessionBoundary:true,documentsReadAndWriteRetained:true,mortgageHidden:true,authorizedPropertyStillVisible:true,noPolicySourceMetadata:true,noPolicySourceIntake:true,filteredLists:lists.map(e=>e.policySourceListProjection),zeroBusinessCommands:true,productionEvidence:false},null,2));
 await f.changeBrowserMortgageVisibility('visible');f.setStage('native-mortgage-restored-read');await f.open({reload:true});assert.equal(await f.page.locator('select[name=policyCarrierSelection]').inputValue(),'');assert.equal(await f.page.locator('[data-policy-upload-form]').count(),1);assert.ok(f.events.every(e=>e.method==='GET'));assert.equal(await f.count('documents'),before.documents);assert.equal(await f.count('policies'),before.policies);assert.equal(await f.count('claims'),before.claims);assert.equal(await f.count('policy_extraction_write_intents'),before.intents);assert.equal(await f.count('policy_source_upload_receipts'),before.uploadReceipts);assert.deepEqual(f.pageErrors,[]);assert.deepEqual(f.externalBlocked,[]);
 f.setStage('native-mortgage-verified');await writeFile(path.join(evidence,'mortgage-full-host-facts.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,actualGlobalNativeDialog:true,syntheticSessionBoundary:true,role:'adjuster',realAccessPolicyPatchAndCurrentRead:true,documentsReadAndWriteRetained:true,mortgageHiddenBeforeDialogAccept:true,entireDomRedacted:true,noPolicySourceMetadataOrIntakeAfterHiddenReload:true,filteredList200Empty:true,authorizedClientClaimPropertyPreserved:true,zeroBusinessCommands:true,documentPolicyClaimDraftAndReceiptsUnchanged:true,explicitRestoreAndReloadNoReplay:true,productionEvidence:false},null,2));
});

test('Actual global ClientDirectory manually creates and edits linked Property and Policy without a Claim and reads their minimal history after reload',async t=>{
 const f=await fixture(t,{label:'manual'}),p=f.page;
 // Only the empty Client is prepared through the SDK. All four asset writes
 // below enter through the actual index/bootstrap global ClientDirectory.
 const client=await f.sdk.createClient({displayName:'T2301 Synthetic manual <b>Client</b>'},randomUUID());
 const otherClaims=async()=>(await admin.query('SELECT id,property_id,policy_id,version,status FROM claims WHERE agency_id=$1 ORDER BY id',[f.h.agency])).rows;
 const beforeClaims=await otherClaims(),privateNumber='T2301 SYNTHETIC PRIVATE NUMBER',address='T2301 Synthetic <b>property</b>';
 const writes=()=>f.events.filter(e=>e.method!=='GET'),tab=label=>p.getByRole('tab',{name:label,exact:true});
 const card=id=>p.locator('[data-client-related-record="'+id+'"]');
 const openClient=async()=>{const row=p.locator('tr[data-client-id="'+client.id+'"]');await row.getByText(client.displayName,{exact:true}).waitFor();await row.locator('[data-staff-client-table-copy="open"]').click();await tab('Propiedades').click();};
 const review=async()=>{await f.button('Revisar cambios',p.locator('[data-client-asset-form]')).click();await f.button('Confirmar y guardar',p.locator('[data-client-asset-form]')).click({trial:true});};
 const confirm=async(method,path)=>{const response=p.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname===path);await f.button('Confirmar y guardar',p.locator('[data-client-asset-form]')).click();const r=await response;assert.equal(r.status(),method==='POST'?201:200);return(await r.json()).id;};
 const fillProperty=async()=>{const form=p.locator('[data-client-asset-form="property"]');await form.locator('[name=addressLine1]').fill(address);await form.locator('[name=city]').fill('Synthetic');await form.locator('[name=region]').fill('FL');await form.locator('[name=postalCode]').fill('32801');};
 await f.openDirectory();await openClient();f.setStage('manual-property-review');
 await f.button('Crear propiedad').click();await fillProperty();await review();assert.equal(writes().length,0);
 await f.button('Descartar formulario sin enviar').click();assert.equal(writes().length,0);
 await f.button('Crear propiedad').click();await fillProperty();await review();const propertyId=await confirm('POST','/v1/properties');
 await card(propertyId).getByRole('button',{name:'Editar registro',exact:true}).click({trial:true});assert.equal(writes().length,1);assert.equal(await card(propertyId).locator('b').count(),0);
 f.setStage('manual-property-edit');await f.button('Editar registro',card(propertyId)).click();await p.locator('[data-client-asset-form] [name=city]').fill('Synthetic updated');await review();await confirm('PATCH','/v1/properties/'+propertyId);
 await card(propertyId).getByText('Synthetic updated',{exact:true}).waitFor();await f.button('Ver historial de cambios',card(propertyId)).click();let history=card(propertyId).locator('[data-client-asset-history]');await history.locator('[data-client-asset-history-event]').nth(1).waitFor();assert.equal(await history.locator('[data-client-asset-history-event]').count(),2);assert.doesNotMatch(await history.innerText(),/T2301|Synthetic updated|addressLine1|requestId/);
 await p.screenshot({path:path.join(evidence,'manual-property-history.png'),fullPage:true});
 f.setStage('manual-linked-policy');await f.button('Crear póliza vinculada',card(propertyId)).click();let form=p.locator('[data-client-asset-form="policy"]');const chosen=f.catalog[26],value=chosen.id+':'+chosen.version,select=form.getByRole('combobox',{name:'Selección de aseguradora de agencia',exact:true});
 if(!await select.locator('option[value="'+value+'"]').count())await f.button('Más aseguradoras de agencia',form).click();await select.selectOption(value);
 await form.locator('[name=policyNumber]').fill(privateNumber);await form.locator('[name=effectiveDate]').fill('2026-01-01');await form.locator('[name=expirationDate]').fill('2027-01-01');await review();const policyId=await confirm('POST','/v1/policies');
 await f.button('Editar registro',card(policyId)).click();form=p.locator('[data-client-asset-form="policy"]');assert.equal(await form.locator('[name=policyNumber]').inputValue(),'');await form.locator('[name=expirationDate]').fill('2028-01-01');await review();await confirm('PATCH','/v1/policies/'+policyId);
 await card(policyId).getByText('2028-01-01',{exact:true}).waitFor();await f.button('Ver historial de cambios',card(policyId)).click();history=card(policyId).locator('[data-client-asset-history]');await history.locator('[data-client-asset-history-event]').nth(1).waitFor();assert.equal(await history.locator('[data-client-asset-history-event]').count(),2);assert.doesNotMatch(await history.innerText(),/T2301|policyNumber|requestId/);
 const stored=async()=>(await admin.query('SELECT client_id,property_id,carrier_id,carrier_version,policy_number,version,expiration_date::text AS expiration FROM policies WHERE agency_id=$1 AND id=$2',[f.h.agency,policyId])).rows[0];
 assert.deepEqual(await stored(),{client_id:client.id,property_id:propertyId,carrier_id:chosen.id,carrier_version:chosen.version,policy_number:privateNumber,version:2,expiration:'2028-01-01'});
 assert.equal((await admin.query('SELECT version FROM properties WHERE agency_id=$1 AND id=$2',[f.h.agency,propertyId])).rows[0].version,2);
 assert.equal((await admin.query('SELECT count(*)::int n FROM claims WHERE agency_id=$1 AND client_id=$2',[f.h.agency,client.id])).rows[0].n,0);assert.deepEqual(await otherClaims(),beforeClaims);
 const read=await f.sdk.clientAssets().read(client.id,'policy',policyId);assert.equal(Object.hasOwn(read,'policyNumber'),false);
 f.setStage('manual-reload');await f.openDirectory({reload:true});await openClient();await tab('Pólizas').click();await f.button('Ver historial de cambios',card(policyId)).click();history=card(policyId).locator('[data-client-asset-history]');await history.locator('[data-client-asset-history-event]').nth(1).waitFor();assert.equal(await history.locator('[data-client-asset-history-event]').count(),2);assert.doesNotMatch(await history.innerText(),/T2301|policyNumber|requestId/);
 await f.button('Ver vínculo de aseguradora',card(policyId)).click();await card(policyId).locator('[data-policy-carrier-link]').getByText(chosen.displayName,{exact:true}).waitFor();
 assert.equal(writes().length,4);assert.deepEqual(writes().map(e=>[e.method,e.status,e.ifMatch]),[['POST',201,null],['PATCH',200,'"1"'],['POST',201,null],['PATCH',200,'"1"']]);assert.ok(writes().every(e=>/^[0-9a-f-]{36}$/.test(e.key)));
 assert.deepEqual(await stored(),{client_id:client.id,property_id:propertyId,carrier_id:chosen.id,carrier_version:chosen.version,policy_number:privateNumber,version:2,expiration:'2028-01-01'});assert.deepEqual(await otherClaims(),beforeClaims);assert.deepEqual(f.pageErrors,[]);assert.deepEqual(f.externalBlocked,[]);
 await p.screenshot({path:path.join(evidence,'manual-policy-history-reload.png'),fullPage:true});f.setStage('manual-native-verified');
 await writeFile(path.join(evidence,'manual-full-host-facts.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,actualGlobalClientDirectory:true,syntheticSessionBoundary:true,clientPreparedBySdk:true,allFourAssetWritesNative:true,cancelZeroWrites:true,propertyAndPolicyVersion2:true,policyBoundToClientPropertyAndCarrier:true,blankPolicyNumberPreservedInSql:true,policyNumberAbsentReadDto:true,minimalPropertyAndPolicyHistory:true,historyAfterNativeReload:true,reloadZeroResend:true,clientClaimCount:0,otherClaimsUnchanged:true,businessWrites:4,productionEvidence:false},null,2));
});
