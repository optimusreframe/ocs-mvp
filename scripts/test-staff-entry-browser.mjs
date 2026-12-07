import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium, nativeChromeExecutable } from '../server/test/native-browser-runtime.js';
import { csvRow, csvText, response as previewResponse } from '../src/staff-import-preview-test-fixture.js';

// Exercise the built assets in an isolated browser. All HTTP responses are local synthetic fixtures.
const root = path.resolve(process.argv[2] ?? 'dist');
const html = await readFile(path.join(root, 'staff.html'), 'utf8');
const asset = new URL(html.match(/<script[^>]+src="([^"]+)"/)[1], 'http://localhost');
const base = asset.pathname.slice(0, asset.pathname.lastIndexOf('assets/'));
const agencies = [
  { agencyId: 'b6110000-0000-4000-8000-000000000001', membershipId: 'b6110000-0000-4000-8000-000000000003', role: 'agency_admin', displayName: 'Agencia QA' },
  { agencyId: 'b6110000-0000-4000-8000-000000000002', membershipId: 'b6110000-0000-4000-8000-000000000004', role: 'adjuster', displayName: 'Segunda agencia QA' },
];
const policy = { clientScope:'assigned_or_created', claimScope:'assigned_or_created', taskScope:'assigned_or_created',
  clientContactVisibility:'hidden', mortgageVisibility:'hidden', documentAccess:'standard_only', noteAccess:'standard_only' };
