import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { chromium, nativeChromeExecutable } from '../server/test/native-browser-runtime.js';
import { createProductionApiFixture } from '../server/test/production-database-pool-fixture.js';
const evidence = process.env.OCS_PORTAL_ENTRY_EVIDENCE;
assert.ok(evidence, 'Set an ignored local evidence directory.');
const claimId = 'd2313000-0000-4000-8000-000000000001';
const documentId = 'd2313000-0000-4000-8000-000000000002';
const flags = { synthetic: false, externalServices: false };
const claimPage = () => ({ items: [{ id: claimId, claimNumber: 'SYNTHETIC-PUBLIC-2313', lossType: 'Synthetic loss', lossDate: '2026-11-19', status: 'in_progress', documents: [{ id: documentId, fileName: 'synthetic.txt', version: 1 }] }], nextCursor: null, visibility: { progress: true, documents: true, requests: true, appointments: true, support: false, version: 1, externalServices: false } });

test('production-built Portal and staff realm in own Chrome: real constructor negatives and explicit mocked protocol positives', async t => {
  // Freeze the built artifact before Chrome starts; packaging must never change responses mid-run.
  const assets = new Map();
  async function collect(directory) { for (const item of await readdir(directory, { withFileTypes: true })) { const file = path.join(directory, item.name); if (item.isDirectory()) await collect(file); else assets.set(path.resolve(file), await readFile(file)); } }
  await collect('dist');
  const staticArtifactHashes = Object.fromEntries([...assets].map(([file, bytes]) => [path.relative(process.cwd(), file), createHash('sha256').update(bytes).digest('hex')]));
  const directory = await mkdtemp(path.join(tmpdir(), 'ocs-public-portal-'));
  let fixture; let context; let gateway; let mode = 'real'; let authenticated = false; let delayed = false; let releaseRead; let claimMode = 'normal'; let configFailure = false; let welcomeRelease; let holdWelcome = false; const createdRequests = new Map(); const requestAttempts = [];
  const layouts = []; const events = []; const errors = []; const csp = []; const external = []; const resources = [];
  t.after(async () => { releaseRead?.(); welcomeRelease?.(); if(context){ const activePage=context.pages()[0]; if(activePage) await writeFile(path.join(evidence,'terminal-diagnostic.json'),JSON.stringify({url:activePage.url(),text:await activePage.locator('body').innerText().catch(()=>''),events,errors,csp,external},null,2)); } await context?.close(); await new Promise(resolve => gateway ? gateway.close(resolve) : resolve()); await fixture?.close(); await rm(directory, { recursive: true, force: true }); });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(directory, 'key.pem'), '-out', path.join(directory, 'cert.pem'), '-days', '1', '-subj', '/CN=ocs.example.invalid'], { stdio: 'ignore' });
  const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(body === undefined ? undefined : JSON.stringify(body)); };
  gateway = https.createServer({ key: await readFile(path.join(directory, 'key.pem')), cert: await readFile(path.join(directory, 'cert.pem')) }, async (req, res) => {
    try {
      const url = new URL(req.url, 'https://ocs.example.invalid');
      if (url.pathname.startsWith('/v1/')) {
        const event = { path: url.pathname, method: req.method, mode }; events.push(event); res.on('finish', () => { event.status = res.statusCode; });
        if (configFailure && url.pathname === '/v1/auth/portal/configuration') return json(res, 503, {});
        if(mode!=='real'&&url.pathname==='/v1/auth/portal/branding')return json(res,200,{agencyId:fixture.agencyId,displayName:'Synthetic protocol agency',brandColor:'#325577',version:1});
        if (mode === 'real' || url.pathname === '/v1/auth/portal/configuration') { fixture.app.server.emit('request', req, res); return; }
        if (url.pathname === '/v1/auth/portal/session') return json(res, authenticated ? 200 : 401, authenticated ? { authenticated: true, ...flags } : {});
        if (url.pathname.startsWith('/v1/auth/portal/login/')) {
          const chunks = []; for await (const chunk of req) chunks.push(chunk); const input = JSON.parse(Buffer.concat(chunks));
          if (!input.deliveryChannel) return json(res, 200, { channelSelectionRequired: true, ...flags, channels: [{ channel: 'email', maskedDestination: 's***@e***.invalid' }, { channel: 'sms', maskedDestination: '***1234' }] });
          return json(res, 200, { stepUpRequired: true, ...flags, deliveryChannel: input.deliveryChannel, deliveryStatus: 'queued', expiresAt: new Date(Date.now() + 300000).toISOString() });
        }
        if (url.pathname === '/v1/auth/portal/step-up') { authenticated = true; return json(res, 200, { authenticated: true, ...flags, expiresAt: new Date(Date.now() + 300000).toISOString() }); }
        if (url.pathname === '/v1/auth/portal/logout') { authenticated = false; return json(res, 204); }
        if (url.pathname === `/v1/portal/claims/${claimId}/welcome`) {
          if (holdWelcome) await new Promise(resolve => { welcomeRelease = resolve; });
          return json(res, 200, { welcome: { subject: url.searchParams.get('language') === 'en' ? 'Synthetic English welcome' : 'Synthetic welcome', content: 'Synthetic welcome\n<b>literal text only</b>', language: 'en', languageFallback: url.searchParams.get('language') === 'es', ctaLabel: 'VER CLAIMS', ctaPath: '/#portal', availableAt: new Date().toISOString(), deliveryState: 'available_in_portal', externalServices: false }, externalServices: false });
        }
        if (url.pathname === `/v1/portal/claims/${claimId}/requests`) {
          if (req.method === 'POST') {
            const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks)); const key = req.headers['idempotency-key'];
            requestAttempts.push({ key, serialized: JSON.stringify(body) });
            if (!createdRequests.has(key)) {
              createdRequests.set(key, { id: 'd2314000-0000-4000-8000-000000000004', claimId, policyholderId: 'd2314000-0000-4000-8000-000000000005', ...body, status: 'new', response: '', version: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
              return json(res, 500, {}); // Explicit synthetic commit followed by ambiguous server error.
            }
            return json(res, 201, createdRequests.get(key));
          }
          return json(res, 200, { items: url.searchParams.has('cursor') ? [] : [...createdRequests.values()], nextCursor: url.searchParams.has('cursor') ? null : 'synthetic-request-cursor' });
        }
        if (url.pathname === `/v1/portal/claims/${claimId}/appointments`) return json(res, 200, { items: ['scheduled', 'completed', 'cancelled'].map((status, index) => ({ id: `d2314000-0000-4000-8000-00000000000${index + 6}`, claimId, title: 'Synthetic ' + status, eventType: 'appointment', startsAt: '2026-11-19T12:00:00.000000Z', endsAt: '2026-11-19T13:00:00.000000Z', location: 'Synthetic address', status, version: 1, createdAt: '2026-11-19T10:00:00.000000Z', updatedAt: '2026-11-19T10:00:00.000000Z' })), nextCursor: null, externalServices: false });
        if (url.pathname === '/v1/portal/claims') { if (delayed) await new Promise(resolve => { releaseRead = resolve; }); const body = claimPage(); if (claimMode === 'empty') body.items = []; if (claimMode === 'hidden') { body.visibility.documents = false; body.visibility.progress = false; } return json(res, claimMode === 'error' ? 500 : 200, claimMode === 'error' ? {} : body); }
        if (url.pathname.endsWith('/content')) { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="synthetic.txt"' }); res.end('SYNTHETIC DOCUMENT'); return; }
        return json(res, 404, {});
      }
      if (url.pathname === '/test-portal-preview.html') {
        const index = assets.get(path.resolve('dist/index.html')).toString();
        const cspTag = index.match(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]*>/i)[0];
        const styles = [...assets.keys()].filter(file => /\/(?:index|full-demo)-[^/]+\.css$/.test(file)).map(file => `<link rel="stylesheet" href="/${path.relative(path.resolve('dist'),file)}">`).join('');
        res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><html><head>${cspTag}<meta name="referrer" content="no-referrer">${styles}</head><body><main><section id="portal"><h1 class="screenhead">Synthetic private heading</h1><div class="clientframe">Synthetic desktop private data</div><div class="mobilepreview">Synthetic mobile private data</div><div class="full-demo-records">Synthetic record</div><form class="portal-demo-login">Synthetic demo form</form></section><button id="fixture-language" type="button">Change fixture language</button></main><script type="module" src="/test-portal-preview.js"></script></body></html>`); return;
      }
      if (url.pathname === '/test-portal-preview.js') {
        const built = [...assets.keys()].find(file => /\/portal-demo-access-view-[^/]+\.js$/.test(file));
        res.writeHead(200, { 'content-type': 'application/javascript' }); res.end(`import {renderDemoPortalAccess} from '/${path.relative(path.resolve('dist'),built)}'; const state={uiLanguage:'es'}; const context=new Proxy({state},{get(target,key){return key==='state'?state:()=>{throw Error('Demo helper must not execute in production preview');};}});renderDemoPortalAccess(context);document.getElementById('fixture-language').addEventListener('click',()=>{state.uiLanguage=state.uiLanguage==='es'?'en':'es';renderDemoPortalAccess(context);});`); return;
      }
      const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).slice(1);
      const file = path.resolve('dist', relative);
      if (!file.startsWith(path.resolve('dist') + path.sep) || !/\.(?:html|js|css|svg|ico|png|woff2?)$/.test(file)) { res.writeHead(404); res.end(); return; }
      const types = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
      const bytes = assets.get(file); if (!bytes) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(bytes);
    } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const origin = `https://ocs.example.invalid:${gateway.address().port}`;
  fixture = await createProductionApiFixture({ publicOrigin: origin }); await fixture.app.ready();
  context = await chromium.launchPersistentContext(path.join(directory, 'chrome'), { executablePath: nativeChromeExecutable(), headless: true, ignoreHTTPSErrors: true, locale: 'es-ES', viewport: { width: 1024, height: 900 }, args: ['--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--host-resolver-rules=MAP ocs.example.invalid 127.0.0.1'] });
  const page = context.pages()[0]; page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (/Content Security Policy|Refused to execute|Refused to apply/.test(message.text())) csp.push(message.text()); });
  page.on('request', request => resources.push(new URL(request.url()).pathname));
  await page.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue(); external.push(url.origin); return route.abort(); });
  await page.goto(origin + '/#portal');
  await page.getByRole('heading', { name: 'Acceder a mis claims' }).waitFor();
  assert.ok(events.some(event => event.path === '/v1/auth/portal/configuration' && event.status === 200));
  assert.ok(events.some(event => event.path === '/v1/auth/portal/session' && event.status === 401));
  assert.deepEqual(await page.evaluate(() => ({ shell: !!document.querySelector('.shell'), legacy: typeof window.setSidebar, storageCount: localStorage.length })), { shell: false, legacy: 'undefined', storageCount: 0 });
  assert.ok(!resources.some(value => /demo-bootstrap|full-demo-|staff-auth-gate/.test(value)));
  await page.getByLabel('Número de claim').fill('SYNTHETIC-PUBLIC-2313'); await page.getByLabel('Código postal', { exact: true }).fill('33101'); await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).waitFor();
  assert.ok(events.some(event => event.path.startsWith('/v1/auth/portal/login/') && event.status === 503));
  assert.equal(await page.locator('[name="code"]').count(), 0);
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click(); await page.locator('[name="claimNumber"]').waitFor();
  await page.screenshot({ path: path.join(evidence, 'production-constructor-login.png'), fullPage: true });
  mode = 'mock';
  for (const [method, channel] of [['claim_zip', 'email'], ['contact_zip_last_name', 'sms']]) {
    await page.reload(); await page.locator('[name="method"]').selectOption(method);
    if (method === 'claim_zip') await page.getByLabel('Número de claim').fill('SYNTHETIC-PUBLIC-2313');
    else { await page.getByLabel('Correo electrónico o teléfono').fill('synthetic@example.invalid'); await page.getByLabel('Apellido', { exact: true }).fill('Synthetic'); }
    await page.getByLabel('Código postal', { exact: true }).fill('33101'); await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    const select = page.locator('[name="deliveryChannel"]'); await select.waitFor(); assert.equal(await select.inputValue(), '');
    const previous = events.length; await page.getByRole('button', { name: 'Enviar código', exact: true }).click(); assert.equal(events.length, previous);
    await select.selectOption(channel); await page.getByRole('button', { name: 'Enviar código', exact: true }).click();
    await page.getByLabel('Código de verificación', { exact: true }).fill('123456'); await page.getByRole('button', { name: 'Verificar y acceder', exact: true }).click();
    await page.getByRole('heading', { name: 'SYNTHETIC-PUBLIC-2313', exact: true }).waitFor();
    if (method === 'claim_zip') {
      holdWelcome = true; await page.getByRole('button', { name: 'Ver mensajes, solicitudes y citas', exact: true }).click();
      const panel = page.locator('[data-portal-claim-workspace]');
      await panel.getByLabel('Asunto', { exact: true }).fill('Synthetic requested visit');
      await panel.getByLabel('Descripción', { exact: true }).fill('Synthetic request from public Portal');
      const welcomeDeadline = Date.now() + 5000; while (!welcomeRelease && Date.now() < welcomeDeadline) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(welcomeRelease); holdWelcome = false; welcomeRelease();
      await panel.getByText('Synthetic welcome', { exact: true }).waitFor();
      assert.equal(await panel.getByLabel('Asunto', { exact: true }).inputValue(), 'Synthetic requested visit');
      assert.equal(await page.evaluate(() => document.activeElement.name), 'body');
      assert.equal(await panel.locator('.ocs-portal-message b').count(), 0);
      await panel.getByText('Este mensaje está disponible en inglés.', { exact: true }).waitFor();
      for (const label of ['Programada', 'Completada', 'Cancelada']) await panel.getByText(label, { exact: true }).waitFor();
      assert.deepEqual(await panel.locator('[name="category"] option').evaluateAll(items => items.map(item => item.value)), ['appointment', 'documents']);
      const requests = panel.locator('[data-portal-claim-part="requests"]');
      await requests.getByRole('button', { name: 'Ver más', exact: true }).click(); await requests.getByRole('button', { name: 'Volver al inicio', exact: true }).waitFor();
      assert.equal(await panel.getByLabel('Descripción', { exact: true }).inputValue(), 'Synthetic request from public Portal');
      await requests.getByRole('button', { name: 'Volver al inicio', exact: true }).click();
      await panel.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
      await panel.getByRole('button', { name: 'Reintentar el mismo envío', exact: true }).waitFor();
      assert.equal(await panel.locator('[name="title"]').count(), 0);
      await panel.getByRole('button', { name: 'Reintentar el mismo envío', exact: true }).click();
      await panel.getByRole('status').filter({ hasText: 'Solicitud registrada.' }).waitFor();
      await requests.getByText('Synthetic requested visit', { exact: true }).waitFor();
      assert.equal(createdRequests.size, 1); assert.equal(requestAttempts.length, 2); assert.equal(requestAttempts[0].key, requestAttempts[1].key); assert.equal(requestAttempts[0].serialized, requestAttempts[1].serialized);
      await page.getByLabel('Idioma', { exact: true }).selectOption('en');
      await panel.getByText('Synthetic English welcome', { exact: true }).waitFor();
      await page.getByLabel('Language', { exact: true }).selectOption('es');
      await panel.getByText('Synthetic welcome', { exact: true }).waitFor();
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal overflow at '+width);
        assert.ok(await page.locator('h1').isVisible());
        assert.equal(await page.locator('.ocs-portal-header').count(), 1);
        const layout = await page.evaluate(() => ({ scrollY, rootTop: document.querySelector('main').getBoundingClientRect().top + scrollY, headerTop: document.querySelector('header').getBoundingClientRect().top + scrollY, rootCount: document.querySelectorAll('main').length }));
        assert.ok(layout.headerTop >= 0); assert.equal(layout.rootCount, 1); layouts.push({ width, ...layout });
        await page.screenshot({ path: path.join(evidence, `portal-${width}.png`), fullPage: true });
      }
      const downloadEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Descargar: synthetic.txt', exact: true }).click(); const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), 'synthetic.txt');
      await page.getByLabel('Idioma', { exact: true }).selectOption('en'); await page.getByRole('heading', { name: 'Client portal', exact: true }).waitFor();
      await page.getByLabel('Language', { exact: true }).selectOption('es');
      await page.reload(); await page.getByRole('heading', { name: 'SYNTHETIC-PUBLIC-2313', exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click(); await page.locator('[name="claimNumber"]').waitFor();
    assert.equal(await page.getByText('SYNTHETIC-PUBLIC-2313', { exact: true }).count(), 0);
    await page.keyboard.press('Tab'); assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
  }
  // Explicit UI protocol states, separate from real constructor evidence.
  authenticated = true; claimMode = 'empty'; await page.reload();
  await page.getByRole('status').filter({ hasText: 'No hay claims disponibles para tu acceso.' }).waitFor();
  claimMode = 'hidden'; await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await page.getByRole('heading', { name: 'SYNTHETIC-PUBLIC-2313', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Descargar:/ }).count(), 0);
  assert.equal(await page.getByText('Tipo de pérdida: Synthetic loss', { exact: true }).count(), 0);
  claimMode = 'error'; await page.getByRole('button', { name: 'Actualizar', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'No pudimos cargar los claims.' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'SYNTHETIC-PUBLIC-2313', exact: true }).count(), 0);
  claimMode = 'normal'; await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
  await page.getByRole('heading', { name: 'SYNTHETIC-PUBLIC-2313', exact: true }).waitFor();
  // Late private GET after sign-out cannot put old claims back in the document.
  authenticated = true; delayed = true; await page.reload(); await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).waitFor();
  const readDeadline = Date.now() + 5000;
  while (!releaseRead && Date.now() < readDeadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(releaseRead, 'delayed private GET observed within five seconds');
  await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click(); await page.locator('[name="claimNumber"]').waitFor(); releaseRead(); delayed = false;
  await page.waitForTimeout(100); assert.equal(await page.getByText('SYNTHETIC-PUBLIC-2313', { exact: true }).count(), 0);
  configFailure = true; await page.reload();
  await page.getByRole('status').filter({ hasText: 'El acceso no está disponible en este momento.' }).waitFor();
  assert.equal(await page.locator('[name="claimNumber"]').count(), 0);
  configFailure = false;
  mode = 'real';
  await page.goto(origin + '/test-portal-preview.html');
  await page.getByRole('heading', { name: 'Portal de clientes', exact: true }).waitFor();
  assert.equal(await page.locator('[data-production-portal-auth-notice]').count(), 1);
  for (const selector of ['.screenhead', '.clientframe', '.mobilepreview', '.full-demo-records']) assert.equal(await page.locator(selector).isVisible(), false);
  assert.equal(await page.locator('.portal-demo-login').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Abrir portal de clientes', exact: true }).getAttribute('href'), '/#portal');
  await page.getByRole('button', { name: 'Change fixture language', exact: true }).click();
  await page.getByRole('link', { name: 'Open client portal', exact: true }).waitFor();
  assert.equal(await page.locator('[data-production-portal-auth-notice]').count(), 1);
  await page.getByRole('button', { name: 'Change fixture language', exact: true }).click();
  await page.getByRole('link', { name: 'Abrir portal de clientes', exact: true }).click();
  await page.locator('[name="claimNumber"]').waitFor();
  assert.equal(new URL(page.url()).pathname, '/'); assert.equal(new URL(page.url()).hash, '#portal');
  assert.equal(await page.locator('#portal').count(), 0);
  // A fresh legacy realm must activate the exact inline declarations under generated CSP.
  mode = 'real'; await page.goto(origin + '/'); await page.locator('[data-action="skip-onboarding"]').waitFor();
  assert.equal(await page.evaluate(() => typeof window.setSidebar), 'function');
  assert.ok(!await page.locator('.ocs-portal-root').count());
  await page.screenshot({ path: path.join(evidence, 'legacy-onboarding.png'), fullPage: true });
  assert.deepEqual(errors, []); assert.deepEqual(csp, []); assert.deepEqual(external, []);
  await writeFile(path.join(evidence, 'browser-facts.json'), JSON.stringify({ actualChrome: true, actualBuiltIndex: true, localSelfSignedTlsOnly: true, pinnedOriginIncludesEphemeralPort: true, realProductionConstructor: { configuration: 200, session: 401, login: 503, logout: 204, poolSynthetic: true }, positiveAuthAndClaimsMockProtocolOnly: true, staticArtifactHashes, layouts, methods: 2, responsiveWidths: [320, 768, 1024, 1440], publicRealmNoLegacyScriptsOrStorage: true, legacyGlobalsAndCspPreserved: true, staleReadAfterLogoutRedacted: true, downloadObserved: true, emptyHiddenErrorRetryAndConfigUnavailable: true, claimWorkspaceWelcomeRequestsAppointments: true, ambiguousSyntheticCommitRetriedExactlyOnce: true, oneLogicalRequest: createdRequests.size === 1, draftAndFocusSurvivePartialReads: true, previewBuiltComponentBilingualSingleNoticePrivateHiddenAndCanonicalLink: true, previewFixtureNotRealStaffOidc: true, errors, csp, external, events, resources, productionEvidence: false }, null, 2));
});
