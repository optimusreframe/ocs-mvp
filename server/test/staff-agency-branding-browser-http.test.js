import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { chromium, nativeChromeExecutable } from './native-browser-runtime.js';
import { fixture as apiFixture, admin } from './staff-shared-view-api-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';
const evidence = apiTestEvidenceDirectory(import.meta.url), root = fileURLToPath(new URL('../../', import.meta.url));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('actual Staff Branding host saves once, cancels a committed response on navigation and recovers its receipt, and redacts when current role no longer authorizes management', { timeout: 60000 }, async t => {
  const h = await apiFixture(t, { seedViews: false }), actor = h.actors['admin-a']; h.setActor(actor);
  await admin.query("UPDATE agencies SET display_name='T2319 Synthetic branding agency',legal_name='T2319 Synthetic private agency',contact_email='private@example.invalid',contact_phone='+1 407 555 0144',city='Orlando',website='https://synthetic.example.invalid',licensed_states=ARRAY['FL'],brand_color='#2857C5' WHERE id=$1", [h.agency]);
  const directory = await mkdtemp(path.join(tmpdir(), 'ocs-branding-native-')); let vite, gateway, context, page, hold;
  const events = [], errors = [], external = [], modules = [], holds = [], failedRequests = [];
  t.after(async () => { for (const waiting of holds) waiting.release.resolve(); if (page) await writeFile(path.join(evidence, 'branding-terminal.json'), JSON.stringify({ text: await page.locator('body').innerText().catch(() => ''), events, failedRequests, errors, external, modules, syntheticStaffSessionAndActorBoundary: true, productionEvidence: false }, null, 2)); await context?.close(); await vite?.close(); if (gateway?.listening) { gateway.closeAllConnections(); await new Promise(r => gateway.close(r)); } await rm(directory, { recursive: true, force: true }); });
  const upstream = await h.app.listen({ host: '127.0.0.1', port: 0 });
  gateway = createServer(async (req, res) => { try {
    const u = new URL(req.url, 'http://127.0.0.1'); if (['/', '/src/bootstrap.js', '/src/full-demo.js'].includes(u.pathname)) modules.push(u.pathname);
    if (['/v1/auth/session', '/v1/auth/agencies'].includes(u.pathname)) { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(u.pathname.endsWith('/session') ? { authenticated: true, purpose: 'staff' } : { items: [{ agencyId: h.agency, membershipId: actor.membershipId, displayName: 'T2319 Synthetic branding agency', role: actor.role }], nextCursor: null })); return; }
    if (u.pathname.startsWith('/v1/')) {
      const chunks = []; for await (const c of req) chunks.push(c); const event = { method: req.method, path: u.pathname }; events.push(event);
      const response = await fetch(new URL(req.url, upstream), { method: req.method, headers: { ...req.headers, host: new URL(upstream).host }, ...(!['GET', 'HEAD'].includes(req.method) ? { body: Buffer.concat(chunks) } : {}) }); const bytes = Buffer.from(await response.arrayBuffer()); event.status = response.status;
      if (hold && req.method === 'PATCH' && u.pathname === '/v1/agency/company-profile') { const pending = hold; hold = null; pending.entered.resolve(response.status); await pending.release.promise; pending.released.resolve(); }
      if (res.destroyed) return; res.writeHead(response.status, Object.fromEntries([...response.headers].filter(([k]) => !['connection', 'transfer-encoding', 'content-encoding', 'content-length'].includes(k)))); res.end(bytes); return;
    }
    if (/(^|\/)(tasks|Airtable|AUDITORIA_LOCAL_[^/]*)(\/|$)/i.test(u.pathname) || /\.(csv|md|zip|pdf)$/i.test(u.pathname)) { res.writeHead(404); res.end(); return; }
    vite.middlewares(req, res, () => { res.writeHead(404); res.end(); });
  } catch { if (!res.destroyed && !res.writableEnded) { res.writeHead(500); res.end(); } } });
  await new Promise(r => gateway.listen(0, '127.0.0.1', r));
  const gatewayPort=gateway.address().port,origin='http://127.0.0.1:'+gatewayPort;
  vite = await createViteServer({ root, configFile: path.join(root, 'vite.config.js'), cacheDir: path.join(directory, 'vite-cache'),
    server: { middlewareMode:true, hmr:{server:gateway,host:'127.0.0.1',clientPort:gatewayPort,protocol:'ws'}, proxy:{} }, logLevel:'error' });
  context = await chromium.launchPersistentContext(path.join(directory, 'chrome'), { executablePath: nativeChromeExecutable(), headless: true, viewport: { width: 1280, height: 1000 }, locale: 'es-ES', args: ['--no-first-run', '--no-default-browser-check'] });
  page = context.pages()[0]; page.setDefaultTimeout(15000); page.on('requestfailed',request=>{if(request.method()==='PATCH')failedRequests.push({path:new URL(request.url()).pathname,error:request.failure()?.errorText});}); page.on('pageerror', error => errors.push(error.message)); await page.route('**/*', route => { const u = new URL(route.request().url()); if (u.origin === origin || ['blob:', 'data:'].includes(u.protocol)) return route.continue(); external.push(u.origin); return route.abort(); });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(origin + '/'); await page.locator('[data-action="skip-onboarding"]').click(); await page.locator('.app-boot-overlay').waitFor({ state: 'detached' }); await button('Branding y perfil').click();
  const legal = page.locator('[data-agency-profile-field="legalName"]'); await legal.waitFor(); await legal.fill('T2319 first actual save'); await page.getByLabel('Color hexadecimal de marca', { exact: true }).fill('#335577'); const retiredLegal = await legal.elementHandle(); await button('Guardar perfil y marca').click();
  await page.getByRole('status').filter({ hasText: 'Perfil y marca guardados' }).waitFor(); assert.equal(await legal.inputValue(), 'T2319 first actual save'); assert.equal(await retiredLegal.inputValue(), ''); await page.locator('#ocs-agency-theme[href$="version=2"]').waitFor({ state: 'attached' }); await page.waitForFunction(() => Boolean(document.querySelector('#ocs-agency-theme')?.sheet)); assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--violet').trim()), '#335577'); assert.equal(await page.getByText('El perfil de agencia no pasó la validación.', { exact: true }).count(), 0);
  const first = (await admin.query('SELECT settings_version,legal_name,brand_color FROM agencies WHERE id=$1', [h.agency])).rows[0]; assert.equal(first.settings_version, 2); assert.equal(first.brand_color, '#335577');
  await legal.fill('T2319 second committed save'); await page.getByLabel('Color hexadecimal de marca', { exact: true }).fill('#774433'); const pending = { entered: deferred(), release: deferred(), released: deferred() }; hold = pending; holds.push(pending);
  const secondPatch = page.waitForRequest(req=>req.method()==='PATCH' && new URL(req.url()).pathname==='/v1/agency/company-profile');
  await button('Guardar perfil y marca').click(); const original=await secondPatch; { let timer; try { assert.equal(await Promise.race([pending.entered.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Second explicit Branding PATCH did not reach the API.')),15000);})]),200); } finally { clearTimeout(timer); } }
  const cancelled=page.waitForEvent('requestfailed',req=>req===original);
  await button('Volver al espacio de agencia').click(); assert.equal((await cancelled).failure().errorText,'net::ERR_ABORTED'); await button('Branding y perfil').click(); await legal.waitFor(); assert.equal(await legal.inputValue(), 'T2319 second committed save');
  const companyHeader=page.locator('[data-auth-body] > p.ocs-staff-auth-note').filter({hasText:'T2319 second committed save'}); await companyHeader.waitFor(); await page.locator('#ocs-agency-theme[href$="version=3"]').waitFor({state:'attached'}); await page.waitForFunction(()=>getComputedStyle(document.documentElement).getPropertyValue('--violet').trim()==='#774433');
  const readsBefore = events.filter(e => e.path === '/v1/agency').length;
  pending.release.resolve(); await pending.released.promise;
  await page.waitForFunction(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))));
  assert.equal(await legal.inputValue(), 'T2319 second committed save'); assert.equal(await page.locator('#ocs-agency-branding-preview-theme').count(), 1); assert.equal(events.filter(e => e.path === '/v1/agency').length, readsBefore); assert.equal(await page.getByRole('status').filter({ hasText: 'Perfil y marca guardados' }).count(), 0);
  const save=button('Guardar perfil y marca');
  assert.equal(await save.isDisabled(),true);
  const originalKey=original.headers()['idempotency-key'];assert.ok(originalKey);
  const lookup=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/agency/company-profile/write-intent' && r.request().method()==='GET' && r.request().headers()['idempotency-key']===originalKey);
  await button('Consultar guardado pendiente').click();
  assert.equal((await lookup).status(),200);
  await page.getByRole('status').filter({hasText:'Guardado confirmado.'}).waitFor();
  assert.equal(await button('Consultar guardado pendiente').count(),0);
  assert.equal(events.filter(e=>e.method==='PATCH').length,2);
  const patchesBefore = events.filter(e => e.method === 'PATCH').length, profileReadsBeforeDenial=events.filter(e=>e.path==='/v1/agency').length; h.setActor(h.actors['adjuster-a']); await legal.fill('T2319 must never be sent'); await button('Guardar perfil y marca').click();
  await page.getByRole('alert').filter({ hasText: 'Se ocultó el perfil' }).waitFor(); assert.equal(await legal.count(), 0); assert.equal(await page.locator('[data-agency-profile-field]').count(), 0); assert.equal(await page.locator('#ocs-agency-branding-preview-theme').count(), 0); assert.equal(await page.locator('[data-auth-body] > p.ocs-staff-auth-note').filter({hasText:'private@example.invalid'}).count(),0); assert.equal(events.filter(e => e.method === 'PATCH').length, patchesBefore);
  await page.locator('[data-staff-interface-language]').click(); await page.getByRole('alert').filter({ hasText: 'The profile is hidden. Verify access again to continue.' }).waitFor(); assert.equal(await legal.count(), 0);
  await page.locator('[data-staff-interface-language]').click(); await page.getByRole('alert').filter({ hasText: 'Se ocultó el perfil' }).waitFor(); assert.equal(events.filter(e=>e.path==='/v1/agency').length,profileReadsBeforeDenial);
  await button('Reintentar').click(); await page.getByRole('alert').filter({ hasText: 'Se ocultó el perfil' }).waitFor(); assert.equal(await legal.count(), 0);
  h.setActor(actor); await button('Reintentar').click(); await legal.waitFor(); assert.equal(await legal.inputValue(), 'T2319 second committed save'); assert.equal(events.filter(e => e.method === 'PATCH').length, 2);
  const final = (await admin.query('SELECT settings_version,legal_name,brand_color FROM agencies WHERE id=$1', [h.agency])).rows[0]; assert.equal(final.settings_version, 3); assert.equal(final.legal_name, 'T2319 second committed save'); assert.equal(final.brand_color, '#774433'); await companyHeader.waitFor();
  assert.equal(await page.getByText('El perfil de agencia no pasó la validación.', { exact: true }).count(), 0); assert.deepEqual(errors, []); assert.deepEqual(external, []); assert.ok(modules.includes('/src/bootstrap.js') && modules.includes('/src/full-demo.js'));
  await page.screenshot({ path: path.join(evidence, 'branding-final.png'), fullPage: true });
  await writeFile(path.join(evidence, 'branding-facts.json'), JSON.stringify({ actualChromeIndexBootstrapFullDemo: true, originalEditorSdkApiAndPg: true, syntheticStaffSessionAndActorBoundary: true, currentActorChangedToAdjusterNotProductionSessionRevocation: true, twoExplicitPatchesTwoActualEffects: true, retiredInputValueClearedBeforeDomReplacement: true, actualAuthAgencyProfileAcceptedAndThemeVersion2Applied: true, currentReadUpdatesHeaderAndThemeVersion3BeforeOldAck:true, denialRetiresCachedHeaderContacts:true, denialAndLanguageRemountPerformNoBackgroundProfileRead:true, navigationDisposesOldEditorAfterAlreadyCommittedPatch: true, abortedAckDoesNotChangeNewEditorOrPreviewOrRefreshProfile:true,explicitOriginalNonceLookupClearsPendingWithoutPatch:true, freshRoleDenialNoPatchAndPrivateFormRetired: true, esEnDenialFeedbackWithoutPrivateFields: true, explicitReadRestoreNoMutationReplay: true, finalSettingsVersion: final.settings_version, productionEvidence: false }, null, 2));
});