const calls = [];
let available = true;
let canRead = true;
let canReadClaims = true;
let heldRead;
const claimsLog = [];
const currentMemberships = agencies.map(agency => ({ ...agency }));
function claimPage(agency, q, cursor) {
  const suffix = cursor ? '2' : '1';
  const prefix = agency.agencyId === agencies[0].agencyId ? 'A' : 'B';
  const key = prefix + '-' + (q || 'todas') + '-' + suffix;
  const row = {
    id: 'c6110000-0000-4000-8000-00000000000' + suffix,
    clientId: 'c6110000-0000-4000-8000-000000000003', propertyId: 'c6110000-0000-4000-8000-000000000004',
    clientName:'Cliente ' + key, claimNumber: key, policyId:null, policyholderIds:[],
    lossType:'water', lossDate:'2026-10-20', region:'FL', stage:'intake', status:'open',
  };
  return { items:[row], nextCursor: cursor ? null : prefix + '-' + (q || 'todas') };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname.startsWith('/v1/')) {
    const authenticated = req.headers.cookie === 'ocs_fixture=staff';
    const agency = agencies.find(item => item.agencyId === req.headers['x-ocs-agency-id']);
    const expectedMembership = req.headers['x-ocs-expected-membership-id'];
    const member = currentMemberships.find(item => item.agencyId === agency?.agencyId);
    calls.push({ path: url.pathname, authenticated, agencyId: agency?.agencyId, membership: member?.membershipId,
      expectedMembership, demo: req.headers['x-ocs-demo-actor'] });
    if (url.pathname === '/v1/auth/oidc/start') {
      res.writeHead(303, { location: '/', 'set-cookie': 'ocs_fixture=staff; HttpOnly; SameSite=Strict; Path=/' });
      return res.end();
    }
    if (!available || !authenticated) return json(available ? 401 : 503, {});
    if (url.pathname === '/v1/auth/session') return json(200, { authenticated: true, purpose: 'staff' });
    if (url.pathname === '/v1/auth/agencies') return json(200, { items: currentMemberships, nextCursor: null });
    if (url.pathname === '/v1/auth/logout' && req.method === 'POST') {
      res.writeHead(204, { 'set-cookie': 'ocs_fixture=; Max-Age=0; Path=/' });
      return res.end();
    }
    if (!agency) return json(403, {});
    if (expectedMembership && expectedMembership !== member?.membershipId) return json(401, {});
    if (url.pathname === '/v1/agency/my-capabilities') {
      const caps = agency.role === 'agency_admin' ? ['clients.read', 'claims.read', 'agency.access.manage', 'clients.write', 'claims.write'] : ['clients.read', 'claims.read'];
      return json(200, { role: agency.role, capabilities: canRead ? caps.filter(cap => cap !== 'claims.read' || canReadClaims) : [], accessPolicy: policy, accessPolicyVersion: 0 });
    }
    if (url.pathname === '/v1/claims') {
      const q = url.searchParams.get('q') ?? '', cursor = url.searchParams.get('cursor');
      claimsLog.push([agency.agencyId, q, cursor]);
      const admission = heldRead;
      if (admission?.q === q) {
        heldRead = undefined;
        admission.entered.resolve();
        await admission.release.promise;
      }
      return json(200, claimPage(agency, q, cursor));
    }
    if (url.pathname === '/v1/import-center/batch-summaries') return json(200, {items:[], nextCursor:null});
    if (url.pathname === '/v1/import-center/preview' && req.method === 'POST') {
      const parts = [];
      for await (const part of req) parts.push(part);
      return json(200, previewResponse(JSON.parse(Buffer.concat(parts))));
    }
    if (url.pathname === '/v1/agency' && canRead) return json(200, {
      id: agency.agencyId, displayName: agency.displayName, status: 'active', settingsVersion: 1, timeZone: 'UTC',
      companyProfile: { legalName:'Entidad de prueba', contactEmail:null, contactPhone:null, city:null, website:null, licensedStates:['FL'], brandColor:null },
    });
    return json(403, {});
  }
  const name = url.pathname === '/' || url.pathname === base ? 'index.html' : url.pathname.slice(base.length);
  if ((!url.pathname.startsWith(base) && url.pathname !== '/') || !/^(?:index\.html|staff\.html|assets\/[\w.-]+)$/.test(name)) return json(404, {});
  try {
    const file = await readFile(path.join(root, name));
    res.writeHead(200, { 'content-type': ({ '.js':'text/javascript', '.html':'text/html', '.css':'text/css' })[path.extname(name)] ?? 'application/octet-stream' });
    res.end(file);
  } catch {
    json(404, {});
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({executablePath: nativeChromeExecutable(), headless: true});
  const context = await browser.newContext({ locale:'es-ES', viewport:{width:320,height:700} });
  const requests = [], errors = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    requests.push(url);
    return url.origin === origin ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7000);
  await page.goto(origin + base + 'staff.html');
  await page.getByRole('button', {name:'Iniciar sesión'}).click();
  await page.getByRole('button', {name:'Agencia QA', exact:true}).click();
  await page.locator('[data-staff-agency-profile]').waitFor();
  assert.equal(await page.getByText('Entidad de prueba', {exact:true}).count(), 1);
  assert.equal(await page.locator('[data-staff-import-open]').count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.ok(requests.every(u => u.origin === origin && !/(demo-bootstrap|full-demo|portal-public-entry|mitigation-public-entry)-/.test(u.pathname)));
  assert.ok(!requests.some(u => /staff-claims-workspace-/.test(u.pathname)), 'profile should not load the workspace client');
  await page.locator('[data-staff-import-open]').click();
  await page.locator('[data-import-read-focus="open-preview"]').click();
  await page.locator('[data-import-preview-focus="file"]').setInputFiles({
    name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from(csvText([csvRow('QA-ROW')])),
  });
  await page.locator('[data-import-preview-focus="preview"]').click();
  await page.locator('[data-import-preview-focus="proposal"]').click();
  await page.locator('[data-import-draft-focus="select-QA-ROW"]').waitFor();
  await page.getByRole('button', {name:'Volver al historial de importación'}).click();
  await page.locator('[data-import-read-focus="open-draft-attempt"]').click();
  await page.locator('[data-staff-import-draft]').waitFor();
  assert.equal(await page.locator('[data-import-draft-focus="select-QA-ROW"]').count(), 0);
  await page.getByRole('button', {name:'Volver al historial de importación'}).click();
  await page.getByRole('button', {name:'Volver al perfil'}).click();
  const openPortfolio = () => page.locator('[data-staff-portfolio-open]').click();
  const back = () => page.getByRole('button', {name:'Volver al perfil'}).click();
  const search = async q => {
    await page.getByRole('searchbox').fill(q);
    await page.getByRole('button', {name:'Buscar', exact:true}).click();
  };
  const row = number => page.locator('tr[data-staff-claim-row]').getByText(number, {exact:true}).first();
  const denied = page.getByText('No se pudo verificar el acceso a estos expedientes. Vuelve a buscar.');
  const hold = async q => {
    const release = Promise.withResolvers(), entered = Promise.withResolvers();
    heldRead = {q, release, entered};
    const timer = setTimeout(() => entered.reject(Error('Expected held claims request for ' + q)), 7000);
    try { await Promise.all([entered.promise, search(q)]); }
    finally { clearTimeout(timer); }
    return () => release.resolve();
  };
  await page.evaluate(() => {
    window.observedPortfolioCells = [];
    const collect = node => {
      if (!(node instanceof Element)) return;
      for (const cell of [node, ...node.querySelectorAll('td')]) {
        if (cell.matches('td')) window.observedPortfolioCells.push(cell.textContent);
      }
    };
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) collect(node);
    }).observe(document.body, {childList:true, subtree:true});
  });
  canReadClaims = false;
  await openPortfolio();
  await denied.waitFor();
  assert.deepEqual(claimsLog, [], 'denied admission must not read claims');
  canReadClaims = true;
  await search('');
  await row('A-todas-1').waitFor();
  await page.getByRole('button', {name:'Página siguiente'}).click();
  await row('A-todas-2').waitFor();
  await search('filtrado');
  await row('A-filtrado-1').waitFor();
  assert.equal(await page.getByRole('button', {name:'Página anterior'}).count(), 0);
  assert.equal(await row('A-todas-2').count(), 0);
  await page.getByRole('button', {name:'Página siguiente'}).click();
  await row('A-filtrado-2').waitFor();
  await page.getByRole('button', {name:'Página anterior'}).click();
  await row('A-filtrado-1').waitFor();
  assert.deepEqual(claimsLog.map(([,q,cursor])=>[q,cursor]), [
    ['', null], ['', 'A-todas'], ['filtrado', null], ['filtrado', 'A-filtrado'], ['filtrado', null],
  ]);
  const releaseRevoked = await hold('revocada');
  canReadClaims = false;
  releaseRevoked();
  await denied.waitFor();
  assert.equal(await row('A-revocada-1').count(), 0);
  canReadClaims = true;
  const releaseOld = await hold('lenta');
  await search('vigente');
  await row('A-vigente-1').waitFor();
  releaseOld();
  const oldRoot = await page.getByRole('searchbox').evaluateHandle(input => input.closest('form').parentElement);
  await back();
  await page.locator('[data-staff-agency-profile]').waitFor();
  assert.equal(await oldRoot.evaluate(root => root.isConnected), false);
  const retiredDomHasClaim = await oldRoot.evaluate(root => root.textContent.includes('A-vigente-1'));
  await oldRoot.dispose();
  await openPortfolio();
  await row('A-todas-1').waitFor();
  const releaseAgencyA = await hold('agencia-anterior');
  await back();
  await page.getByRole('button', {name:'Cambiar agencia'}).click();
  await page.getByRole('button', {name:'Segunda agencia QA'}).click();
  await page.locator('[data-staff-agency-profile]').waitFor();
  assert.equal(await page.locator('[data-staff-import-open]').count(), 0);
  assert.equal(await page.getByText('Agencia QA', {exact:true}).count(), 0);
  await openPortfolio();
  await row('B-todas-1').waitFor();
  releaseAgencyA();
  assert.equal(await row('A-vigente-1').count(), 0);
  const releaseSwitched = await hold('cambio-titular');
  currentMemberships[1] = { ...agencies[1], membershipId:'b6110000-0000-4000-8000-000000000009' };
  releaseSwitched();
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  assert.equal(await row('B-cambio-titular-1').count(), 0, 'a changed membership must not publish the old response');
  if (await page.getByRole('button', {name:'Volver al perfil'}).count()) await back();
  await page.locator('[data-staff-agency-profile]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.observedPortfolioCells.filter(value=> /revocada|lenta|agencia-anterior|cambio-titular/.test(value))), []);
  assert.equal(retiredDomHasClaim, false, 'retiring the portfolio clears private rows from its detached root');
  const scopedCalls = calls.filter(call => call.agencyId);
  assert.ok(scopedCalls.every(call => call.expectedMembership), 'Staff GET and POST requests bind the selected membership');
  assert.ok(scopedCalls.some(call => call.expectedMembership !== call.membership && call.path === '/v1/agency/my-capabilities'),
    'post-read verification must reject same-role session changes');
  const reads = calls.filter(call => call.path === '/v1/agency');
  assert.deepEqual([...new Set(reads.map(call => call.agencyId))], agencies.map(agency=>agency.agencyId));
  assert.deepEqual([...new Set(claimsLog.map(([agencyId])=>agencyId))], agencies.map(agency=>agency.agencyId));
  canRead = false;
  await page.getByRole('button', {name:'Volver a verificar'}).click();
  await page.getByText('Tu rol no permite consultar este perfil.').waitFor();
  assert.equal(await page.getByText('Entidad de prueba', {exact:true}).count(), 0);
  assert.equal(calls.filter(call => call.path === '/v1/agency').length, reads.length);
  await page.getByRole('button', {name:'Cerrar sesión'}).click();
  await page.getByRole('button', {name:'Iniciar sesión'}).waitFor();
  assert.equal(await page.locator('[data-staff-agency-profile], [data-staff-claim-row]').count(), 0);
  assert.equal(await page.getByText('Segunda agencia QA', {exact:true}).count(), 0);
  available = false;
  await page.reload();
  await page.getByText('No se pudo verificar el acceso del personal.').waitFor();
  assert.ok(calls.every(call => !call.demo));
  assert.deepEqual(errors, []);
  console.log('Staff browser PASS. Local synthetic API, login return, scoped profile, CSV preview to draft, draft recovery entry, portfolio paging and search, delayed reads, membership and permission changes, logout, fail-closed and 320px layout.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
