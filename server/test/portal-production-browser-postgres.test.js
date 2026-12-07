import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,writeFile,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { request as httpRequest } from 'node:http';
import { createHash,randomUUID } from 'node:crypto';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { createPortalWelcomeHandoff } from './portal-welcome-handoff-fixture.js';
import { execFileSync } from 'node:child_process';
import { chromium, nativeChromeExecutable } from './native-browser-runtime.js';
import { pool,admin } from './staff-shared-view-api-fixture.js';
import { createPortalPostgresTlsRelay } from './portal-postgres-tls-relay.js';
import { createPortalProductionPostgresFixture,portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import {syntheticAgencyLogoPng} from './agency-logo-fixture.js';
import {createPortalPublicLogoFixture} from './portal-public-logo-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';
const evidence=apiTestEvidenceDirectory(import.meta.url);

test('built public Portal uses production constructor, real PostgreSQL, local delivery worker, idempotent writes and revoked scope',async t=>{
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME);
  const directory=await mkdtemp(path.join(tmpdir(),'ocs-portal-pg-'));
  let fixture,relay,gateway,context,page,staff,welcomeFlow,logoFixture,logoSdk,ctaRaceTraffic=[];let releaseLogo;const logoGate=new Promise(resolve=>{releaseLogo=resolve;});let initialLogo=true;let releaseLateLogo;const lateLogoGate=new Promise(resolve=>{releaseLateLogo=resolve;});let holdLateLogo=false;let lateLogoEntered;const lateLogoReady=new Promise(resolve=>{lateLogoEntered=resolve;});let releaseBranding;const brandingGate=new Promise(resolve=>{releaseBranding=resolve;});let initialBranding=true;let losePostResponse=true;const events=[],errors=[],external=[],csp=[];
  let heldClaimsList=null;
  const holdNextClaimsList=()=>{let enter,release;const entered=new Promise(resolve=>{enter=resolve}),gate=new Promise(resolve=>{release=resolve;});heldClaimsList={enter,gate,release};return{entered,release};};
  const assets=new Map();async function collect(root){for(const item of await readdir(root,{withFileTypes:true})){const file=path.join(root,item.name);if(item.isDirectory())await collect(file);else assets.set(path.resolve(file),await readFile(file));}}
  await collect('dist');const artifactHashes=Object.fromEntries([...assets].map(([file,bytes])=>[path.relative(process.cwd(),file),createHash('sha256').update(bytes).digest('hex')]));
  t.after(async()=>{
    releaseBranding();releaseLogo();releaseLateLogo();heldClaimsList?.release?.();
    if(page)await writeFile(path.join(evidence,'terminal-observation.json'),JSON.stringify({url:page.url(),text:await page.locator('body').innerText().catch(()=>''),events,errors,external,csp,productionEvidence:false},null,2));
    await context?.close();if(gateway?.listening){gateway.closeAllConnections();await new Promise(resolve=>gateway.close(resolve));}await welcomeFlow?.close();await staff?.close();logoSdk?.dispose();await logoFixture?.close();await fixture?.close();await relay?.close();await rm(directory,{recursive:true,force:true});
  });
  const keyPath=path.join(directory,'key.pem'),certPath=path.join(directory,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyPath,'-out',certPath,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,DNS:ocs.example.invalid,IP:127.0.0.1'],{stdio:'ignore'});
  const key=await readFile(keyPath),cert=await readFile(certPath);const upstream=new URL(process.env.DATABASE_URL);
  relay=await createPortalPostgresTlsRelay({upstream,key,cert});
  gateway=https.createServer({key,cert},async(req,res)=>{
    try{
      const url=new URL(req.url,'https://ocs.example.invalid');
      if(url.pathname.startsWith('/v1/')){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks);
        const event={method:req.method,path:url.pathname};
        if(req.method==='POST'&&url.pathname.endsWith('/requests')){event.idempotencyDigest=createHash('sha256').update(req.headers['idempotency-key']??'').digest('hex');event.payloadDigest=createHash('sha256').update(raw).digest('hex');}
        if(url.pathname==='/v1/auth/portal/branding/logo')event.cookiePresent=Boolean(req.headers.cookie);
        events.push(event);
        // Actual API response over its HTTP listener. Only the explicit post-commit loss is injected.
        const {request}=await import('node:http');const result=await new Promise((resolve,reject)=>{
          const outgoing=request(new URL(req.url,fixture.upstream),{method:req.method,headers:{...req.headers}},incoming=>{const parts=[];incoming.on('data',part=>parts.push(part));incoming.on('error',reject);incoming.on('end',()=>resolve({status:incoming.statusCode,headers:incoming.headers,body:Buffer.concat(parts)}));});outgoing.on('error',reject);outgoing.end(raw);
        });event.status=result.status;
        if(req.method==='GET'&&url.pathname==='/v1/portal/claims'&&heldClaimsList){const hold=heldClaimsList;heldClaimsList=null;hold.enter();await hold.gate;}
        if(url.pathname==='/v1/auth/portal/branding'&&initialBranding){initialBranding=false;await brandingGate;}
        if(url.pathname==='/v1/auth/portal/branding/logo'&&result.status===200){if(initialLogo){initialLogo=false;await logoGate;}else if(holdLateLogo){holdLateLogo=false;lateLogoEntered();await lateLogoGate;}}
        if(url.pathname.startsWith('/v1/auth/portal/login/')&&result.status===200){const body=JSON.parse(result.body);event.synthetic=body.synthetic;event.channelSelectionRequired=body.channelSelectionRequired===true;event.deliveryStatus=body.deliveryStatus??null;event.demoCodePresent=Object.hasOwn(body,'demoCode');}
        if(req.method==='POST'&&url.pathname.endsWith('/requests')&&result.status===201&&losePostResponse){losePostResponse=false;event.gatewayFaultAfterActual201=true;event.clientStatus=502;res.writeHead(502,{'content-type':'application/problem+json','cache-control':'no-store'});res.end('{}');return;}
        const headers=Object.fromEntries(Object.entries(result.headers).filter(([name])=>!['connection','transfer-encoding','content-length'].includes(name)));
        res.writeHead(result.status,headers);res.end(result.body);return;
      }
      const file=path.resolve('dist',url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).slice(1));const bytes=assets.get(file);
      if(!bytes||!file.startsWith(path.resolve('dist')+path.sep)){res.writeHead(404);res.end();return;}
      const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'};res.writeHead(200,{'content-type':types[path.extname(file)]??'application/octet-stream'});res.end(bytes);
    }catch{if(!res.headersSent)res.writeHead(500);res.end();}
  });
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const origin=`https://ocs.example.invalid:${gateway.address().port}`;
  fixture=await createPortalProductionPostgresFixture({admin,upstream,tlsPort:relay.port,certificatePath:certPath,publicOrigin:origin,documentRoot:path.join(directory,'private')});
  fixture.upstream=await fixture.app.listen({host:'127.0.0.1',port:0});
  const publicName='T2321 <em>Agency</em>';
  await admin.query("UPDATE agencies SET display_name=$2,brand_color='#325577' WHERE id=$1",[ids.agency,publicName]);
  const probe=async(path,headers={})=>new Promise((resolve,reject)=>{const req=httpRequest(new URL(path,fixture.upstream),{headers:{host:new URL(origin).host,...headers}},response=>{const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,raw:Buffer.concat(chunks),body:Buffer.concat(chunks).toString()}));});req.on('error',()=>reject(new Error('Local public branding probe failed.')));req.end();});
  const originalConfig=await probe('/v1/auth/portal/configuration');assert.deepEqual(JSON.parse(originalConfig.body),{agencyId:ids.agency});
  const publicBrand=await probe('/v1/auth/portal/branding',{'x-ocs-agency-id':'22222222-2222-4222-8222-222222222222','x-ocs-demo-actor':'admin-b','x-forwarded-host':'foreign.example.invalid',cookie:'__Host-ocs_session=invalid'});
  assert.equal(publicBrand.status,200);assert.deepEqual(JSON.parse(publicBrand.body),{agencyId:ids.agency,displayName:publicName,brandColor:'#325577',version:1});assert.equal(publicBrand.headers['set-cookie'],undefined);assert.match(publicBrand.headers['cache-control'],/no-store/);assert.equal(publicBrand.headers['referrer-policy'],'no-referrer');
  for(const selector of ['agencyId=22222222-2222-4222-8222-222222222222','ready=true','version=1'])assert.equal((await probe('/v1/auth/portal/branding?'+selector)).status,400);
  assert.equal((await probe('/v1/auth/portal/branding',{host:'foreign.example.invalid','x-forwarded-host':new URL(origin).host})).status,404);
  await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[ids.agency]);assert.equal((await probe('/v1/auth/portal/branding')).status,404);await admin.query("UPDATE agencies SET status='active' WHERE id=$1",[ids.agency]);

  assert.equal((await probe('/v1/auth/portal/branding/logo')).status,404);
  staff=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:fixture.upstream,publicOrigin:origin,principalId:ids.actor});
  const verifiedLogoContext=await staff.sdk.readAgencyLogoContext(staff.membershipId,{current:()=>true});assert.equal(verifiedLogoContext.actorId,staff.principalId);assert.equal(verifiedLogoContext.agencyId,ids.agency);logoSdk=await staff.sdk.agencyLogo({actorId:verifiedLogoContext.actorId,membershipId:verifiedLogoContext.membershipId,current:()=>true,writable:()=>true});
  const logoSource=syntheticAgencyLogoPng('T2330 original Staff logo SDK intake'),logoKey=randomUUID();
  const logoCreation=await logoSdk.prepareCreation({key:logoKey,settingsVersion:1,bytes:logoSource});assert.equal(logoCreation.sourceSha256,createHash('sha256').update(logoSource).digest('hex'));assert.equal(logoCreation.sourceByteSize,logoSource.length);
  const uploadedLogo=await logoSdk.register(logoCreation);assert.equal(uploadedLogo.status,'quarantined');assert.equal(uploadedLogo.scanStatus,'pending');assert.notEqual(uploadedLogo.sha256,logoCreation.sourceSha256);assert.equal(Object.hasOwn(uploadedLogo,'storageKey'),false);
  for(const out of [await logoSdk.lookupCreation(logoCreation),await logoSdk.cancelCreation(logoCreation)]){assert.equal(out.state,'committed');assert.equal(out.asset.id,uploadedLogo.id);}
  const queuedLogo=await logoSdk.readScanLifecycle({assetId:uploadedLogo.id,assetVersion:uploadedLogo.version,sha256:uploadedLogo.sha256});assert.equal(queuedLogo.scan.state,'queued');assert.equal(queuedLogo.publicationAllowed,false);
  logoFixture=await createPortalPublicLogoFixture({admin,pool:fixture.preflight.database,privateStorageAdapter:fixture.privateStorageAdapter,agencyId:ids.agency,principalId:ids.actor,preparedAsset:uploadedLogo});

  const logoPublicationBody={assetId:uploadedLogo.id,assetVersion:uploadedLogo.version,sha256:uploadedLogo.sha256},logoPublicationKey=randomUUID();
  const logoPublishIntent=logoSdk.prepareCommand({kind:'publish',key:logoPublicationKey,settingsVersion:1,...logoPublicationBody});
  assert.equal((await logoSdk.readCurrent()).state,'none');assert.equal((await logoSdk.lookupCommand(logoPublishIntent)).outcome.state,'unknown');
  const publishedLogoCommand=await logoSdk.publish(logoPublishIntent);assert.equal(publishedLogoCommand.outcome.resultSettingsVersion,2);assert.equal(publishedLogoCommand.current.asset.id,uploadedLogo.id);assert.equal(JSON.stringify(publishedLogoCommand).includes(logoPublicationKey),false);
  for(const out of [await logoSdk.lookupCommand(logoPublishIntent),await logoSdk.cancelCommand(logoPublishIntent)])assert.deepEqual(out.outcome,publishedLogoCommand.outcome);
  const png=await probe('/v1/auth/portal/branding/logo',{'if-match':'"2"','x-ocs-agency-id':randomUUID()});assert.equal(png.status,200);assert.equal(createHash('sha256').update(png.raw).digest('hex'),logoFixture.asset.sha256);assert.equal(png.headers['content-type'],'image/png');assert.equal(png.headers.etag,'"2"');assert.equal(png.headers['x-ocs-agency-id'],ids.agency);assert.equal(png.headers['x-content-type-options'],'nosniff');assert.equal(png.headers['set-cookie'],undefined);assert.match(png.headers['cache-control'],/no-store/);assert.equal(png.headers['referrer-policy'],'no-referrer');
  const reads=fixture.logoReads;assert.equal((await probe('/v1/auth/portal/branding/logo',{'if-match':'"1"'})).status,412);assert.equal((await probe('/v1/auth/portal/branding/logo',{'if-match':'2'})).status,400);assert.equal((await probe('/v1/auth/portal/branding/logo?agencyId='+randomUUID())).status,400);assert.equal((await probe('/v1/auth/portal/branding/logo',{host:'foreign.example.invalid'})).status,404);assert.equal(fixture.logoReads,reads);

  context=await chromium.launchPersistentContext(path.join(directory,'chrome'),{executablePath:nativeChromeExecutable(),headless:true,ignoreHTTPSErrors:true,locale:'es-ES',viewport:{width:1024,height:1000},args:['--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP ocs.example.invalid 127.0.0.1']});
  page=context.pages()[0];page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(/Content Security Policy|Refused to execute|Refused to apply/.test(message.text()))csp.push(message.text());});
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin||['blob:','data:'].includes(url.protocol))return route.continue();external.push(url.origin);return route.abort();});
  await page.goto(origin+'/#portal');await page.locator('[name="claimNumber"]').waitFor();
  assert.equal(events.find(event=>event.path==='/v1/auth/portal/configuration').status,200);
  assert.equal(await page.evaluate(()=>typeof window.setSidebar),'undefined');
  await page.getByLabel('Número de claim',{exact:true}).fill('OCS-26-01482');await page.getByLabel('Código postal',{exact:true}).fill('32801');
  const retainedClaimField=await page.locator('[name="claimNumber"]').elementHandle();releaseBranding();await page.locator('[data-portal-agency-name]').getByText(publicName,{exact:true}).waitFor();assert.equal(await retainedClaimField.evaluate(el=>el.isConnected),true);assert.equal(await page.locator('[name="claimNumber"]').inputValue(),'OCS-26-01482');assert.equal(await page.locator('[name="zipCode"]').inputValue(),'32801');assert.equal(await page.locator('[data-portal-agency-name] em').count(),0);
  await page.waitForFunction(()=>getComputedStyle(document.body).getPropertyValue('--ocs-portal-brand').trim()==='#325577');
  await page.locator('[name="zipCode"]').focus();releaseLogo();await page.waitForFunction(()=>{const img=document.querySelector('[data-portal-agency-logo]');return img&&!img.hidden&&img.naturalWidth===2;});assert.equal(await retainedClaimField.evaluate(el=>el.isConnected),true);assert.equal(await page.locator('[name="zipCode"]').inputValue(),'32801');assert.equal(await page.locator('[name="zipCode"]').evaluate(el=>el===document.activeElement),true);const logo=page.locator('[data-portal-agency-logo]');assert.equal(await logo.getAttribute('alt'),'');assert.equal(await logo.getAttribute('role'),'presentation');assert.equal(await logo.evaluate(el=>el.tabIndex),-1);
  const brandingLayouts=[];for(const width of [320,768,1024,1440]){await page.setViewportSize({width,height:1000});const layout=await page.evaluate(()=>({width:innerWidth,documentWidth:document.documentElement.scrollWidth}));assert.ok(layout.documentWidth<=width+1);brandingLayouts.push(layout);}await page.screenshot({path:path.join(evidence,'real-pg-public-branding-login.png'),fullPage:true});await page.setViewportSize({width:1024,height:1000});
  await page.getByRole('button',{name:'Continuar',exact:true}).click();
  const channel=page.locator('[name="deliveryChannel"]');await channel.waitFor();assert.equal(await channel.inputValue(),'');assert.deepEqual(await channel.locator('option').evaluateAll(items=>items.map(item=>item.value)),['','email']);
  await channel.selectOption('email');await page.getByRole('button',{name:'Enviar código',exact:true}).click();await page.locator('[name="code"]').waitFor();
  const queued=(await admin.query("SELECT count(*)::int n FROM portal_delivery_outbox WHERE agency_id=$1 AND kind='portal_step_up' AND delivery_mode='provider' AND status='queued'",[ids.agency])).rows[0].n;assert.equal(queued,1);
  assert.equal((await fixture.worker.processOne()).status,'delivered');assert.equal(fixture.providerCalls,1);
  let code=fixture.takeCode();assert.ok(typeof code==='string'&&/^\d{6}$/.test(code),'local sink holds synthetic code privately');
  await page.locator('[name="code"]').fill(code).catch(()=>{throw Error('Verification input unavailable.');});code=null;
  await page.getByRole('button',{name:'Verificar y acceder',exact:true}).click();await page.getByRole('heading',{name:'OCS-26-01482',exact:true}).waitFor();
  const session=(await context.cookies()).find(cookie=>cookie.name==='__Host-ocs_portal_session');assert.ok(session?.httpOnly&&session.secure&&session.sameSite==='Strict','actual secure cookie attributes');
  assert.equal((await probe('/v1/agency/logo-publication',{cookie:session.name+'='+session.value})).status,401);
  assert.equal((await probe('/v1/agency/logo-publication/context',{cookie:session.name+'='+session.value})).status,401);
  await page.locator('article').filter({has:page.getByRole('heading',{name:'OCS-26-01482',exact:true})}).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();const panel=page.locator('[data-portal-claim-workspace]');
  await panel.getByText('Bienvenida sintética PG',{exact:true}).waitFor();await panel.getByText('Synthetic PG appointment',{exact:true}).waitFor();
  await panel.getByText('Synthetic precondition request',{exact:true}).waitFor();
  const welcomeCta=panel.getByRole('link',{name:'VER CLAIMS',exact:true});assert.equal(await welcomeCta.getAttribute('href'),'/#portal');
  const beforeCta=events.length;await welcomeCta.click();await panel.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement?.matches('[data-portal-claims-heading]'));
  const ctaReads=events.slice(beforeCta);assert.ok(ctaReads.length>=3);
  assert.ok(ctaReads.every(event=>event.method==='GET'&&(/^\/v1\/portal\/claims$|^\/v1\/portal\/claims\/[0-9a-f-]+\/scope$/i).test(event.path)),JSON.stringify(ctaReads));
  assert.equal(ctaReads.filter(event=>event.path==='/v1/portal/claims').length,1);
  assert.ok(ctaReads.some(event=>event.path==='/v1/portal/claims/'+ids.claim+'/scope'&&event.status===200));
  await page.locator('article').filter({has:page.getByRole('heading',{name:'OCS-26-01482',exact:true})}).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();
  await panel.getByText('Bienvenida sintética PG',{exact:true}).waitFor();await panel.getByText('Synthetic precondition request',{exact:true}).waitFor();

  const download=page.waitForEvent('download');await page.getByRole('button',{name:'Descargar: synthetic-estimate.pdf',exact:true}).click();const file=await download;const downloadPath=await file.path();assert.deepEqual(await readFile(downloadPath),fixture.bytes);
  await panel.getByLabel('Categoría',{exact:true}).selectOption('appointment');await panel.getByLabel('Asunto',{exact:true}).fill('T2315 actual PG request');await panel.getByLabel('Descripción',{exact:true}).fill('Synthetic request persisted through actual API');
  await panel.getByRole('button',{name:'Enviar solicitud',exact:true}).click();await panel.getByRole('button',{name:'Reintentar el mismo envío',exact:true}).waitFor();
  assert.equal((await admin.query("SELECT count(*)::int n FROM portal_requests WHERE agency_id=$1 AND title='T2315 actual PG request'",[ids.agency])).rows[0].n,1);
  await panel.getByRole('button',{name:'Reintentar el mismo envío',exact:true}).click();await panel.getByText('T2315 actual PG request',{exact:true}).waitFor();
  assert.equal((await admin.query("SELECT count(*)::int n FROM portal_requests WHERE agency_id=$1 AND title='T2315 actual PG request'",[ids.agency])).rows[0].n,1);
  const posted=events.filter(event=>event.method==='POST'&&event.path.endsWith('/requests'));assert.equal(posted.length,2);assert.equal(posted[0].idempotencyDigest,posted[1].idempotencyDigest);assert.equal(posted[0].payloadDigest,posted[1].payloadDigest);
  // Cross the actual Customer→Staff SDK/cookie→Calendar→Customer boundary without business DTO mocks.
  staff??=await createPortalStaffCookieFixture({admin,agencyId:ids.agency,upstream:fixture.upstream,publicOrigin:origin});
  const requestRow=(await admin.query("SELECT id,version,status FROM portal_requests WHERE agency_id=$1 AND title='T2315 actual PG request'",[ids.agency])).rows[0];
  const inbox=await staff.sdk.readPortalRequests(ids.claim);assert.ok(inbox.items.some(item=>item.id===requestRow.id));
  const reviewed=await staff.sdk.updatePortalRequest(ids.claim,requestRow.id,1,{status:'in_review',response:'<em>T2317 Staff public response</em>'},randomUUID());assert.equal(reviewed.version,2);
  const reloadPortal=async()=>{await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.getByRole('heading',{name:'OCS-26-01482',exact:true}).waitFor();await page.locator('article').filter({has:page.getByRole('heading',{name:'OCS-26-01482',exact:true})}).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();await panel.getByText('T2315 actual PG request',{exact:true}).waitFor();};
  await reloadPortal();const portalRequest=panel.locator('[data-portal-claim-part="requests"] .ocs-portal-record').filter({has:page.getByText('T2315 actual PG request',{exact:true})});
  await portalRequest.getByText('En revisión',{exact:true}).waitFor();await portalRequest.getByText('Respuesta de la agencia: <em>T2317 Staff public response</em>',{exact:true}).waitFor();assert.equal(await portalRequest.locator('em').count(),0);
  const priorAgency=await staff.sdk.readAgencyProfile();const renamedPublicName='T2337 <strong>Canonical Portal agency</strong>';const savedBranding=await staff.sdk.updateAgencyProfile(priorAgency.settingsVersion,{brandColor:'#774433',displayName:renamedPublicName},randomUUID());assert.equal(savedBranding.displayName,renamedPublicName);const renamedPublic=await probe('/v1/auth/portal/branding');assert.equal(JSON.parse(renamedPublic.body).displayName,renamedPublicName);assert.equal(JSON.parse(renamedPublic.body).version,savedBranding.settingsVersion);assert.deepEqual(Object.keys(JSON.parse(renamedPublic.body)).sort(),['agencyId','brandColor','displayName','version']);assert.equal(savedBranding.settingsVersion,priorAgency.settingsVersion+1);holdLateLogo=true;await reloadPortal();await lateLogoReady;const logoRetireIntent=logoSdk.prepareCommand({kind:'retire',key:randomUUID(),settingsVersion:savedBranding.settingsVersion,...logoPublicationBody});const retiredLogoCommand=await logoSdk.retire(logoRetireIntent);assert.equal(retiredLogoCommand.current.state,'retired');const historicalLogoCommand=await logoSdk.publish(logoPublishIntent);assert.deepEqual(historicalLogoCommand.outcome,publishedLogoCommand.outcome);assert.equal(historicalLogoCommand.current.state,'retired');assert.equal(historicalLogoCommand.current.settingsVersion,savedBranding.settingsVersion+1);await reloadPortal();await page.waitForFunction(()=>{const img=document.querySelector('[data-portal-agency-logo]');return img.hidden&&!img.hasAttribute('src');});releaseLateLogo();await page.waitForFunction(()=>getComputedStyle(document.body).getPropertyValue('--ocs-portal-brand').trim()==='#774433');assert.equal(await page.locator('[data-portal-agency-name]').textContent(),renamedPublicName);assert.equal(await page.locator('[data-portal-agency-name] strong').count(),0);await writeFile(path.join(evidence,'canonical-agency-name-facts.json'),JSON.stringify({actualStaffCookiePatch:true,publicProjectionExactlyFourFields:true,canonicalNameAndSharedVersionMatch:true,chromePortalShowsLiteralUpdatedName:true,noHtmlElementsFromAgencyLabel:true,noCorporateContactsInPublicProjection:true,productionEvidence:false},null,2));
  const scheduleKey=randomUUID(),scheduleFields={title:'T2317 actual Staff scheduled appointment',startsAt:new Date(Date.now()+2*86400000).toISOString(),endsAt:new Date(Date.now()+2*86400000+3600000).toISOString(),location:'T2317 synthetic local room',description:'Synthetic Staff scheduled the Customer request'};
  const scheduled=await staff.sdk.schedulePortalRequest(ids.claim,requestRow.id,2,scheduleFields,scheduleKey);assert.equal(scheduled.eventType,'appointment');
  const scheduleReplay=await staff.sdk.schedulePortalRequest(ids.claim,requestRow.id,2,scheduleFields,scheduleKey);assert.equal(scheduleReplay.id,scheduled.id);
  const scheduleIntent=await staff.sdk.readPortalWriteIntent(ids.claim,requestRow.id,'schedule',2,scheduleKey);assert.equal(scheduleIntent.state,'committed');assert.equal(scheduleIntent.recordId,scheduled.id);
  assert.equal((await admin.query('SELECT count(*)::int n FROM calendar_events WHERE agency_id=$1 AND id=$2',[ids.agency,scheduled.id])).rows[0].n,1);
  await reloadPortal();await portalRequest.getByText('Respondida',{exact:true}).waitFor();const publicAppointment=panel.locator('[data-portal-claim-part="appointments"] .ocs-portal-record').filter({has:page.getByText(scheduleFields.title,{exact:true})});
  await publicAppointment.getByText('Programada',{exact:true}).waitFor();await publicAppointment.getByText(scheduleFields.location,{exact:true}).waitFor();
  const changed=await staff.sdk.updateCalendarEvent(ids.claim,scheduled.id,1,{location:'T2317 actual changed room'},randomUUID());assert.equal(changed.version,2);
  await reloadPortal();await publicAppointment.getByText('T2317 actual changed room',{exact:true}).waitFor();
  const cancelled=await staff.sdk.cancelCalendarEvent(ids.claim,scheduled.id,2,randomUUID());assert.equal(cancelled.status,'cancelled');
  await reloadPortal();await publicAppointment.getByText('Cancelada',{exact:true}).waitFor();await portalRequest.getByText(/La cita fue cancelada por la agencia/).waitFor();
  const facts=async()=>(await admin.query('SELECT (SELECT version FROM portal_requests WHERE agency_id=$1 AND id=$2) request_version,(SELECT version FROM calendar_events WHERE agency_id=$1 AND id=$3) event_version,(SELECT count(*)::int FROM calendar_events WHERE agency_id=$1) event_count,(SELECT count(*)::int FROM audit_events WHERE agency_id=$1) audit_count',[ids.agency,requestRow.id,scheduled.id])).rows[0];
  const beforeStaffRevocation=await facts();await staff.revoke();await assert.rejects(logoSdk.lookupCommand(logoPublishIntent),failure=>failure.status===401);await assert.rejects(logoSdk.readCurrent(),failure=>failure.code==='STAFF_AGENCY_LOGO_CONTEXT_CHANGED');await assert.rejects(staff.sdk.readPortalRequest(ids.claim,requestRow.id),failure=>failure.status===401);await assert.rejects(staff.sdk.updatePortalRequest(ids.claim,requestRow.id,beforeStaffRevocation.request_version,{status:'closed'},randomUUID()),failure=>failure.status===401);assert.deepEqual(await facts(),beforeStaffRevocation);
  await reloadPortal();await publicAppointment.getByText('Cancelada',{exact:true}).waitFor();
  const authors=(await admin.query("SELECT event_type,actor_id FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type IN ('portal_request.created','portal_request.updated') ORDER BY occurred_at,id",[ids.agency,requestRow.id])).rows;
  const publicAuthor=authors.find(row=>row.event_type==='portal_request.created');assert.ok(publicAuthor&&publicAuthor.actor_id!==staff.principalId);assert.ok(authors.filter(row=>row.event_type==='portal_request.updated').every(row=>row.actor_id===staff.principalId));
  await writeFile(path.join(evidence,'staff-calendar-handoff-facts.json'),JSON.stringify({actualCustomerBrowserCreate:true,staffSessionSqlFixtureNotOidcLogin:true,actualStaffOpaqueCookieAndProductionAuthorization:true,originalStaffSdkAndApiNoActorOverride:true,customerSawReviewLiteralResponse:true,actualStaffScheduledAndReplayedSingleCalendarEvent:true,originalStaffWriteIntentCommitted:true,customerSawScheduledUpdatedCancelledAppointmentAndResponse:true,staffRevocationDeniedReadAndWriteWithoutBusinessMutation:true,customerSessionIndependentOfStaffRevocation:true,distinctCustomerStaffAuditAttribution:true,finalBusinessFacts:beforeStaffRevocation,staffWire:staff.wire,productionEvidence:false},null,2));
  // Welcome configuration and independent approval must reach this same public renderer through actual APIs.
  const deliveriesBefore=(await admin.query('SELECT count(*)::int n FROM portal_delivery_outbox WHERE agency_id=$1',[ids.agency])).rows[0].n;
  welcomeFlow=await createPortalWelcomeHandoff({admin,agencyId:ids.agency,clientId:ids.client,holderId:ids.holder,sourceClaimId:ids.claim,upstream:fixture.upstream,publicOrigin:origin});
  const openWelcomeClaim=async()=>{await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.getByRole('heading',{name:welcomeFlow.reference,exact:true}).waitFor();await page.locator('article').filter({has:page.getByRole('heading',{name:welcomeFlow.reference,exact:true})}).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();};
  await openWelcomeClaim();await panel.getByText('No hay mensajes disponibles.',{exact:true}).waitFor();assert.equal(await panel.getByText(welcomeFlow.copy.subjectEs,{exact:true}).count(),0);
  const pendingWelcome=await welcomeFlow.reviseAndSubmit();
  await openWelcomeClaim();await panel.getByText('No hay mensajes disponibles.',{exact:true}).waitFor();assert.equal(await panel.getByText(welcomeFlow.copy.subjectEs,{exact:true}).count(),0);
  const approvedWelcome=await welcomeFlow.approve(pendingWelcome);assert.equal(approvedWelcome.decidedBy,welcomeFlow.reviewer.principalId);assert.equal(approvedWelcome.createdBy,welcomeFlow.author.principalId);
  await openWelcomeClaim();await panel.getByText(welcomeFlow.copy.subjectEs,{exact:true}).waitFor();await panel.getByText(welcomeFlow.copy.contentEs,{exact:true}).waitFor();assert.equal(await panel.locator('.ocs-portal-message strong strong').count(),0);assert.equal(await panel.getByRole('link',{name:'VER CLAIMS',exact:true}).getAttribute('href'),'/#portal');
  await page.getByLabel('Idioma',{exact:true}).selectOption('en');await panel.getByText(welcomeFlow.copy.subject,{exact:true}).waitFor();await panel.getByText(welcomeFlow.copy.content,{exact:true}).waitFor();assert.equal(await panel.locator('.ocs-portal-message p strong').count(),0);
  await page.getByLabel('Language',{exact:true}).selectOption('es');await panel.getByText(welcomeFlow.copy.subjectEs,{exact:true}).waitFor();
  await welcomeFlow.reviseFutureTemplate();await openWelcomeClaim();await panel.getByText(welcomeFlow.copy.subjectEs,{exact:true}).waitFor();await panel.getByText(welcomeFlow.copy.contentEs,{exact:true}).waitFor();
  const raceCta=panel.getByRole('link',{name:'VER CLAIMS',exact:true});assert.equal(await raceCta.getAttribute('href'),'/#portal');
  const raceStart=events.length,claimsHold=holdNextClaimsList();t.after(()=>claimsHold.release());await raceCta.click();await panel.waitFor({state:'detached'});await claimsHold.entered;
  assert.equal(await page.evaluate(()=>document.activeElement.matches('[data-portal-claims-heading]')),false,'focus waits until the current claim list is revalidated');
  const revokedClaimId=welcomeFlow.claim.id;
  assert.equal((await admin.query('DELETE FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 AND policyholder_id=$3',[ids.agency,revokedClaimId,ids.holder])).rowCount,1);
  claimsHold.release();
  await page.waitForFunction(()=>document.activeElement?.matches('[data-portal-claims-heading]'));
  await page.getByRole('heading',{name:'T2315-REVOKED-LINK',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:welcomeFlow.reference,exact:true}).count(),0,'a late list row whose Claim link was withdrawn is never adopted');
  assert.equal(await page.getByText(welcomeFlow.copy.subjectEs,{exact:true}).count(),0,'the removed Claim does not restore cached approved Welcome');
  ctaRaceTraffic=events.slice(raceStart);assert.ok(ctaRaceTraffic.length>=5);
  assert.ok(ctaRaceTraffic.every(event=>event.method==='GET'&&(/^\/v1\/portal\/claims$|^\/v1\/portal\/claims\/[0-9a-f-]+\/scope$/i).test(event.path)),JSON.stringify(ctaRaceTraffic));
  assert.equal(ctaRaceTraffic.filter(event=>event.path==='/v1/portal/claims').length,2,'the stale page is replaced by one fresh first-page read');
  assert.ok(ctaRaceTraffic.some(event=>event.path==='/v1/portal/claims/'+revokedClaimId+'/scope'&&event.status===404));
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)',[ids.agency,revokedClaimId,ids.holder]);
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.getByRole('heading',{name:welcomeFlow.reference,exact:true}).waitFor();
  await page.locator('article').filter({has:page.getByRole('heading',{name:welcomeFlow.reference,exact:true})}).getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).click();
  await panel.getByText(welcomeFlow.copy.subjectEs,{exact:true}).waitFor();await panel.getByText(welcomeFlow.copy.contentEs,{exact:true}).waitFor();
  await writeFile(path.join(evidence,'welcome-cta-revalidation-facts.json'),JSON.stringify({actualWelcomeCtaClick:true,delayedPortalListRead:true,claimLinkWithdrawnBeforeResponseReleased:true,staleListRowDroppedAfterScope404:true,freshFirstPageReadAfterRevocation:true,removedClaimAndCachedWelcomeAbsent:true,headingFocusedAfterCurrentRead:true,onlyReadRequests:ctaRaceTraffic,writeRequests:0,temporaryFixtureLinkRestored:true,productionEvidence:false},null,2));
  assert.equal((await admin.query('SELECT count(*)::int n FROM portal_delivery_outbox WHERE agency_id=$1',[ids.agency])).rows[0].n,deliveriesBefore);assert.equal(fixture.providerCalls,1);
  const welcomeSql=(await admin.query("SELECT count(*)::int n,min(status) status,min(version) version FROM approval_requests WHERE agency_id=$1 AND claim_id=$2 AND action_type='email_draft'",[ids.agency,welcomeFlow.claim.id])).rows[0];assert.deepEqual(welcomeSql,{n:1,status:'approved',version:4});
  await page.screenshot({path:path.join(evidence,'real-pg-welcome-approved.png'),fullPage:true});
  await writeFile(path.join(evidence,'welcome-approval-handoff-facts.json'),JSON.stringify({originalStaffEditorAndSdkWithActualCookies:true,staffSessionsSqlPreconditionsNotOidc:true,actualClaimCreateAndReplaySingleAutomaticWelcome:true,templateInterpolatedIntoOriginalDraft:true,customerCannotSeeDraftOrPending:true,creatorDecisionRejected409:true,independentReviewerApprovalAndReplay:true,customerReadsReviewedLiteralSpanishAndEnglish:true,canonicalWelcomeCta:true,futureTemplateDoesNotRewriteApprovedSnapshot:true,noAdditionalDeliveryOutboxOrProviderCalls:true,welcomeSql,authorWire:welcomeFlow.author.wire,reviewerWire:welcomeFlow.reviewer.wire,productionEvidence:false},null,2));
  await reloadPortal();await publicAppointment.getByText('Cancelada',{exact:true}).waitFor();
  await page.screenshot({path:path.join(evidence,'real-pg-workspace.png'),fullPage:true});
  await page.reload();await page.getByRole('heading',{name:'OCS-26-01482',exact:true}).waitFor();assert.ok(events.some(event=>event.path==='/v1/auth/portal/session'&&event.status===200));
  // Actual permission change withdraws private panels after the next read, without business response mocks.
  await admin.query('UPDATE agency_portal_visibility_policies SET show_progress=false,show_documents=false,allow_requests=false,allow_appointments=false,allow_support=false,version=version+1 WHERE agency_id=$1',[ids.agency]);
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.getByRole('heading',{name:'OCS-26-01482',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Ver mensajes, solicitudes y citas',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Descargar: synthetic-estimate.pdf',exact:true}).count(),0);
  await admin.query('UPDATE agency_portal_visibility_policies SET show_progress=true,show_documents=true,allow_requests=true,allow_appointments=true,allow_support=true,version=version+1 WHERE agency_id=$1',[ids.agency]);
  await page.getByRole('heading',{name:'T2315-REVOKED-LINK',exact:true}).waitFor();
  await admin.query('DELETE FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 AND policyholder_id=$3',[ids.agency,fixture.unlinkedClaimId,ids.holder]);
  await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.getByRole('heading',{name:'OCS-26-01482',exact:true}).waitFor();
  await page.getByRole('heading',{name:'T2315-REVOKED-LINK',exact:true}).waitFor({state:'detached'});
  assert.equal((await admin.query('SELECT count(*)::int n FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$2 AND policyholder_id=$3',[ids.agency,fixture.unlinkedClaimId,ids.holder])).rows[0].n,0);
  const unlinkedStatus=await new Promise((resolve,reject)=>{const probe=httpRequest(new URL(`/v1/portal/claims/${fixture.unlinkedClaimId}/welcome?language=es`,fixture.upstream),{headers:{host:new URL(origin).host,cookie:`${session.name}=${session.value}`}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});probe.on('error',()=>reject(new Error('Local unlinked-claim HTTP probe failed.')));probe.end();});assert.equal(unlinkedStatus,404);
  await page.getByRole('button',{name:'Cerrar sesión',exact:true}).click();await page.locator('[name="claimNumber"]').waitFor();assert.equal((await context.cookies()).some(cookie=>cookie.name.startsWith('__Host-ocs_portal_')),false);
  await admin.query("UPDATE portal_provider_credentials SET status='revoked',version=version+1 WHERE agency_id=$1 AND provider='gmail'",[ids.agency]);
  await page.getByLabel('Número de claim',{exact:true}).fill('OCS-26-01482');await page.getByLabel('Código postal',{exact:true}).fill('32801');await page.getByRole('button',{name:'Continuar',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Para continuar, confirma el cierre del acceso anterior.'}).waitFor();
  assert.equal((await admin.query("SELECT count(*)::int n FROM portal_delivery_outbox WHERE agency_id=$1 AND kind='portal_step_up'",[ids.agency])).rows[0].n,1);
  assert.equal(await page.locator('[name=\"code\"]').count(),0);
  assert.ok(events.some(event=>event.path.startsWith('/v1/auth/portal/login/')&&event.status===503));
  await page.getByRole('button',{name:'Cerrar sesión',exact:true}).click();await page.locator('[name=\"claimNumber\"]').waitFor();assert.equal((await context.cookies()).some(cookie=>cookie.name.startsWith('__Host-ocs_portal_')),false);
  const logins=events.filter(event=>event.path.startsWith('/v1/auth/portal/login/')&&event.status===200);assert.equal(logins.length,2);assert.ok(logins.every(event=>event.synthetic===false&&!event.demoCodePresent));assert.ok(logins.some(event=>event.deliveryStatus==='queued'));
  assert.ok(relay.handshakes>0);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(csp,[]);
  assert.ok(events.filter(e=>e.path==='/v1/auth/portal/branding/logo').length>=3);assert.ok(events.filter(e=>e.path==='/v1/auth/portal/branding/logo').every(e=>e.cookiePresent===false));assert.equal(await logo.getAttribute('src'),null);
  await writeFile(path.join(evidence,'staff-logo-sdk-facts.json'),JSON.stringify({originalLazyStaffLogoSdkOverActualStaffCookieHttp:true,actualPrincipalContextReadFromServerBeforeSdkConstruction:true,nodeSdkInHarnessNotAdminEditorUi:true,originalSourceDigestAndCanonicalDigestDistinct:true,scopedCreationAndCommandReferencesNeverForwardActorOrMembership:true,allNineLogoOperationsUseSdk:true,server401ClosesSdkAndPreventsAnyFurtherRequest:true,historicalPublishReplayAfterRetirementRetainsOutcomeAndCurrentRetired:true,privateScanStillExplicitMockPrecondition:true,currentPortalChromeAndExistingHandoffsPreserved:true,staffSessionsSqlNotOidc:true,productionEvidence:false},null,2));
  await writeFile(path.join(evidence,'admin-logo-publication-facts.json'),JSON.stringify({actualStaffCookieProductionHttpCurrentPublishRetireLookupCancel:true,intakeAlsoActualStaffHttp:true,initialUnknownThenCommittedReceiptAndCancelNoUndo:true,originalPublishReplayAfterRetirementKeepsHistoricalOutcomeAndCurrentRetired:true,portalCookieCannotReadAdminPublication:true,publicPortalRetirementAndLateResponseIsolationPreserved:true,staffSessionSqlNotOidc:true,explicitMockCleanScanNotProduction:true,productionEvidence:false},null,2));
  await writeFile(path.join(evidence,'admin-logo-intake-facts.json'),JSON.stringify({actualStaffCookieAndPinnedProductionConstructorHttp:true,originalPngUploadedAndCanonicalFingerprintDifferent:true,privateQuarantineMetadataWithoutStorageKey:true,creationLookupAndCancelAfterCommitPreserveSameAsset:true,scanQueuedMetadataOnlyNoPublication:true,actualPortalLaterReceivesSeparatelyPublishedCleanLogo:true,staffSessionSqlNotOidc:true,explicitMockCleanAvNotProduction:true,productionEvidence:false},null,2));
  await writeFile(path.join(evidence,'public-logo-facts.json'),JSON.stringify({actualStaffCookieHttpIntakeNotEditor:true,actualStaffCookieHttpPublicationRetirementAndReplayNotEditor:true,explicitMockCleanScannerNotProductionAv:true,actualPinnedProductionHttpPngAndExactHash:true,staleIfMatchBeforeStorage:true,noCookieOnEveryPublicLogoRequest:true,delayedImageKeepsOriginalFormAndFocus:true,decorativeImageNotTabbable:true,retirement404AndLateResponseCannotRestoreImage:true,brandingLayouts,productionEvidence:false},null,2));
  await writeFile(path.join(evidence,'public-branding-facts.json'),JSON.stringify({productionPinnedHostAndRlsPublicProjection:true,minimalFourFieldsNoPrivateData:true,authConfigurationStillOnlyAgencyId:true,foreignSelectors400AndHost404:true,suspendedAgency404:true,noCookieFromPublicMetadata:true,literalAgencyNameNoMarkup:true,lateInitialBrandingKeepsTypedFormAndOriginalInputNode:true,actualStaffCookieSdkUpdateSeenInPublicPortalOnExplicitRefresh:true,brandingLayouts,productionEvidence:false},null,2));
  await writeFile(path.join(evidence,'real-pg-facts.json'),JSON.stringify({actualBuiltChrome:true,productionConstructorWithRealPgPool:true,applicationRoleSchemaAndSignedAgencyBindingVerified:true,clientDatabaseTlsVerifyFullLocalEdge:true,databaseLastHopLoopbackPlaintext:true,httpsSelfSignedLocalOnly:true,realSqlReadinessFromSyntheticCredentialMetadata:true,realDedicatedWorkerLeaseDecryptFinish:true,localProviderSinkOnly:true,providerCalls:fixture.providerCalls,otpNeverPersistedOrReturnedByApi:true,actualCookieHttpOnlySecureStrict:true,actualWelcomeRequestsAppointmentsAndDocumentBytes:true,actual201ResponseLostThenIdempotentRetrySingleDbRow:true,sameWireIdempotencyAndPayloadDigests:true,welcomeCtaClosesDetailThenRevalidatesAndFocusesClaims:true,welcomeCtaReadEventsOnly:ctaReads,delayedWelcomeClaimRevocationDropsStaleRowAndCache:true,welcomeCtaRevocationTrafficOnly:ctaRaceTraffic,customerStaffCalendarHandoffWithActualCookieSdk:true,welcomeConfigurationIndependentApprovalCustomerRead:true,actualPublicAgencyBrandingAndStaffColorUpdate:true,actualVisibilityAndLinkRevocation:true,unlinkedGet404WithVisibilityRestored:true,revokedCredentialPreventsNewChallenge:true,sessionRestoreAndLogout:true,artifactHashes,events,errors,external,csp,productionEvidence:false},null,2));
});
