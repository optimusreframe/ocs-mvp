import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { request as httpRequest } from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Client, Pool } from 'pg';
import { chromium, nativeChromeExecutable } from './native-browser-runtime.js';
import { fixture as apiFixture, admin } from './staff-shared-view-api-fixture.js';
import { createPortalPostgresTlsRelay } from './portal-postgres-tls-relay.js';
import { createProductionDatabasePool } from '../production-database-pool.js';
import { buildProductionApp } from '../app.js';
import { config as productionConfig, bundle as productionBundle, productionAppOptions, verifiedTenantDeployment } from './production-database-pool-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const root = path.resolve(new URL('../../', import.meta.url).pathname);
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const contentTypes = Object.freeze({ '.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ico':'image/x-icon' });

async function writeResponse(res, status, body, headers = {}) {
  const bytes = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', ...headers });
  res.end(bytes);
}

async function forward(req, res, target, host, event, onResponse) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (event && req.method === 'PATCH' && req.url.startsWith('/v1/agency/company-profile')) {
    try { event.requestFields = Object.keys(JSON.parse(body.toString('utf8'))).sort(); } catch { event.requestFields = []; }
    event.ifMatch = req.headers['if-match'] ?? null;
    event.hasIdempotencyKey = Boolean(req.headers['idempotency-key']);
  }
  const outgoing = httpRequest(new URL(req.url, target), { method:req.method, headers:{ ...req.headers, host } }, incoming => {
    const parts = [];
    incoming.on('data', chunk => parts.push(chunk));
    incoming.on('error', () => { if (!res.destroyed) { res.writeHead(502); res.end(); } });
    incoming.on('end', async () => {
      const responseBody = Buffer.concat(parts);
      if (event) {
        event.status = incoming.statusCode;
        if (req.url.startsWith('/v1/auth/portal/') || new URL(req.url, 'http://local').pathname === '/v1/agency/my-capabilities') {
          try { event.response = JSON.parse(responseBody.toString('utf8')); } catch { event.response = null; }
        }
      }
      if (onResponse && await onResponse({ req, res, event, status:incoming.statusCode, body:responseBody })) return;
      if (res.destroyed) return;
      const headers = Object.fromEntries(Object.entries(incoming.headers).filter(([key]) => !['connection','transfer-encoding','content-length','content-encoding'].includes(key)));
      res.writeHead(incoming.statusCode, headers);
      res.end(responseBody);
    });
  });
  outgoing.on('error', () => { if (!res.destroyed) { res.writeHead(502); res.end(); } });
  outgoing.end(body);
}

async function startPublicTenant({ agencyId, publicOrigin, databaseUrl, cert, certPath, directory }) {
  const upstream = new URL(databaseUrl.href);
  upstream.hostname = '127.0.0.1';
  assert.equal(upstream.username, 'ocs_app');
  assert.ok(upstream.password.length > 0);
  const relay = await createPortalPostgresTlsRelay({ upstream, key:cert.key, cert:cert.cert });
  const appDatabaseUrl = new URL(upstream.href);
  const password = appDatabaseUrl.password;
  appDatabaseUrl.port = String(relay.port);
  appDatabaseUrl.password = '';
  appDatabaseUrl.searchParams.set('sslmode', 'verify-full');
  appDatabaseUrl.searchParams.set('sslrootcert', certPath);
  const runtime = {
    ...productionConfig('ocs_app', publicOrigin),
    agencyId,
    databaseUrl:appDatabaseUrl.href,
    databaseLoginRole:'ocs_app',
    documentRoot:path.join(directory, 'private-' + agencyId),
  };
  const deployment = verifiedTenantDeployment(agencyId, publicOrigin);
  const secretBundle = { ...productionBundle('ocs_app'), databasePassword:Buffer.from(password, 'utf8') };
  const preflight = await createProductionDatabasePool({ config:runtime, secretBundle, tenantDeployment:deployment });
  const options = productionAppOptions(preflight, { publicOrigin });
  options.config = { ...options.config, ...runtime };
  options.tenantDeployment = deployment;
  const app = await buildProductionApp(options);
  await app.ready();
  const apiOrigin = await app.listen({ host:'127.0.0.1', port:0 });
  return { app, preflight, relay, apiOrigin, async close() { await app.close(); await preflight.database.end(); await relay.close(); } };
}

