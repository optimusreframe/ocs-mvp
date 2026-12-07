import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer,request as httpRequest} from 'node:http';
import {createServer as createViteServer} from 'vite';
import {chromium,nativeChromeExecutable} from './native-browser-runtime.js';
import {pool,admin} from './staff-shared-view-api-fixture.js';
import {buildApp} from '../app.js';
import {fingerprintPortalContact} from '../notifications/portal-contact-fingerprint.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
const root=fileURLToPath(new URL('../../',import.meta.url)),evidence=apiTestEvidenceDirectory(import.meta.url);
const agency='11111111-1111-4111-8111-111111111111',client='21111111-1111-4111-8111-111111111111';
for(const [method,channel] of [['claim_zip','email'],['contact_zip_last_name','sms']])test('Actual global DEV Portal '+method+' chooses verified '+channel+', verifies real cookie session and logs out',async t=>{
 assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME,'Fixed demo records require the owned dedicated snapshot runner');
 const syntheticKey={keyId:'t2309-synthetic',key:Buffer.alloc(32,29)},emailFingerprint=Buffer.from(fingerprintPortalContact('email','client-a@example.invalid',syntheticKey).fingerprint,'hex'),phoneFingerprint=Buffer.from(fingerprintPortalContact('sms','+15555550136',syntheticKey).fingerprint,'hex');
 await admin.query("UPDATE clients SET phone='+15555550136' WHERE agency_id=$1 AND id=$2",[agency,client]);
 await admin.query("UPDATE clients SET email_verification_status='verified',email_verified_at=now(),email_verified_fingerprint=$3,email_verification_key_id=$5,phone_verification_status='verified',phone_verified_at=now(),phone_verified_fingerprint=$4,phone_verification_key_id=$5 WHERE agency_id=$1 AND id=$2",[agency,client,emailFingerprint,phoneFingerprint,syntheticKey.keyId]);
 const app=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000});
 const directory=await mkdtemp(path.join(tmpdir(),'ocs-portal-login-'));let vite,gateway,context,page,code;const events=[],errors=[],externalBlocked=[],modules=[];
 t.after(async()=>{await writeFile(path.join(evidence,method+'-observations.json'),JSON.stringify({events,errors,externalBlocked,modules,alert:page?await page.locator('#portal .portal-demo-login [role=alert]').allTextContents().catch(()=>[]):[],productionEvidence:false},null,2));if(context)await context.close();if(vite)await vite.close();if(gateway?.listening){gateway.closeAllConnections();await new Promise(r=>gateway.close(r))}await app.close();await rm(directory,{recursive:true,force:true})});
 const upstream=await app.listen({host:'127.0.0.1',port:0});
 vite=await createViteServer({root,configFile:path.join(root,'vite.config.js'),cacheDir:path.join(directory,'vite-cache'),base:'/',server:{middlewareMode:true,hmr:false,proxy:{}},logLevel:'error'});
 gateway=createServer(async(req,res)=>{try{const u=new URL(req.url,'http://127.0.0.1');if(['/','/src/bootstrap.js','/src/full-demo.js'].includes(u.pathname))modules.push(u.pathname);
  if(u.pathname.startsWith('/v1/')||u.pathname==='/healthz'){const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks),entry={method:req.method,path:u.pathname};events.push(entry);
   // Preserve the browser's same-origin Host and every separate Set-Cookie header.
   const response=await new Promise((resolve,reject)=>{const outgoing=httpRequest(new URL(req.url,upstream),{method:req.method,headers:{...req.headers}},incoming=>{const parts=[];incoming.on('data',c=>parts.push(c));incoming.on('error',reject);incoming.on('end',()=>resolve({status:incoming.statusCode,headers:incoming.headers,bytes:Buffer.concat(parts)}))});outgoing.on('error',reject);outgoing.end(body)});entry.status=response.status;const bytes=response.bytes;
   if(u.pathname.startsWith('/v1/auth/portal/login/')&&response.status===200){const value=JSON.parse(bytes);if(value.demoCode)code=value.demoCode;entry.channelSelectionRequired=value.channelSelectionRequired===true;entry.stepUpRequired=value.stepUpRequired===true;entry.deliveryChannel=value.deliveryChannel??null;entry.synthetic=value.synthetic;entry.externalServices=value.externalServices;}
   const headers=Object.fromEntries(Object.entries(response.headers).filter(([k])=>!['connection','transfer-encoding','content-encoding','content-length'].includes(k)));
   if(!res.destroyed){res.writeHead(response.status,headers);res.end(bytes)}return}
  if(/(^|\/)(Airtable|AUDITORIA_LOCAL_)[^/]*(\/|$)/i.test(u.pathname)||/\.(csv|md|zip|pdf)$/i.test(u.pathname)){res.writeHead(404);res.end();return}vite.middlewares(req,res,()=>{res.writeHead(404);res.end()});
 }catch{if(!res.destroyed&&!res.writableEnded){res.writeHead(500);res.end()}}});await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
 context=await chromium.launchPersistentContext(path.join(directory,'chrome'),{executablePath:nativeChromeExecutable(),headless:true,viewport:{width:1280,height:1000},locale:'es-ES',args:['--no-first-run','--no-default-browser-check']});page=context.pages()[0];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='127.0.0.1'||['data:','blob:'].includes(u.protocol))return route.continue();externalBlocked.push(u.origin);return route.abort()});
 await page.goto('http://127.0.0.1:'+gateway.address().port);await page.locator('[data-action="skip-onboarding"]').click();await page.locator('.app-boot-overlay').waitFor({state:'detached'});await page.locator('#roleSwitcher').selectOption('Customer');
 const gate=page.locator('#portal .portal-demo-login');await gate.waitFor({state:'visible'});await gate.locator('[data-portal-demo-login-method="'+method+'"]').click();
 const syntheticClaimId='61111111-1111-4111-8111-111111111111';
 const syntheticClaimNumber='Faß1';
 if(method==='claim_zip'){
  const setFixtureNumber=async value=>{
   const changed=await admin.query('UPDATE claims SET claim_number=$3 WHERE agency_id=$1 AND id=$2 RETURNING claim_number',[agency,syntheticClaimId,value]);
   assert.deepEqual(changed.rows,[{claim_number:value}]);
  };
  await setFixtureNumber('---');
  await gate.locator('[name="claimNumber"]').fill('---');
  await gate.locator('[name="zipCode"]').fill('32801');
  const denied=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/auth/portal/login/'+agency);
  await gate.locator('[type="submit"]').click();
  assert.equal((await denied).status(),401);
  await gate.getByRole('alert').filter({hasText:'No encontramos esa combinación'}).waitFor();
  assert.equal(await gate.locator('[name="deliveryChannel"]').count(),0);
  assert.equal((await context.cookies()).some(cookie=>cookie.name.startsWith('__Host-ocs_portal_')),false);
  await setFixtureNumber(syntheticClaimNumber);
  await gate.locator('[name="claimNumber"]').fill(syntheticClaimNumber);
 }else{await gate.locator('[name="contact"]').fill('client-a@example.invalid');await gate.locator('[name="lastName"]').fill('DEMO')}
 await gate.locator('[name="zipCode"]').fill('32801');await gate.locator('[type="submit"]').click();await gate.locator('[name="deliveryChannel"]').waitFor();
 assert.deepEqual(await gate.locator('[name="deliveryChannel"] option').evaluateAll(items=>items.map(x=>x.value)),['','email','sms']);assert.equal(await gate.locator('[name="deliveryChannel"]').inputValue(),'');assert.match(await gate.locator('[name="deliveryChannel"]').innerText(),/••/);
 const beforeChoice=events.filter(e=>e.method==='POST').length;await gate.locator('[type="submit"]').click();await gate.getByRole('alert').filter({hasText:'Elige uno de los canales verificados disponibles.'}).waitFor();assert.equal(events.filter(e=>e.method==='POST').length,beforeChoice);assert.equal(events.filter(e=>e.stepUpRequired).length,0);await gate.locator('[name="deliveryChannel"]').selectOption(channel);await gate.locator('[type="submit"]').click();await gate.locator('[name="verificationCode"]').waitFor();assert.match(code,/^\d{6}$/);
 const challenge=(await context.cookies()).find(c=>c.name==='__Host-ocs_portal_challenge');assert.ok(challenge?.httpOnly&&challenge.secure&&challenge.sameSite==='Strict');assert.equal((await context.cookies()).some(c=>c.name==='__Host-ocs_portal_session'),false);
 await gate.locator('[name="verificationCode"]').fill(String((Number(code)+1)%1000000).padStart(6,'0'));await gate.locator('[type="submit"]').click();await gate.getByRole('alert').filter({hasText:'No se pudo verificar el código.'}).waitFor();assert.equal((await context.cookies()).some(c=>c.name==='__Host-ocs_portal_session'),false);
 const claimsResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/portal/claims'&&r.status()===200);await gate.locator('[name="verificationCode"]').fill(code);code=null;await gate.locator('[type="submit"]').click();await gate.waitFor({state:'detached'});const listedClaims=await claimsResponse;await listedClaims.finished();
 if(method==='claim_zip')assert.ok((await listedClaims.json()).items.some(item=>item.id===syntheticClaimId && item.claimNumber===syntheticClaimNumber));
 const session=(await context.cookies()).find(c=>c.name==='__Host-ocs_portal_session');assert.ok(session?.httpOnly&&session.secure&&session.sameSite==='Strict');assert.equal((await context.cookies()).some(c=>c.name==='__Host-ocs_portal_challenge'),false);
 await page.reload();await page.locator('#portal [data-demo-portal-logout]').filter({visible:true}).first().waitFor();assert.ok(events.some(e=>e.path==='/v1/auth/portal/session'&&e.status===200));
 const logoutResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/auth/portal/logout'&&r.status()===204);await page.locator('#portal [data-demo-portal-logout]').filter({visible:true}).first().click();await(await logoutResponse).finished();await gate.locator('input').first().waitFor({state:'visible'});assert.equal((await context.cookies()).some(c=>c.name.startsWith('__Host-ocs_portal_')),false);assert.ok(events.some(e=>e.path==='/v1/auth/portal/logout'&&e.status===204));
 assert.deepEqual(errors,[]);assert.deepEqual(externalBlocked,[]);for(const p of ['/','/src/bootstrap.js','/src/full-demo.js'])assert.ok(modules.includes(p));assert.equal(events.filter(e=>e.stepUpRequired).length,1);assert.equal(events.find(e=>e.stepUpRequired).deliveryChannel,channel);const logins=events.filter(e=>e.path.startsWith('/v1/auth/portal/login/'));
 assert.deepEqual(logins.map(e=>e.status),method==='claim_zip'?[401,200,200]:[200,200]);
 assert.ok(logins.filter(e=>e.status===200).every(e=>e.synthetic===true&&e.externalServices===false));
 await page.screenshot({path:path.join(evidence,method+'-signed-out.png'),fullPage:true});await writeFile(path.join(evidence,method+'-facts.json'),JSON.stringify({actualChrome:true,actualIndexBootstrapFullDemo:true,actualApiPostgres:true,dedicatedSeedSnapshot:true,method,chosenChannel:channel,channelInitiallyUnselected:true,emptyChoiceCreatesNoChallenge:true,incorrectCodeDenied:true,realHttpOnlySecureCookies:true,sessionRestoredAfterReload:true,logoutClearedCookies:true,externalBlocked,errors,events,modules,synthetic:true,productionEvidence:false},null,2));
});
