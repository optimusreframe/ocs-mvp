import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { admin } from './staff-shared-view-api-fixture.js';
import { portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { createPortalPublicLogoFixture } from './portal-public-logo-fixture.js';
import { createStaffBrowserFixture } from './staff-dedicated-browser-fixture.js';
import { syntheticAgencyLogoPng } from './agency-logo-fixture.js';
import { createAgencyLogoAssetRepository } from '../branding/logo-assets.js';
import { createAgencyLogoPublicationRepository } from '../branding/logo-publication.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { prepareAgencyLogoPng } from '../branding/logo-image.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const hash = value => createHash('sha256').update(value).digest('hex');
const contentTypes = Object.freeze({
  '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.json':'application/json; charset=utf-8',
  '.png':'image/png', '.ico':'image/x-icon', '.woff2':'font/woff2',
});
const logoPath = '/v1/auth/portal/branding/logo';
const publicationPath = '/v1/agency/logo-publication';

test('dedicated Staff logo lifecycle uses current authority, the shared settings version and the same tenant Portal projection', { timeout:240000 }, async t => {
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME, 'native runner provides a clean isolated PostgreSQL template');
  const portalBundle = process.env.OCS_NATIVE_PORTAL_BUNDLE_ID;
  assert.match(portalBundle ?? '', /^[a-f0-9]{20}$/, 'native runner identifies the mixed Portal bundle separately from Staff');
  const portalArtifact = path.resolve(projectRoot, '.local-release/ocs-' + portalBundle + '/dist');
  const portalManifest = JSON.parse(await readFile(path.join(portalArtifact, '../bundle-manifest.json'), 'utf8'));
  assert.equal(portalManifest.bundleId, portalBundle);
  const portalPacked = new Map(portalManifest.files.map(file => [file.path, file.sha256]));

  const run = await createStaffBrowserFixture(t, evidence, { useProductionRateLimit:true, locale:'es-ES' });
  const { page:adjusterPage, session:adjusterSession, origin, fixture, hashes:staffHashes, bundle:staffBundle,
    events, errors, external, loseWriteAcknowledgement, holdResponse, reserveReadWindow } = run;
  const staffApi = 'http://127.0.0.1:' + fixture.app.server.address().port;
  const manager = await createPortalStaffCookieFixture({ admin, agencyId:ids.agency, upstream:staffApi, publicOrigin:origin, role:'agency_admin' });
  const browser = adjusterPage.context().browser();
  const adminContext = await browser.newContext({ ignoreHTTPSErrors:true, locale:'es-ES', viewport:{width:320,height:900} });
  const englishAdminContext = await browser.newContext({ ignoreHTTPSErrors:true, locale:'en-US', viewport:{width:320,height:900} });
  const portalContext = await browser.newContext({ ignoreHTTPSErrors:true, locale:'es-ES', viewport:{width:320,height:900} });
  const portalHashes = {}, portalResponses = [], browserErrors = [], cspErrors = [];
  let adminPage, englishAdminPage, portalPage, scanFixture, secondAgencyScan, secondStorageRoot;
  const brandingAccessibility=[];
  const captured = { profilePatches:[], creations:[], publications:[], retirements:[] };
  const sourceBytes = syntheticAgencyLogoPng('T3451 dedicated Staff logo, synthetic PNG only');
  const canonicalBytes = prepareAgencyLogoPng(sourceBytes).bytes;
  const sourceSha256 = hash(sourceBytes), canonicalSha256 = hash(canonicalBytes);
  const initialName = 'T3451 Synthetic Logo Agency';
  const secondAgency = randomUUID();
  const secondActor = { id:randomUUID(), agencyId:secondAgency, membershipId:randomUUID(), role:'agency_admin' };
  const secondName = 'T3451 Synthetic second agency';
  const secondLogoBytes = syntheticAgencyLogoPng('T3451 independent synthetic second-agency logo');
  let secondaryAsset = null, secondaryPublisher = null, secondaryLogoSnapshot = null;

  t.after(async () => {
    await portalContext.close().catch(() => {});
    await englishAdminContext.close().catch(() => {});
    await adminContext.close().catch(() => {});
    await manager.close().catch(() => {});
    await scanFixture?.close().catch(() => {});
    await secondAgencyScan?.close().catch(() => {});
    if (secondStorageRoot) await rm(secondStorageRoot, {recursive:true,force:true});
  });
  adminContext.setDefaultTimeout(12000);
  englishAdminContext.setDefaultTimeout(12000);
  portalContext.setDefaultTimeout(12000);
  await manager.installBrowserSession(adminContext);
  await manager.installBrowserSession(englishAdminContext);
  adminPage = await adminContext.newPage();
  englishAdminPage = await englishAdminContext.newPage();
  portalPage = await portalContext.newPage();
  adminPage.on('pageerror', error => browserErrors.push({surface:'staff-admin',message:error.message}));
  englishAdminPage.on('pageerror', error => browserErrors.push({surface:'staff-admin-en',message:error.message}));
  portalPage.on('pageerror', error => browserErrors.push({surface:'portal',message:error.message}));
  for (const page of [adminPage, englishAdminPage, portalPage]) page.on('console', message => {
    if (/Content Security Policy|Refused to execute|Refused to apply|WebSocket closed without opened/i.test(message.text()))
      cspErrors.push({surface:page===adminPage?'staff-admin':page===englishAdminPage?'staff-admin-en':'portal',message:message.text()});
  });

  for(const context of [adminContext,englishAdminContext])await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['blob:','data:'].includes(url.protocol)) return route.continue();
    external.push(url.origin); return route.abort();
  });
  await portalContext.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    if (url.pathname.startsWith('/v1/')) return route.continue();
    const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!/^(?:index\.html|assets\/[A-Za-z0-9._-]+|favicon\.(?:ico|svg))$/.test(relative)) { await route.fulfill({status:404,body:''}); return; }
    const file = path.resolve(portalArtifact, relative);
    if (!file.startsWith(portalArtifact + path.sep)) { await route.fulfill({status:404,body:''}); return; }
    const bytes = await readFile(file).catch(() => null);
    if (!bytes) { await route.fulfill({status:404,body:''}); return; }
    const digest = hash(bytes), packed = portalPacked.get('dist/' + relative);
    assert.equal(digest, packed, 'Portal static resource matches its own mixed-bundle manifest: ' + relative);
    portalHashes[relative] = digest;
    await route.fulfill({status:200,headers:{'content-type':contentTypes[path.extname(file)]??'application/octet-stream','cache-control':'no-store'},body:bytes});
  });

  const enter = async locator => { await locator.focus(); await locator.press('Enter'); };
  const openBranding = async () => {
    const launcher = adminPage.locator('[data-staff-agency-branding-open]');
    await launcher.waitFor(); await enter(launcher);
    await adminPage.locator('[data-agency-profile-field="displayName"]').waitFor();
    await adminPage.locator('[data-agency-logo-editor]').waitFor();
  };
  const verifyBrandingAccessibility = async (page,label,locale) => {
    await page.goto(origin);
    const launcher=page.getByRole('button',{name:label,exact:true});
    await launcher.waitFor();
    const before=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));
    assert.equal(before.viewport,320,locale+' launcher is tested at 320px.');
    assert.ok(before.document<=before.viewport,locale+' profile has no horizontal overflow.');
    assert.equal((await launcher.innerText()).trim(),label,locale+' launcher exposes the translated visible label.');
    await enter(launcher);
    const heading=page.getByRole('heading',{name:label,exact:true});
    await heading.waitFor();
    await page.locator('[data-agency-logo-editor]').waitFor();
    const openLayout=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));
    assert.equal(openLayout.viewport,320,locale+' editor is tested at 320px.');
    assert.ok(openLayout.document<=openLayout.viewport,locale+' editor has no horizontal overflow.');
    assert.equal((await heading.innerText()).trim(),label,locale+' editor exposes the matching heading.');
    await enter(page.locator('[data-staff-agency-branding-back]'));
    await page.waitForFunction(()=>document.activeElement?.matches('[data-staff-agency-branding-open]'));
    const returned=page.getByRole('button',{name:label,exact:true});
    await returned.waitFor();
    const after=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,
      focusRestored:document.activeElement?.matches('[data-staff-agency-branding-open]')===true}));
    assert.equal(after.viewport,320,locale+' profile remains at 320px after return.');
    assert.ok(after.document<=after.viewport,locale+' returned profile has no horizontal overflow.');
    assert.equal(after.focusRestored,true,locale+' keyboard return restores focus to the launcher.');
    brandingAccessibility.push({locale,label,viewport:320,launcherReadable:true,headingReadable:true,keyboardReturnFocus:after.focusRestored,
      profileDocumentWidth:before.document,editorDocumentWidth:openLayout.document,returnedDocumentWidth:after.document});
  };
  const logo = adminPage.locator('[data-agency-logo-editor]');
  const logoAction = name => logo.locator('[data-agency-logo-action="' + name + '"]');
  const profileField = name => adminPage.locator('[data-agency-profile-field="' + name + '"]');
  const profileSave = adminPage.locator('[data-agency-profile-save]');
  const logoFile = logo.locator('[data-agency-logo-file]');
  const profileRow = async () => (await admin.query(`SELECT id,display_name AS "displayName",legal_name AS "legalName",contact_email AS "contactEmail",
    brand_color AS "brandColor",settings_version AS "settingsVersion" FROM agencies WHERE id=$1`, [ids.agency])).rows[0];
  const assetRow = async () => (await admin.query(`SELECT id,asset_version AS version,expected_settings_version AS "settingsVersion",
    content_sha256::text AS sha256,byte_size AS "byteSize",width,height,media_type AS "mediaType",image_profile AS profile,status,
    scan_status AS "scanStatus",created_at AS "createdAt" FROM agency_logo_assets WHERE agency_id=$1 ORDER BY asset_version DESC LIMIT 1`, [ids.agency])).rows[0];
  const publicationRow = async agencyId => (await admin.query(`SELECT revision,state,asset_id AS "assetId",asset_version AS "assetVersion",
    asset_sha256 AS "assetSha256" FROM agency_logo_publications WHERE agency_id=$1`, [agencyId])).rows[0] ?? null;
  const companyAudits = async () => (await admin.query(`SELECT actor_id AS "actorId",changes FROM audit_events
    WHERE agency_id=$1 AND object_type='agency' AND object_id=$1 AND event_type='agency.company_profile.updated' ORDER BY occurred_at,id`, [ids.agency])).rows;

  await admin.query(`UPDATE agencies SET display_name=$2,legal_name='T3451 PRIVATE legal name',contact_email='private-t3451@example.invalid',
    contact_phone='+1 407 555 0151',city='Orlando',brand_color='#2857C5',settings_version=1 WHERE id=$1`, [ids.agency,initialName]);
  assert.equal((await admin.query('SELECT count(*)::int n FROM agency_logo_assets WHERE agency_id=$1',[ids.agency])).rows[0].n,0);
  const baselineProfile = await profileRow();
  const capabilities = await manager.request('/v1/agency/my-capabilities');
  assert.equal(capabilities.status,200);
  const adminCapabilities = await capabilities.json();
  assert.equal(adminCapabilities.role,'agency_admin');
  assert.ok(adminCapabilities.capabilities.includes('agency.access.manage'));
  const adjusterPublicationRead = await adjusterSession.request(publicationPath);
  assert.equal(adjusterPublicationRead.status,403,'a live Adjuster session cannot read private publication metadata');
  const adjusterContextRead = await adjusterSession.request(publicationPath + '/context');
  assert.equal(adjusterContextRead.status,403,'a live Adjuster session cannot resolve the Admin logo context');
  await adjusterPage.goto(origin);
  assert.equal(await adjusterPage.locator('[data-staff-agency-branding-open]').count(),0,'the Adjuster session has no logo/branding management entry');

  await verifyBrandingAccessibility(adminPage,'Logo y marca del Portal','es');
  await verifyBrandingAccessibility(englishAdminPage,'Portal logo and branding','en');
  await adminPage.goto(origin);
  await openBranding();
  assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),'The dedicated Staff logo panel fits 320 px.');
  await logoAction('refresh').waitFor({state:'visible'});
  await adminPage.waitForFunction(() => {
    const root=document.querySelector('[data-agency-logo-editor]');
    return root&&!root.querySelector('[data-agency-logo-action="refresh"]').disabled;
  });
  assert.equal(await profileField('displayName').inputValue(),initialName);
  assert.equal(await adminPage.locator('[aria-label="Color hexadecimal de marca"]').inputValue(),'#2857C5');
  const firstWireProfile = [];
  await adminPage.route('**/v1/agency/company-profile', async route => {
    if (route.request().method()==='PATCH') {
      const write={body:route.request().postDataJSON(),ifMatch:route.request().headers()['if-match']};
      firstWireProfile.push(write);captured.profilePatches.push(write);
    }
    await route.continue();
  });

  // A profile write owns the shared settings barrier until its committed response is released.
  const profileHold = holdResponse('/v1/agency/company-profile','PATCH');
  const firstProfileResponse = adminPage.waitForResponse(response => response.request().method()==='PATCH'
    &&new URL(response.url()).pathname==='/v1/agency/company-profile');
  await profileField('displayName').fill('T3451 Shared settings logo brand');
  await adminPage.locator('[aria-label="Color hexadecimal de marca"]').fill('#774433');
  await enter(profileSave);
  assert.equal(await profileHold.received,200,'the profile update reached PostgreSQL before its browser response was held');
  assert.equal(await logoFile.isDisabled(),true,'logo intake is disabled while Name/Color owns the shared settings write');
  assert.equal(await logoAction('upload').isDisabled(),true);
  profileHold.release();
  assert.equal((await firstProfileResponse).status(),200);
  await adminPage.getByRole('status').filter({hasText:'Perfil y marca guardados'}).waitFor();
  assert.deepEqual(firstWireProfile,[{body:{displayName:'T3451 Shared settings logo brand',brandColor:'#774433'},ifMatch:'"1"'}]);
  assert.equal((await profileRow()).settingsVersion,2);

  // Seed a separate agency with its own private logo; later A changes must leave its profile and pointer intact.
  secondStorageRoot=await mkdtemp(path.join(tmpdir(),'ocs-logo-second-agency-'));
  const secondStorage=createLocalPrivateStorageAdapter({root:secondStorageRoot});
  await admin.query(`INSERT INTO agencies(id,display_name,status,legal_name,brand_color,settings_version)
    VALUES($1,$2,'active','T3451 PRIVATE second-tenant legal','#C0425C',1)`,[secondAgency,secondName]);
  await admin.query('INSERT INTO auth_principals(id) VALUES($1)',[secondActor.id]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status) VALUES($1,$2,$3,'agency_admin','active')",[secondActor.membershipId,secondAgency,secondActor.id]);
  const secondAssetRepo=createAgencyLogoAssetRepository({pool:fixture.preflight.database,privateStorageAdapter:secondStorage});
  secondaryAsset=await secondAssetRepo.register(secondActor,{key:randomUUID(),settingsVersion:1,bytes:secondLogoBytes});
  secondAgencyScan=await createPortalPublicLogoFixture({admin,pool:fixture.preflight.database,privateStorageAdapter:secondStorage,
    agencyId:secondAgency,principalId:secondActor.id,preparedAsset:secondaryAsset});
  secondaryPublisher=createAgencyLogoPublicationRepository({pool:fixture.preflight.database,privateStorageAdapter:secondStorage});
  const secondPublish=await secondaryPublisher.publish(secondActor,{key:randomUUID(),settingsVersion:1,assetId:secondaryAsset.id,
    assetVersion:secondaryAsset.version,sha256:secondaryAsset.sha256});
  assert.equal(secondPublish.current.state,'published');
  const secondSnapshot=async()=>({
    profile:(await admin.query(`SELECT display_name AS "displayName",brand_color AS "brandColor",settings_version AS "settingsVersion"
      FROM agencies WHERE id=$1`,[secondAgency])).rows[0],
    publication:await publicationRow(secondAgency),
    asset:(await admin.query(`SELECT id,asset_version AS version,content_sha256::text AS sha256,status,scan_status AS "scanStatus"
      FROM agency_logo_assets WHERE agency_id=$1`,[secondAgency])).rows[0],
  });
  secondaryLogoSnapshot=await secondSnapshot();
  assert.equal(secondaryLogoSnapshot.profile.displayName,secondName);
  assert.equal(secondaryLogoSnapshot.publication.state,'published');

  await adminPage.route('**/v1/agency/logo-assets',async route=>{
    const request=route.request();
    if(request.method()==='POST'){
      const bytes=request.postDataBuffer();
      const marker=await adminPage.evaluate(()=>{
        const keys=Object.keys(sessionStorage).filter(key=>key.startsWith('ocs.agency-logo.v1:'));
        if(keys.length!==1)return null;const raw=sessionStorage.getItem(keys[0]);return{raw,record:JSON.parse(raw)};
      });
      captured.creations.push({bytes:Buffer.from(bytes??[]),ifMatch:request.headers()['if-match'],key:request.headers()['idempotency-key'],marker});
      assert.ok(marker,'the creation journal is persisted before the HTTP request reaches the server');
      assert.equal(marker.record.type,'creation');
      assert.equal(marker.record.reference.settingsVersion,2);
      assert.equal(marker.record.reference.key,request.headers()['idempotency-key']);
      assert.ok(marker.raw.length<=2048&&!/(?:filename|synthetic-logo|base64|scanStatus|outcome)/i.test(marker.raw),
        'the durable recovery marker contains bounded identity/reference metadata, not file bytes or local scan claims');
    }
    await route.continue();
  });
  const uploadAck=loseWriteAcknowledgement('/v1/agency/logo-assets','POST');
  const upload502=adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname==='/v1/agency/logo-assets'&&response.status()===502);
  await logoFile.setInputFiles({name:'synthetic-logo.png',mimeType:'image/png',buffer:sourceBytes});
  await enter(logoAction('upload'));
  assert.equal((await uploadAck).statusCode,201,'the canonical private asset committed in PostgreSQL before the browser saw the lost response');
  assert.equal((await upload502).status(),502);
  await logo.getByRole('alert').filter({hasText:'no está confirmada'}).waitFor();
  assert.equal(captured.creations.length,1);
  assert.equal(captured.creations[0].ifMatch,'"2"');
  assert.deepEqual(captured.creations[0].bytes,sourceBytes,'the keyboard action posted the selected synthetic PNG bytes');

  const createdAsset=await assetRow();
  assert.equal(createdAsset.settingsVersion,2);
  assert.equal(createdAsset.sha256,canonicalSha256);
  assert.notEqual(createdAsset.sha256,sourceSha256,'canonical storage drops source-only PNG metadata');
  assert.equal(createdAsset.status,'quarantined');
  assert.equal(createdAsset.scanStatus,'pending');
  scanFixture=await createPortalPublicLogoFixture({admin,pool:fixture.preflight.database,privateStorageAdapter:fixture.privateStorageAdapter,
    agencyId:ids.agency,principalId:manager.principalId,preparedAsset:createdAsset});

  // Reload restores the same durable creation reference; explicit lookup does not issue another upload.
  await adminPage.reload();
  await openBranding();
  const lookup=logoAction('lookup');
  await lookup.waitFor({state:'visible'});
  const outcomeRead=adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname==='/v1/agency/logo-assets/creation-outcome');
  await enter(lookup);
  assert.equal((await outcomeRead).status(),200);
  await logo.getByRole('status').filter({hasText:'Logo registrado en cuarentena'}).waitFor();
  assert.equal(captured.creations.length,1,'recovery after reload never replays the 201 creation');
  assert.equal((await admin.query('SELECT count(*)::int n FROM agency_logo_assets WHERE agency_id=$1',[ids.agency])).rows[0].n,1);
  const scanRead=adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname.endsWith('/scan-lifecycle'));
  await enter(logoAction('scan'));
  assert.equal((await scanRead).status(),200);
  await logo.getByRole('status').filter({hasText:'Análisis limpio'}).waitFor();
  const cleanAttestation=(await admin.query(`SELECT outcome,asset_version AS "assetVersion",content_sha256::text AS sha256,byte_size AS "byteSize",
    image_profile AS profile,width,height FROM agency_logo_scan_attestations WHERE agency_id=$1 AND asset_id=$2`,[ids.agency,createdAsset.id])).rows[0];
  assert.deepEqual(cleanAttestation,{outcome:'clean',assetVersion:createdAsset.version,sha256:canonicalSha256,byteSize:canonicalBytes.length,
    profile:createdAsset.profile,width:createdAsset.width,height:createdAsset.height});
  await logoAction('publish').scrollIntoViewIfNeeded();
  await adminPage.screenshot({path:path.join(evidence,'staff-logo-review-320-viewport.png')});

  // The public Portal is a separate anonymous browser context serving only the mixed bundle.
  const noLogoResponse=portalPage.waitForResponse(response=>new URL(response.url()).pathname===logoPath);
  await portalPage.goto(origin+'/#portal');
  assert.equal((await noLogoResponse).status(),404);
  const portalName=portalPage.locator('[data-portal-agency-name]');
  await portalName.getByText('T3451 Shared settings logo brand',{exact:true}).waitFor();
  const portalImage=portalPage.locator('[data-portal-agency-logo]');
  await portalImage.waitFor({state:'attached'});
  assert.equal(await portalImage.isVisible(),false,'unpublished quarantined bytes remain private to Staff');
  const forgedTenantResponse=await portalPage.evaluate(async agencyId=>{
    const response=await fetch('/v1/auth/portal/branding/logo?agencyId='+encodeURIComponent(agencyId));
    return response.status;
  },secondAgency);
  assert.equal(forgedTenantResponse,400,'the Portal public logo projection rejects caller-selected tenant query parameters');

  const publishRequests=[];
  await adminPage.route('**/v1/agency/logo-publication/publish',async route=>{
    const request=route.request();
    if(request.method()==='POST'){
      const body=request.postDataJSON();
      const marker=await adminPage.evaluate(()=>{
        const keys=Object.keys(sessionStorage).filter(key=>key.startsWith('ocs.agency-logo.v1:'));
        return keys.length===1?JSON.parse(sessionStorage.getItem(keys[0])):null;
      });
      const record={body,ifMatch:request.headers()['if-match'],key:request.headers()['idempotency-key'],marker};
      publishRequests.push(record);captured.publications.push(record);
      assert.equal(marker?.type,'command');assert.equal(marker.reference.kind,'publish');
      assert.equal(marker.reference.assetId,createdAsset.id);assert.equal(marker.reference.assetVersion,createdAsset.version);
      assert.equal(marker.reference.sha256,canonicalSha256);assert.equal(marker.reference.settingsVersion,2);
      assert.deepEqual(body,{assetId:createdAsset.id,assetVersion:createdAsset.version,sha256:canonicalSha256},
        'publication confirms this exact quarantined, scanned asset');
      assert.equal(request.headers()['if-match'],'"2"');
      assert.equal(marker.reference.key,request.headers()['idempotency-key']);
    }
    await route.continue();
  });
  const publishAck=loseWriteAcknowledgement(publicationPath+'/publish','POST');
  const publish502=adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname===publicationPath+'/publish'&&response.status()===502);
  await enter(logoAction('publish'));
  assert.equal((await publishAck).statusCode,200,'the exact clean asset was published before its browser acknowledgment was lost');
  assert.equal((await publish502).status(),502);
  await logo.getByRole('alert').filter({hasText:'no está confirmada'}).waitFor();

  const draftName='T3451 Preserved draft after publish';
  await profileField('displayName').fill(draftName);
  await adminPage.locator('[aria-label="Color hexadecimal de marca"]').fill('#456789');
  assert.equal(await profileSave.isDisabled(),true,'uncertain logo publication blocks a competing Name/Color settings write');
  const publishLookup=logoAction('lookup');
  await publishLookup.waitFor({state:'visible'});
  const commandOutcome=adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname===publicationPath+'/command-outcome');
  await enter(publishLookup);
  assert.equal((await commandOutcome).status(),200);
  await logo.getByText(/Estado actual: publicado/).waitFor();
  await adminPage.getByText('La configuración cambió. Actualiza el perfil antes de guardar; se conservará tu borrador.',{exact:true}).waitFor();
  assert.equal(await profileField('displayName').inputValue(),draftName);
  assert.equal(await adminPage.locator('[aria-label="Color hexadecimal de marca"]').inputValue(),'#456789');
  assert.equal(await profileSave.isDisabled(),true,'the recovered logo receipt advances settingsVersion and forces profile review');
  assert.equal(publishRequests.length,1,'a lost publication acknowledgment is recovered by its original persisted intent, never replayed');

  // Refresh the profile at the confirmed current version; the operator's draft remains intact.
  await enter(adminPage.locator('[data-agency-profile-refresh]'));
  await adminPage.getByText('La configuración cambió. Se conservaron tus cambios; revisa la versión actual antes de volver a guardar.',{exact:true}).waitFor();
  assert.equal(await profileField('displayName').inputValue(),draftName);
  assert.equal(await adminPage.locator('[aria-label="Color hexadecimal de marca"]').inputValue(),'#456789');
  assert.equal(await profileSave.isDisabled(),false);
  const finalProfileResponse=adminPage.waitForResponse(response=>response.request().method()==='PATCH'
    &&new URL(response.url()).pathname==='/v1/agency/company-profile');
  await enter(profileSave);
  assert.equal((await finalProfileResponse).status(),200);
  await adminPage.getByRole('status').filter({hasText:'Perfil y marca guardados'}).waitFor();
  const finalProfile=await profileRow();
  assert.equal(finalProfile.displayName,draftName);assert.equal(finalProfile.brandColor,'#456789');assert.equal(finalProfile.settingsVersion,4);
  const profileAudits=await companyAudits();
  assert.equal(profileAudits.length,2);
  assert.ok(profileAudits.every(row=>row.actorId===manager.principalId));
  assert.deepEqual(profileAudits.map(row=>row.changes),[
    {changedFields:['displayName','brandColor']},{changedFields:['displayName','brandColor']},
  ]);

  assert.ok(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'The logo and profile actions remain usable at 320 px.');
  await adminPage.screenshot({path:path.join(evidence,'staff-logo-published-320.png'),fullPage:true});
  const publicResponse=portalPage.waitForResponse(response=>new URL(response.url()).pathname===logoPath&&response.status()===200);
  await portalPage.reload();
  const publishedResponse=await publicResponse;
  const publicBytes=await publishedResponse.body();
  assert.equal(hash(publicBytes),canonicalSha256);
  assert.deepEqual(publicBytes,canonicalBytes,'Portal serves the exact canonical PNG bytes reviewed by Staff');
  assert.equal(publishedResponse.headers()['content-type'],'image/png');
  assert.equal(publishedResponse.headers()['x-ocs-agency-id'],ids.agency);
  assert.equal(publishedResponse.headers()['etag'],'"4"');
  assert.equal(publishedResponse.headers()['set-cookie'],undefined);
  assert.match(publishedResponse.headers()['cache-control'],/no-store/);
  await portalName.getByText(draftName,{exact:true}).waitFor();
  await portalPage.waitForFunction(()=>{const image=document.querySelector('[data-portal-agency-logo]');return image&&!image.hidden&&image.complete&&image.naturalWidth===2&&image.naturalHeight===2;});
  const portalLayout=await portalPage.evaluate(()=>{
    const header=document.querySelector('.ocs-portal-header'),brand=document.querySelector('.ocs-portal-brand-identity');
    const agencyName=document.querySelector('[data-portal-agency-name]'),image=document.querySelector('[data-portal-agency-logo]');
    const language=document.querySelector('#ocs-portal-language'),languageStyle=getComputedStyle(language);
    const canvas=document.createElement('canvas'),context=canvas.getContext('2d');context.font=languageStyle.font;
    const selectedText=language.selectedOptions[0]?.textContent??'',selectedTextWidth=context.measureText(selectedText).width;
    const horizontalPadding=parseFloat(languageStyle.paddingLeft)+parseFloat(languageStyle.paddingRight);
    const borderWidth=parseFloat(languageStyle.borderLeftWidth)+parseFloat(languageStyle.borderRightWidth);
    const indicatorAllowance=20;
    const rect=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    return{viewportWidth:innerWidth,documentWidth:document.documentElement.scrollWidth,
      header:{clientWidth:header.clientWidth,scrollWidth:header.scrollWidth,rect:rect(header)},
      brand:{clientWidth:brand.clientWidth,scrollWidth:brand.scrollWidth,rect:rect(brand)},
      agencyName:{clientWidth:agencyName.clientWidth,scrollWidth:agencyName.scrollWidth,rect:rect(agencyName)},
      image:{visible:!image.hidden,rect:rect(image)},language:{clientWidth:language.clientWidth,scrollWidth:language.scrollWidth,rect:rect(language),
        selectedText,font:languageStyle.font,selectedTextWidth,horizontalPadding,borderWidth,indicatorAllowance,
        selectedTextFits:selectedTextWidth+horizontalPadding+borderWidth+indicatorAllowance<=rect(language).width}};
  });
  assert.equal(portalLayout.viewportWidth,320);
  assert.equal(portalLayout.documentWidth,320,'the mixed Portal remains inside the mobile viewport');
  assert.equal(portalLayout.header.scrollWidth,portalLayout.header.clientWidth,'the Portal header has no clipped horizontal content');
  assert.ok(portalLayout.brand.rect.right<=portalLayout.viewportWidth&&portalLayout.brand.rect.width>0,'agency identity is fully visible');
  assert.ok(portalLayout.agencyName.scrollWidth<=portalLayout.agencyName.clientWidth,'the long agency name wraps within its visible brand identity');
  assert.ok(portalLayout.image.visible&&portalLayout.image.rect.width>0,'the canonical public logo is visible');
  assert.ok(portalLayout.language.rect.x>=0&&portalLayout.language.rect.right<=portalLayout.viewportWidth,'language selector fits the mobile viewport');
  assert.ok(portalLayout.language.rect.y>=portalLayout.brand.rect.bottom-1,'language selector follows the brand identity on a separate row');
  assert.ok(portalLayout.language.selectedTextFits,'the selected language text fits between select padding and the native indicator');
  const forgedHeaderProjection=await portalPage.evaluate(async agencyId=>{
    const response=await fetch('/v1/auth/portal/branding/logo',{headers:{'x-ocs-agency-id':agencyId}});
    const bytes=new Uint8Array(await response.arrayBuffer());
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('');
    return{status:response.status,agency:response.headers.get('x-ocs-agency-id'),etag:response.headers.get('etag'),sha256:digest};
  },secondAgency);
  assert.deepEqual(forgedHeaderProjection,{status:200,agency:ids.agency,etag:'"4"',sha256:canonicalSha256},
    'the public image remains pinned to the configured tenant despite a forged agency header');
  await portalPage.screenshot({path:path.join(evidence,'portal-logo-published-320.png'),fullPage:true});
  await portalPage.screenshot({path:path.join(evidence,'portal-logo-published-320-viewport.png')});

  await adminPage.route('**/v1/agency/logo-publication/retire',async route=>{
    const request=route.request();
    if(request.method()==='POST')captured.retirements.push({body:request.postDataJSON(),ifMatch:request.headers()['if-match'],key:request.headers()['idempotency-key']});
    await route.continue();
  });
  assert.equal(await logoAction('retire').isDisabled(),false);
  const retirementResponse=adminPage.waitForResponse(response=>response.request().method()==='POST'
    &&new URL(response.url()).pathname===publicationPath+'/retire');
  await enter(logoAction('retire'));
  assert.equal((await retirementResponse).status(),200);
  await logo.getByText(/Estado actual: retirado/).waitFor();
  assert.equal(captured.retirements.length,1);
  assert.equal(captured.retirements[0].ifMatch,'"4"');
  assert.deepEqual(captured.retirements[0].body,{assetId:createdAsset.id,assetVersion:createdAsset.version,sha256:canonicalSha256});
  const readsBeforeRetirementProbe=fixture.logoReads;
  const retiredResponse=portalPage.waitForResponse(response=>new URL(response.url()).pathname===logoPath);
  await portalPage.reload();
  assert.equal((await retiredResponse).status(),404,'retirement makes the previously public URL unavailable');
  assert.equal(fixture.logoReads,readsBeforeRetirementProbe,'a retired public logo is rejected before private object storage is read');
  await portalPage.waitForFunction(()=>{const image=document.querySelector('[data-portal-agency-logo]');return image&&image.hidden;});
  assert.equal((await profileRow()).settingsVersion,5);
  assert.deepEqual(await secondSnapshot(),secondaryLogoSnapshot,'other agency profile and published logo remain unchanged');

  // Back navigation is keyboard-operable and returns to the dedicated Staff launcher.
  await enter(adminPage.locator('[data-staff-agency-branding-back]'));
  const brandingLauncher=adminPage.locator('[data-staff-agency-branding-open]');
  await brandingLauncher.waitFor();
  await adminPage.waitForFunction(()=>document.activeElement?.matches('[data-staff-agency-branding-open]'));
  assert.ok(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const profileAndLogoAfter=await profileRow();
  assert.equal(profileAndLogoAfter.legalName,'T3451 PRIVATE legal name');
  assert.equal(profileAndLogoAfter.contactEmail,'private-t3451@example.invalid');
  assert.equal((await admin.query('SELECT count(*)::int n FROM agency_logo_assets WHERE agency_id=$1',[ids.agency])).rows[0].n,1);
  assert.equal((await admin.query('SELECT count(*)::int n FROM agency_logo_commands WHERE agency_id=$1',[ids.agency])).rows[0].n,2);
  assert.deepEqual((await admin.query(`SELECT event_type,changes FROM audit_events WHERE agency_id=$1
    AND event_type IN ('agency.logo.quarantined','agency.logo.published','agency.logo.retired') ORDER BY occurred_at,id`,[ids.agency])).rows,
  [
    {event_type:'agency.logo.quarantined',changes:{}},
    {event_type:'agency.logo.published',changes:{}},
    {event_type:'agency.logo.retired',changes:{}},
  ]);
  const deniedUpload=await adjusterSession.request('/v1/agency/logo-assets',{method:'POST',headers:{'content-type':'application/octet-stream','if-match':'"5"','idempotency-key':randomUUID()},body:sourceBytes});
  assert.equal(deniedUpload.status,403,'current Adjuster permission blocks direct logo intake even with a valid browser session');
  assert.equal(captured.creations.length,1);assert.equal(captured.publications.length,1);assert.equal(captured.retirements.length,1);
  assert.equal(fixture.providerCalls,0);
  assert.deepEqual(errors,[]);assert.deepEqual(browserErrors,[]);assert.deepEqual(external,[]);assert.deepEqual(cspErrors,[]);
  await writeFile(path.join(evidence,'logo-dedicated-verified.json'),JSON.stringify({
    staffBundle,portalBundle,staffAssets:staffHashes,portalAssets:portalHashes,
    actualCompiledStaffArtifact:true,actualMixedPortalArtifact:true,actualPostgresAndChromium:true,
    productionRateLimitEnabled:true,rateLimit429Responses:events.filter(event=>event.status===429).length,
    syntheticOnly:true,externalRequests:external,browserErrors,cspErrors,providerCalls:fixture.providerCalls,
    sessions:{admin:{principalId:manager.principalId,membershipId:manager.membershipId,role:'agency_admin',manageCapability:true},
      adjuster:{principalId:adjusterSession.principalId,membershipId:adjusterSession.membershipId,active:true,menuHidden:true,publicationReadStatus:adjusterPublicationRead.status,
        contextReadStatus:adjusterContextRead.status,uploadStatus:deniedUpload.status}},
    registration:{httpCommittedBeforeLostAck:201,browserAckStatus:502,posts:captured.creations.length,ifMatch:captured.creations[0].ifMatch,
      settingsVersion:createdAsset.settingsVersion,sourceSha256,canonicalSha256,canonicalByteSize:canonicalBytes.length,quarantined:true,
      recoveryAfterReload:true,creationOutcomeReadStatus:200,noReplay:true,syntheticCleanAttestation:true},
    publication:{exactAssetId:createdAsset.id,assetVersion:createdAsset.version,sha256:canonicalSha256,ifMatch:publishRequests[0].ifMatch,
      actualCommitStatus:200,browserAckStatus:502,exactlyOneCommand:true,recoveredByOriginalIntent:true,noReplay:true,
      profileBlockedWhileUncertain:true,draftPreserved:true,profileReviewRequiredAtSettingsVersion:3},
    profile:{firstIfMatch:firstWireProfile[0].ifMatch,firstSettingsVersion:2,finalSettingsVersion:finalProfile.settingsVersion,
      fields:['displayName','brandColor'],audits:profileAudits.length,privateFieldsUnchanged:true},
    portal:{anonymousContext:true,brandName:draftName,brandColor:'#456789',status:publishedResponse.status(),responseAgency:publishedResponse.headers()['x-ocs-agency-id'],
      exactCanonicalBytes:true,sha256:hash(publicBytes),etag:publishedResponse.headers()['etag'],noSetCookie:publishedResponse.headers()['set-cookie']===undefined,
      forgedTenantQueryStatus:forgedTenantResponse,forgedHeaderStillPinnedToAgency:true,retiredStatus:(await retiredResponse).status(),
      retiredObjectReadPrevented:true,staffAndPortalBundlesRecordedSeparately:true,layout:portalLayout},
    secondAgency:{agencyId:secondAgency,profileAndPublishedLogoUnchanged:true,oldCoverage:['staff-agency-branding-dedicated-browser-postgres.test.js','staff-agency-logo-production-browser-postgres.test.js']},
    retirement:{status:200,exactCurrentAsset:true,settingsVersion:finalProfile.settingsVersion,finalSettingsVersion:5},
    layout:{staffWidth:320,staffNoOverflow:true,portalWidth:320,portalNoOverflow:true,keyboardNavigation:true,keyboardReturnFocus:true},
    brandingAccessibility,
    counts:{browserEvents:events.length,rateLimit429Responses:events.filter(event=>event.status===429).length,
      creationPosts:captured.creations.length,publishPosts:captured.publications.length,retirePosts:captured.retirements.length},
  },null,2));
});