test('dedicated Staff brand editor updates one tenant and both public Portal hosts keep their own brand', { timeout:120000 }, async t => {
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME, 'native runner supplies an isolated template database');
  const h = await apiFixture(t, { seedViews:false });
  const adminActor = h.actors['admin-a'];
  const adjuster = h.actors['adjuster-a'];
  h.setActor(adminActor);
  const secondAgency = randomUUID();
  const initialName = 'T3340 Synthetic Agency A';
  const secondName = 'T3340 Synthetic Agency B';
  const privateLegalA = 'T3340 PRIVATE legal A';
  const privateLegalB = 'T3340 PRIVATE legal B';
  await admin.query("UPDATE agencies SET display_name=$2,legal_name=$3,contact_email='private-a@example.invalid',contact_phone='+1 407 555 0144',city='Orlando',brand_color='#2857C5',settings_version=1 WHERE id=$1", [h.agency, initialName, privateLegalA]);

  const baseName = process.env.OCS_API_TEST_BASE_DATABASE_NAME;
  const secondaryHash = createHash('sha256').update(baseName + '/staff-agency-branding-second-tenant/' + randomUUID()).digest('hex').slice(0,10);
  const secondaryDb = baseName.replace(/_[a-f0-9]{10}$/, '_' + secondaryHash);
  assert.match(secondaryDb, /^ocs_test_\d+_[a-f0-9]{10}$/);
  let secondaryAdmin = null, secondaryDbCreated = false;
  t.after(async () => { await secondaryAdmin?.end(); if (secondaryDbCreated) await admin.query(`DROP DATABASE "${secondaryDb}" WITH (FORCE)`); });
  const createDb = new Client({ connectionString:process.env.ADMIN_DATABASE_URL });
  await createDb.connect();
  await createDb.query(`CREATE DATABASE "${secondaryDb}" TEMPLATE "${process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME}" STRATEGY FILE_COPY`);
  secondaryDbCreated = true;
  await createDb.end();
  const secondaryAdminUrl = new URL(process.env.ADMIN_DATABASE_URL);
  secondaryAdminUrl.pathname = '/' + secondaryDb;
  secondaryAdmin = new Pool({ connectionString:secondaryAdminUrl.href, max:2 });
  await secondaryAdmin.query("INSERT INTO agencies(id,display_name,status,legal_name,contact_email,brand_color) VALUES($1,$2,'active',$3,'private-b@example.invalid','#C0425C')", [secondAgency, secondName, privateLegalB]);
  await secondaryAdmin.query("INSERT INTO ocs_runtime_identity(singleton,agency_id,database_resource_id) VALUES(true,$1,'db:unit-test')", [secondAgency]);

  const directory = await mkdtemp(path.join(tmpdir(), 'ocs-branding-dedicated-pg-'));
  const events = [], errors = [], external = [], holds = [];
  let staffApi, publicA, publicB, gateway, context, staffPage, portalA, portalB, activeStaffActor = adminActor, heldPatch = null, heldProfileRead = null, observedAdjusterCapabilities = null;
  let certKey, certBytes;
  t.after(async () => {
    for (const pending of holds) pending.release.resolve();
    if (staffPage) await writeFile(path.join(evidence, 'branding-dedicated-terminal.json'), JSON.stringify({
      staffText:await staffPage.locator('body').innerText().catch(() => ''),
      portalAText:await portalA?.locator('body').innerText().catch(() => ''),
      portalBText:await portalB?.locator('body').innerText().catch(() => ''),
      events, errors, external, syntheticStaffActorBoundary:true, productionEvidence:false,
    }, null, 2));
    await context?.close();
    if (gateway?.listening) { gateway.closeAllConnections(); await new Promise(resolve => gateway.close(resolve)); }
    await publicA?.close(); await publicB?.close();
    await rm(directory, { recursive:true, force:true });
  });

  const keyPath = path.join(directory, 'key.pem'), certPath = path.join(directory, 'cert.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyPath,'-out',certPath,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,DNS:staff.brand.example.invalid,DNS:portal-a.brand.example.invalid,DNS:portal-b.brand.example.invalid,IP:127.0.0.1'], { stdio:'ignore' });
  certKey = await readFile(keyPath); certBytes = await readFile(certPath);
  const hosts = { staff:'staff.brand.example.invalid', a:'portal-a.brand.example.invalid', b:'portal-b.brand.example.invalid' };
  const assetRootFor = host => host === hosts.staff ? path.join(root, 'dist-staff') : path.join(root, 'dist');
  const targetFor = host => host === hosts.staff ? staffApi?.origin : host === hosts.a ? publicA?.apiOrigin : host === hosts.b ? publicB?.apiOrigin : null;

  gateway = https.createServer({ key:certKey, cert:certBytes }, async (req, res) => {
    try {
      const url = new URL(req.url, 'https://' + req.headers.host);
      const host = url.hostname;
      if (host === hosts.staff && url.pathname === '/v1/auth/session') return await writeResponse(res, 200, { authenticated:true, purpose:'staff' });
      if (host === hosts.staff && url.pathname === '/v1/auth/agencies') {
        const row = (await admin.query('SELECT display_name AS "displayName" FROM agencies WHERE id=$1', [h.agency])).rows[0];
        return await writeResponse(res, 200, { items:[{ agencyId:h.agency, membershipId:activeStaffActor.membershipId, displayName:row.displayName, role:activeStaffActor.role, roleLabel:activeStaffActor.role === 'agency_admin' ? 'Admin' : 'Ajustador' }], nextCursor:null });
      }
      if (url.pathname.startsWith('/v1/')) {
        const base = targetFor(host);
        if (!base) { res.writeHead(404); res.end(); return; }
        const event = { host, method:req.method, path:url.pathname };
        events.push(event);
        const capture = host === hosts.staff;
        return await forward(req, res, base, req.headers.host, event, capture ? async ({ req:original, status }) => {
          const pathname = new URL(original.url, 'http://local').pathname;
          if (pathname === '/v1/agency/my-capabilities' && activeStaffActor.role === 'adjuster' && observedAdjusterCapabilities) {
            const observation = observedAdjusterCapabilities; observedAdjusterCapabilities = null; observation.resolve(status);
          }
          if (heldPatch && original.method === 'PATCH' && pathname === '/v1/agency/company-profile') {
            const pending = heldPatch; heldPatch = null; pending.entered.resolve(status);
            await pending.release.promise; pending.released.resolve();
          }
          if (heldProfileRead && original.method === 'GET' && pathname === '/v1/agency') {
            const pending = heldProfileRead; heldProfileRead = null; pending.entered.resolve(status);
            await pending.release.promise; pending.released.resolve();
          }
          return false;
        } : null);
      }
      const rootDir = assetRootFor(host);
      if (![hosts.staff, hosts.a, hosts.b].includes(host)) { res.writeHead(404); res.end(); return; }
      const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.resolve(rootDir, relative);
      if (!file.startsWith(path.resolve(rootDir) + path.sep)) { res.writeHead(404); res.end(); return; }
      const bytes = await readFile(file).catch(() => null);
      if (!bytes) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type':contentTypes[path.extname(file)] ?? 'application/octet-stream', 'cache-control':'no-store' });
      res.end(bytes);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  const port = gateway.address().port;
  const staffOrigin = `https://${hosts.staff}:${port}`;
  const portalAOrigin = `https://${hosts.a}:${port}`;
  const portalBOrigin = `https://${hosts.b}:${port}`;

  await admin.query("INSERT INTO ocs_runtime_identity(singleton,agency_id,database_resource_id) VALUES(true,$1,'db:unit-test')", [h.agency]);
  staffApi = { origin:await h.app.listen({ host:'127.0.0.1', port:0 }) };
  publicA = await startPublicTenant({ agencyId:h.agency, publicOrigin:portalAOrigin, databaseUrl:new URL(process.env.DATABASE_URL), cert:{key:certKey,cert:certBytes}, certPath, directory });
  const secondaryDatabaseUrl = new URL(process.env.DATABASE_URL);
  secondaryDatabaseUrl.pathname = '/' + secondaryDb;
  publicB = await startPublicTenant({ agencyId:secondAgency, publicOrigin:portalBOrigin, databaseUrl:secondaryDatabaseUrl, cert:{key:certKey,cert:certBytes}, certPath, directory });

  context = await chromium.launchPersistentContext(path.join(directory, 'chrome'), {
    executablePath:nativeChromeExecutable(), headless:true, ignoreHTTPSErrors:true, locale:'es-ES', viewport:{width:1280,height:900},
    args:['--no-first-run','--no-default-browser-check','--no-proxy-server',`--host-resolver-rules=MAP ${hosts.staff} 127.0.0.1,MAP ${hosts.a} 127.0.0.1,MAP ${hosts.b} 127.0.0.1`],
  });
  staffPage = context.pages()[0]; staffPage.setDefaultTimeout(20000);
  staffPage.on('pageerror', error => errors.push(error.message));
  await staffPage.route('**/*', route => { const url = new URL(route.request().url()); if ([staffOrigin,portalAOrigin,portalBOrigin].includes(url.origin) || ['blob:','data:'].includes(url.protocol)) return route.continue(); external.push(url.origin); return route.abort(); });

  portalA = await context.newPage(); portalB = await context.newPage();
  for (const portal of [portalA, portalB]) { portal.setDefaultTimeout(20000); portal.on('pageerror', error => errors.push(error.message)); await portal.route('**/*', route => { const url = new URL(route.request().url()); if ([staffOrigin,portalAOrigin,portalBOrigin].includes(url.origin) || ['blob:','data:'].includes(url.protocol)) return route.continue(); external.push(url.origin); return route.abort(); }); }
  const portalName = page => page.locator('[data-portal-agency-name]');
  const portalColor = page => page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--ocs-portal-brand').trim());
  await portalA.goto(portalAOrigin + '/#portal');
  await portalB.goto(portalBOrigin + '/#portal');
  await portalName(portalA).getByText(initialName, { exact:true }).waitFor();
  await portalName(portalB).getByText(secondName, { exact:true }).waitFor();
  const inspectBrand = page => page.evaluate(() => ({ bodyClass:document.body.className, color:getComputedStyle(document.body).getPropertyValue('--ocs-portal-brand').trim(), themeHref:document.getElementById('ocs-public-portal-branding-theme')?.href ?? null, themeText:document.getElementById('ocs-public-portal-branding-theme')?.sheet?.cssRules?.[0]?.cssText ?? null }));
  const initialPortalA = await inspectBrand(portalA), initialPortalB = await inspectBrand(portalB);
  assert.equal(initialPortalA.color.toLowerCase(), '#2857c5', JSON.stringify(initialPortalA));
  assert.equal(initialPortalB.color.toLowerCase(), '#c0425c', JSON.stringify(initialPortalB));
  assert.equal((await admin.query('SELECT display_name,brand_color FROM agencies WHERE id=$1', [h.agency])).rows[0].display_name, initialName);
  assert.equal((await secondaryAdmin.query('SELECT display_name,brand_color FROM agencies WHERE id=$1', [secondAgency])).rows[0].display_name, secondName);

  await staffPage.goto(staffOrigin + '/staff.html');
  const openBranding = staffPage.locator('[data-staff-agency-branding-open]');
  await openBranding.waitFor();
  await openBranding.click();
  const name = staffPage.locator('[data-agency-profile-field="displayName"]');
  await name.waitFor();
  const save = staffPage.locator('[data-agency-profile-save]');
  assert.equal(await save.isDisabled(), true, 'unchanged name and color do not expose a dirty save');
  const literalName = 'T3340 <strong>Updated Agency A</strong>';
  await name.fill(literalName);
  await staffPage.getByLabel('Color hexadecimal de marca', { exact:true }).fill('#774433');
  assert.equal(await save.isDisabled(), false);
  await staffPage.waitForFunction(() => getComputedStyle(document.querySelector('[data-agency-profile-preview]')).backgroundColor === 'rgb(119, 68, 51)');
  assert.equal(await staffPage.locator('[data-agency-profile-name-preview]').textContent(), `Vista previa de marca · ${literalName}`);
  const pending = { entered:deferred(), release:deferred(), released:deferred() };
  heldPatch = pending; holds.push(pending);
  const patch = staffPage.waitForRequest(request => request.method() === 'PATCH' && new URL(request.url()).pathname === '/v1/agency/company-profile');
  await save.click();
  const original = await patch;
  assert.equal(await pending.entered.promise, 200, 'the Staff PATCH committed in the actual API before its browser acknowledgment was held');
  assert.deepEqual(Object.keys(JSON.parse(original.postData())).sort(), ['brandColor','displayName']);
  assert.equal(original.headers()['if-match'], '"1"');
  assert.ok(original.headers()['idempotency-key']);
  const back = staffPage.locator('[data-staff-agency-branding-back]');
  await back.click();
  await openBranding.waitFor();
  await openBranding.click();
  const lookup = staffPage.locator('[data-agency-profile-recovery-action="lookup"]');
  await lookup.waitFor();
  pending.release.resolve();
  await pending.released.promise;
  await lookup.click();
  await staffPage.waitForFunction(value => document.querySelector('[data-agency-profile-field="displayName"]')?.value === value, literalName);
  assert.equal(await staffPage.getByLabel('Color hexadecimal de marca', { exact:true }).inputValue(), '#774433');
  assert.equal(events.filter(event => event.host === hosts.staff && event.method === 'PATCH' && event.path === '/v1/agency/company-profile').length, 1);
  const saved = (await admin.query('SELECT id,display_name,brand_color,legal_name,contact_email,settings_version FROM agencies WHERE id=$1', [h.agency])).rows[0];
  assert.deepEqual(saved, { id:h.agency, display_name:literalName, brand_color:'#774433', legal_name:privateLegalA, contact_email:'private-a@example.invalid', settings_version:2 });
  const audit = (await admin.query("SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND object_type='agency' AND object_id=$2 AND event_type='agency.company_profile.updated'", [h.agency, h.agency])).rows;
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].changes, { changedFields:['displayName','brandColor'] });
  assert.equal((await secondaryAdmin.query('SELECT display_name,brand_color,legal_name,contact_email,settings_version FROM agencies WHERE id=$1', [secondAgency])).rows[0].display_name, secondName);

  await portalA.reload(); await portalB.reload();
  await portalName(portalA).getByText(literalName, { exact:true }).waitFor();
  await portalB.waitForFunction(() => getComputedStyle(document.body).getPropertyValue('--ocs-portal-brand').trim().toLowerCase() === '#c0425c');
  assert.equal(await portalName(portalA).locator('strong').count(), 0);
  assert.equal(await portalName(portalA).textContent(), literalName);
  assert.equal((await portalColor(portalA)).toLowerCase(), '#774433');
  assert.equal(await portalName(portalB).textContent(), secondName);
  assert.equal((await portalColor(portalB)).toLowerCase(), '#c0425c');
  assert.equal(await portalA.locator('body').getByText(privateLegalA, { exact:false }).count(), 0);
  assert.equal(await portalB.locator('body').getByText(privateLegalB, { exact:false }).count(), 0);
  const publicBodies = events.filter(event => event.path === '/v1/auth/portal/branding').map(event => event.response);
  assert.ok(publicBodies.some(body => body?.agencyId === h.agency && body.displayName === literalName && body.brandColor === '#774433' && body.version === 2));
  assert.ok(publicBodies.some(body => body?.agencyId === secondAgency && body.displayName === secondName && body.brandColor === '#C0425C' && body.version === 1));
  assert.ok(publicBodies.every(body => Object.keys(body ?? {}).sort().join(',') === 'agencyId,brandColor,displayName,version'));

  await staffPage.screenshot({ path:path.join(evidence, 'branding-dedicated-staff-final.png'), fullPage:true });
  await portalA.screenshot({ path:path.join(evidence, 'branding-dedicated-portal-a-final.png'), fullPage:true });
  await portalB.screenshot({ path:path.join(evidence, 'branding-dedicated-portal-b-final.png'), fullPage:true });

  await staffPage.locator('[data-staff-agency-branding-back]').click();
  await staffPage.locator('[data-staff-agency-branding-open]').waitFor();
  const profileRead = { entered:deferred(), release:deferred(), released:deferred() };
  holds.push(profileRead);
  const revalidatedCapabilities = deferred();
  const raceStart = events.length;
  heldProfileRead = profileRead; observedAdjusterCapabilities = revalidatedCapabilities;
  await staffPage.locator('[data-staff-agency-branding-open]').click();
  assert.equal(await profileRead.entered.promise, 200, 'the exact agency profile body was held after a real 200');
  // Keep the same principal and membership while removing the admin role.
  // The browser's expected-membership header remains valid, so the fresh
  // capability read returns 200 with current adjuster authority rather than
  // disguising this as a stale-identity 401.
  await admin.query("UPDATE memberships SET role='adjuster' WHERE agency_id=$1 AND id=$2", [h.agency, adminActor.membershipId]);
  const demotedAdmin = { ...adminActor, role:'adjuster' };
  h.setActor(demotedAdmin); activeStaffActor = demotedAdmin;
  profileRead.release.resolve(); await profileRead.released.promise;
  assert.equal(await revalidatedCapabilities.promise, 200, 'the same session re-read current capabilities before exposing the held body');
  await staffPage.getByRole('alert').waitFor();
  assert.equal(await staffPage.locator('[data-agency-profile-field]').count(), 0);
  assert.doesNotMatch(await staffPage.locator('body').innerText(), /PRIVATE legal A|private-a@example/);
  const raceEvents = events.slice(raceStart).filter(event => event.host === hosts.staff);
  const profileIndex = raceEvents.findIndex(event => event.method === 'GET' && event.path === '/v1/agency' && event.status === 200);
  const capabilityIndex = raceEvents.findIndex((event, index) => index > profileIndex && event.method === 'GET' && event.path === '/v1/agency/my-capabilities');
  assert.ok(profileIndex >= 0 && capabilityIndex > profileIndex);
  assert.equal(raceEvents[capabilityIndex].response.role, 'adjuster');
  assert.equal(raceEvents[capabilityIndex].response.capabilities.includes('agency.access.manage'), false);
  assert.equal(events.filter(event => event.host === hosts.staff && event.method === 'PATCH' && event.path === '/v1/agency/company-profile').length, 1);
  const mismatchedMembership = await h.app.inject({ method:'GET', url:'/v1/agency/my-capabilities', headers:{ 'x-ocs-expected-membership-id':adjuster.membershipId } });
  assert.equal(mismatchedMembership.statusCode, 401, 'a genuinely stale expected-membership header remains an identity failure');

  await admin.query("UPDATE memberships SET role='agency_admin' WHERE agency_id=$1 AND id=$2", [h.agency, adminActor.membershipId]);
  h.setActor(adminActor); activeStaffActor = adminActor;
  await staffPage.getByRole('button', { name:'Reintentar', exact:true }).click();
  await staffPage.locator('[data-agency-profile-field="displayName"]').waitFor();
  const adjusterCapabilities = deferred();
  const beforeAdjusterReload = events.length;
  observedAdjusterCapabilities = adjusterCapabilities;
  h.setActor(adjuster); activeStaffActor = adjuster;
  await staffPage.reload();
  await staffPage.locator('[data-staff-portfolio-open]').waitFor();
  assert.equal(await adjusterCapabilities.promise, 200, 'the adjuster profile finished its current capability read');
  const adjusterCapsEvent = events.slice(beforeAdjusterReload).find(event => event.host === hosts.staff && event.path === '/v1/agency/my-capabilities');
  assert.equal(adjusterCapsEvent.response.role, 'adjuster');
  assert.ok(adjusterCapsEvent.response.capabilities.includes('claims.read'));
  assert.equal(adjusterCapsEvent.response.capabilities.includes('agency.access.manage'), false);
  assert.equal(await staffPage.locator('[data-staff-agency-branding-open]').count(), 0, 'a membership without agency.access.manage gets no brand editor entry');
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  await portalA.screenshot({ path:path.join(evidence, 'branding-dedicated-portal-a-final.png'), fullPage:true });
  await portalB.screenshot({ path:path.join(evidence, 'branding-dedicated-portal-b-final.png'), fullPage:true });
  await writeFile(path.join(evidence, 'branding-dedicated-facts.json'), JSON.stringify({
    actualCompiledDedicatedStaffEntry:true, actualStaffHttpApiAndPostgres:true, productionPortalApplicationsOnIsolatedPostgresTenants:true,
    staffMembershipIsSyntheticSqlFixtureNotOidc:true, exactlyOnePatchAfterLostBrowserAck:true, sameNonceReceiptRecoveredAfterRemount:true,
    exactPatchFields:['brandColor','displayName'], settingsVersionBeforeAfter:[1,2], auditChangedFields:['displayName','brandColor'],
    literalPublicNameNoMarkup:true, portalAShowsNewNameAndColor:true, portalBShowsItsOriginalNameAndColor:true,
    publicProjectionFields:['agencyId','brandColor','displayName','version'], privateProfileFieldsAbsentFromBothPortals:true,
    secondAgencyStoredInIsolatedSyntheticDatabase:true, noExternalRequests:true, errors, external, productionEvidence:false,
  }, null, 2));
});
