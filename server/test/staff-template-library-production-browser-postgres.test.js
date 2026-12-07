import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { admin } from './staff-shared-view-api-fixture.js';
import { portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { createStaffBrowserFixture } from './staff-dedicated-browser-fixture.js';
import { foreignAgency } from './staff-home-browser-pg-data.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pdfTextHex = value => [...value].map(character => {
  const code = character.codePointAt(0);
  const byte = code >= 0x20 && code <= 0x7e || code >= 0xa0 && code <= 0xff ? code : 0x3f;
  return byte.toString(16).padStart(2, '0').toUpperCase();
}).join('');
const templateCollection = '/v1/agency/document-template-drafts';
let foreignDraftId = null;

async function businessSnapshot(agencyIds) {
  const snapshot = {};
  for (const table of ['claims', 'documents', 'portal_requests']) {
    const rows = (await admin.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE agency_id=ANY($1::uuid[]) ORDER BY to_jsonb(t)::text`, [agencyIds])).rows;
    snapshot[table] = { count: rows.length, sha256: sha(JSON.stringify(rows)) };
  }
  return snapshot;
}

test('Dedicated Staff mounts the versioned template library, recovers writes, previews and downloads only a synthetic PDF under current membership authority', { timeout: 240000 }, async t => {
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME);
  const run = await createStaffBrowserFixture(t, evidence, { locale: 'es-ES', acceptDownloads: true });
  const { page, session, origin, fixture, events, errors, external, bundle, hashes, downloadsDirectory, holdResponse, loseWriteAcknowledgement } = run;
  const downloads = [];
  const moduleRequests = [];
  page.on('download', download => downloads.push(download));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.endsWith('.js')) moduleRequests.push(url.pathname);
  });
  const assistant = await createPortalStaffCookieFixture({
    admin, agencyId: ids.agency, upstream: 'http://127.0.0.1:' + fixture.app.server.address().port,
    publicOrigin: origin, role: 'assistant',
  });
  const assistantContext = await page.context().browser().newContext({
    ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 320, height: 900 },
  });
  t.after(async () => { await assistantContext.close(); await assistant.close(); });
  t.after(async () => { if (foreignDraftId) await admin.query('DELETE FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2', [foreignAgency, foreignDraftId]); });
  await assistantContext.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  await assistant.installBrowserSession(assistantContext);

  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['documents.templates.manage']::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'", [ids.agency]);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY[]::text[],version=version+1 WHERE agency_id=$1 AND role='assistant'", [ids.agency]);
  const baseline = await businessSnapshot([ids.agency, foreignAgency]);
  const templateName = 'T21 Synthetic reviewed template ' + randomUUID().slice(0, 8);
  const updatedName = templateName + ' version two';
  const libraryButton = p => p.locator('[data-staff-template-library-open]');
  const templateRoot = p => p.locator('.staff-template-library');
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const routeRequest = (pathname, method) => response => response.request().method() === method && new URL(response.url()).pathname === pathname;
  const waitLibrary = async p => {
    await templateRoot(p).waitFor();
    await p.locator('[data-template-focus="verify"]').waitFor();
  };
  const openLibrary = async p => {
    const entry = libraryButton(p);
    await entry.focus();
    await entry.press('Enter');
    await waitLibrary(p);
  };

  await page.goto(origin);
  await libraryButton(page).waitFor();
  assert.equal(await templateRoot(page).count(), 0, 'the template chunk is deferred until Staff opens it');
  const loadedBeforeTemplates = new Set(moduleRequests);
  const initialList = page.waitForResponse(routeRequest(templateCollection, 'GET'));
  await openLibrary(page);
  assert.ok(moduleRequests.some(asset => !loadedBeforeTemplates.has(asset)), 'opening the library fetches its deferred Staff chunk');
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
  await page.waitForFunction(() => document.activeElement?.id === 'section-title');
  await page.locator('[data-template-focus="new"]').waitFor();
  const initialLibraryLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  assert.deepEqual(initialLibraryLayout, { viewport: 320, document: 320 });
  assert.equal((await initialList).status(), 200);
  assert.ok(events.some(e => e.method === 'GET' && e.path === templateCollection && e.status === 200 && e.membership === session.membershipId));
  await page.screenshot({ path: path.join(evidence, 'template-library-es-320.png'), fullPage: true });

  await button(page, 'Nuevo template').click();
  await page.locator('[data-template-focus="field:name"]').fill(templateName);
  await page.locator('[data-template-focus="field:documentType"]').fill('estimate');
  await page.locator('[data-template-focus="field:content"]').fill('Carta para {{client.name}}. Reclamo {{claim.number}}.');
  await page.locator('[data-template-focus="mapping:add"]').click();
  await page.locator('[data-template-focus="field:mapping-0"]').fill('Claim number');
  await page.locator('[data-template-focus="field:source-0"]').selectOption('claim.number');
  await button(page, 'Revisar cambio').click();
  await button(page, 'Confirmar cambio').waitFor();
  assert.equal(events.filter(e => e.method === 'POST' && e.path === templateCollection).length, 0, 'review does not save a draft');
  const lostCreate = loseWriteAcknowledgement(templateCollection);
  const createAck = page.waitForResponse(routeRequest(templateCollection, 'POST'));
  await button(page, 'Confirmar cambio').click();
  const [lostResponse, originalCommit] = await Promise.all([createAck, lostCreate]);
  assert.equal(lostResponse.status(), 502, 'the browser saw the synthetic lost acknowledgement');
  assert.equal(originalCommit.statusCode, 201, 'PostgreSQL committed exactly one version');
  const created = JSON.parse(originalCommit.body.toString());
  await page.locator('[data-template-focus="recover:read"]').waitFor();
  const createPost = events.filter(e => e.method === 'POST' && e.path === templateCollection);
  assert.equal(createPost.length, 1);
  assert.ok(createPost[0].keyHash);

  await page.reload();
  await libraryButton(page).waitFor();
  await openLibrary(page);
  await page.locator('[data-template-focus="recover:read"]').waitFor();
  const recovery = page.waitForResponse(response => routeRequest('/v1/agency/document-template-draft-write-intent', 'GET')(response));
  await page.locator('[data-template-focus="recover:read"]').click();
  assert.equal((await recovery).status(), 200);
  const card = templateRoot(page).locator('.staff-workflow-card').filter({ hasText: templateName });
  await card.waitFor();
  assert.equal(events.filter(e => e.method === 'POST' && e.path === templateCollection).length, 1, 'reload recovery does not replay create');
  const saved = (await admin.query('SELECT id,version,status,name,content,field_mappings FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2', [ids.agency, created.id])).rows[0];
  assert.deepEqual(saved, { id: created.id, version: 1, status: 'draft', name: templateName, content: 'Carta para {{client.name}}. Reclamo {{claim.number}}.', field_mappings: [{ pdfField: 'Claim number', sourceField: 'claim.number' }] });
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE agency_id=$1 AND event_type='agency.document_template_draft.created' AND object_id=$2", [ids.agency, created.id])).rows[0].n, 1);

  await button(page, 'Abrir', card).click();
  await page.locator('[data-template-focus^="preview:"]').waitFor();
  const previewResponse = page.waitForResponse(response => new URL(response.url()).pathname === templateCollection + '/' + created.id + '/preview');
  const previewButton = templateRoot(page).locator('[data-template-focus="preview:' + created.id + ':1"]');
  await previewButton.click();
  const preview = await previewResponse;
  assert.equal(preview.status(), 200);
  const previewBody = await preview.json();
  assert.equal(previewBody.draftId, created.id);
  assert.equal(previewBody.version, 1);
  assert.equal(previewBody.previewOnly, true);
  assert.equal(previewBody.generated, false);
  assert.deepEqual(previewBody.externalEffects, []);
  assert.match(previewBody.content, /Jordan Rivera · DEMO/);
  assert.match(previewBody.content, /OCS-DEMO-1042/);
  assert.deepEqual(previewBody.fieldMappings.map(({ pdfField, sourceField, value }) => ({ pdfField, sourceField, value })), [
    { pdfField: 'Claim number', sourceField: 'claim.number', value: 'OCS-DEMO-1042' },
  ]);
  await button(page, 'Editar template').click();
  await page.locator('[data-template-focus="field:name"]').fill(updatedName);
  const updatedContent = 'Updated synthetic letter for {{client.name}} / {{claim.number}}.';
  await page.locator('[data-template-focus="field:content"]').fill(updatedContent);
  await button(page, 'Revisar cambio').click();
  const updatePath = templateCollection + '/' + created.id;
  const updateResponse = page.waitForResponse(routeRequest(updatePath, 'PATCH'));
  await button(page, 'Confirmar cambio').click();
  const updatedResponse = await updateResponse;
  assert.equal(updatedResponse.status(), 200);
  await templateRoot(page).locator('.staff-workflow-card').filter({ hasText: updatedName }).waitFor();
  const updated = (await admin.query('SELECT id,version,name,field_mappings FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2', [ids.agency, created.id])).rows[0];
  assert.deepEqual(updated, { id: created.id, version: 2, name: updatedName, field_mappings: [{ pdfField: 'Claim number', sourceField: 'claim.number' }] });
  const patch = events.find(e => e.method === 'PATCH' && e.path === updatePath);
  assert.equal(patch.status, 200);

  foreignDraftId = randomUUID();
  await admin.query(`INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,field_mappings,created_by,updated_by)
    VALUES($1,$2,'T21 Synthetic foreign template','estimate','Synthetic foreign content','[]'::jsonb,$3,$3)`, [foreignDraftId, foreignAgency, session.principalId]);
  const foreignRead = await session.request(templateCollection + '/' + foreignDraftId);
  assert.equal(foreignRead.status, 404, 'a real reference from another agency remains invisible');

  const openUpdatedCard = templateRoot(page).locator('.staff-workflow-card').filter({ hasText: updatedName });
  await button(page, 'Abrir', openUpdatedCard).click();
  await templateRoot(page).locator('[data-template-focus="pdf:begin"]').waitFor();
  const previewV2Response = page.waitForResponse(response => new URL(response.url()).pathname === templateCollection + '/' + created.id + '/preview');
  await templateRoot(page).locator('[data-template-focus="preview:' + created.id + ':2"]').click();
  const previewV2 = await previewV2Response;
  assert.equal(previewV2.status(), 200);
  const previewV2Body = await previewV2.json();
  assert.equal(previewV2Body.version, 2);
  assert.match(previewV2Body.content, /Updated synthetic letter for Jordan Rivera · DEMO \/ OCS-DEMO-1042\./);
  assert.deepEqual(previewV2Body.fieldMappings.map(({ pdfField, sourceField, value }) => ({ pdfField, sourceField, value })), [
    { pdfField: 'Claim number', sourceField: 'claim.number', value: 'OCS-DEMO-1042' },
  ]);
  const preparePdfReview = async () => {
    const previewControl = templateRoot(page).locator('[data-template-focus="preview:' + created.id + ':2"]');
    await previewControl.waitFor();
    await templateRoot(page).locator('[data-template-focus="pdf:begin"]').click();
    await templateRoot(page).locator('[data-template-focus="pdf:generate"]').waitFor();
  };
  const beforeArtifacts = await businessSnapshot([ids.agency, foreignAgency]);
  await preparePdfReview();
  const downloadCountBeforeGeneration = downloads.length;
  const filesBeforeGeneration = await readdir(downloadsDirectory);
  const generateResponse = page.waitForResponse(response => routeRequest(templateCollection + '/' + created.id + '/generate-demo-pdf', 'POST')(response));
  await templateRoot(page).locator('[data-template-focus="pdf:generate"]').click();
  const pdfResponse = await generateResponse;
  assert.equal(pdfResponse.status(), 200);
  const pdfHeaders = pdfResponse.headers();
  const pdfBytes = Buffer.from(await pdfResponse.body());
  assert.equal(pdfHeaders['x-ocs-artifact-mode'], 'synthetic-demo');
  assert.equal(pdfHeaders['x-ocs-template-id'], created.id);
  assert.equal(pdfHeaders['x-ocs-template-version'], '2');
  assert.equal(pdfHeaders['x-ocs-artifact-sha256'], sha(pdfBytes));
  assert.equal(Number(pdfHeaders['x-ocs-artifact-bytes']), pdfBytes.length);
  assert.match(pdfHeaders['content-type'], /^application\/pdf/);
  assert.ok(pdfBytes.toString('ascii').startsWith('%PDF-1.4\n'));
  assert.ok(pdfBytes.toString('ascii').trimEnd().endsWith('%%EOF'));
  const pdfText = pdfBytes.toString('ascii');
  for (const line of [
    'Updated synthetic letter for Jordan Rivera · DEMO / OCS-DEMO-1042.',
    'Claim number: OCS-DEMO-1042',
  ]) assert.ok(pdfText.includes('<' + pdfTextHex(line) + '> Tj T*'), 'PDF v2 contains exact synthetic text: ' + line);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(downloads.length, downloadCountBeforeGeneration, 'generating the PDF does not trigger a browser download');
  assert.deepEqual(await readdir(downloadsDirectory), filesBeforeGeneration, 'no file exists before the explicit download action');
  const noAutomaticDownloadBeforeClick = downloads.length === downloadCountBeforeGeneration
    && JSON.stringify(await readdir(downloadsDirectory)) === JSON.stringify(filesBeforeGeneration);
  assert.equal(noAutomaticDownloadBeforeClick, true);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('[data-template-focus="pdf:download"]').click();
  const download = await downloadPromise;
  assert.equal(await download.failure(), null);
  assert.equal(download.suggestedFilename(), 'ocs-demo-estimate.pdf');
  const downloadedBytes = await readFile(await download.path());
  assert.deepEqual(downloadedBytes, pdfBytes);
  assert.equal(await realpath(path.dirname(await download.path())), await realpath(downloadsDirectory));
  assert.equal(downloads.length, downloadCountBeforeGeneration + 1);
  assert.equal((await readdir(downloadsDirectory)).length, filesBeforeGeneration.length + 1);
  await writeFile(path.join(evidence, 'template-v2-synthetic-demo.pdf'), downloadedBytes, { mode: 0o600 });
  await templateRoot(page).getByRole('status').filter({ hasText: 'Descarga PDF iniciada.' }).waitFor();
  const pdfReadyLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  assert.deepEqual(pdfReadyLayout, { viewport: 320, document: 320 }, 'the reviewed and downloaded v2 library fits at 320 px');

  const libraryText = await templateRoot(page).innerText();
  assert.ok(libraryText.includes('Jordan Rivera · DEMO'));
  assert.ok(libraryText.includes('OCS-DEMO-1042'));
  const pdfAuditCount = async () => Number((await admin.query(`SELECT count(*)::int AS n FROM audit_events
    WHERE agency_id=$1 AND event_type='agency.document_template_draft.demo_pdf_generated' AND object_id=$2`, [ids.agency, created.id])).rows[0].n);
  assert.equal(await pdfAuditCount(), 1);
  assert.equal(downloads.length, 1);
  assert.deepEqual(await businessSnapshot([ids.agency, foreignAgency]), beforeArtifacts);
  await page.screenshot({ path: path.join(evidence, 'template-library-pdf-320.png'), fullPage: true });

  await templateRoot(page).locator('[data-template-focus="pdf:close"]').click();
  await preparePdfReview();
  const downloadsBeforeRevocation = downloads.length;
  const filesBeforeRevocation = await readdir(downloadsDirectory);
  const held = holdResponse(templateCollection + '/' + created.id + '/generate-demo-pdf', 'POST');
  const heldResponse = page.waitForResponse(response => routeRequest(templateCollection + '/' + created.id + '/generate-demo-pdf', 'POST')(response));
  await templateRoot(page).locator('[data-template-focus="pdf:generate"]').click();
  assert.equal(await held.received, 200);
  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY[]::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'", [ids.agency]);
  held.release();
  assert.equal((await heldResponse).status(), 200, 'the retained PDF response arrived after capability revocation');
  await templateRoot(page).getByRole('alert').filter({ hasText: 'Acceso retirado.' }).waitFor();
  assert.equal((await templateRoot(page).innerText()).includes(updatedName), false);
  assert.equal(await templateRoot(page).locator('[data-template-focus="pdf:download"]').count(), 0);
  assert.equal(await page.locator('[data-template-focus="pdf:download"]').count(), 0, 'revocation removes the download control');
  assert.equal(await pdfAuditCount(), 2, 'the held server response is audited but is not adopted into the browser');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(downloads.length, downloadsBeforeRevocation, 'the revoked retained response creates no second browser download');
  assert.deepEqual(await readdir(downloadsDirectory), filesBeforeRevocation, 'the revoked retained response creates no second file');
  const noSecondDownloadAfterRevocation = downloads.length === downloadsBeforeRevocation
    && JSON.stringify(await readdir(downloadsDirectory)) === JSON.stringify(filesBeforeRevocation);
  assert.equal(noSecondDownloadAfterRevocation, true);
  assert.deepEqual(await businessSnapshot([ids.agency, foreignAgency]), beforeArtifacts);

  const filesBeforeDeniedMember = events.length;
  const assistantPage = await assistantContext.newPage();
  assistantPage.setDefaultTimeout(7500);
  assistantPage.on('pageerror', error => errors.push(error.message));
  await assistantPage.goto(origin);
  await libraryButton(assistantPage).waitFor();
  await openLibrary(assistantPage);
  assert.equal(await assistantPage.locator('html').getAttribute('lang'), 'en');
  await assistantPage.waitForFunction(() => document.activeElement?.id === 'section-title');
  await templateRoot(assistantPage).getByRole('alert').filter({ hasText: 'Access withdrawn.' }).waitFor();
  assert.doesNotMatch(await templateRoot(assistantPage).innerText(), /Synthetic reviewed template|Jordan Rivera|OCS-DEMO-1042/);
  assert.equal(await templateRoot(assistantPage).locator('[data-template-focus="new"]').count(), 0);
  assert.equal(await templateRoot(assistantPage).locator('.staff-workflow-card').count(), 0);
  assert.equal(await assistantPage.evaluate(() => document.documentElement.scrollWidth), 320);
  assert.ok(events.some(e => e.path === '/v1/agency/my-capabilities' && e.membership === assistant.membershipId));
  assert.equal(events.filter(e => e.membership === assistant.membershipId && e.path === templateCollection).length, 0, 'the denied member cannot list templates');

  const focused = assistantPage.locator('[data-staff-template-library-back]');
  await focused.focus();
  assert.equal(await focused.evaluate(node => document.activeElement === node), true);
  assert.ok(filesBeforeDeniedMember < events.length);
  await focused.click();
  await libraryButton(assistantPage).waitFor();
  await templateRoot(assistantPage).waitFor({ state: 'detached' });
  await assistantPage.waitForFunction(() => document.activeElement?.id === 'section-title');
  assert.deepEqual(await businessSnapshot([ids.agency, foreignAgency]), beforeArtifacts);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.equal(fixture.providerCalls, 0);
  assert.ok(events.every(e => ['GET', 'POST', 'PATCH'].includes(e.method)));
  assert.ok(events.every(e => !e.path.includes('/portal') && !e.path.startsWith('/v1/claims')));

  await writeFile(path.join(evidence, 'template-library-journey.json'), JSON.stringify({
    bundle, hashes, dedicatedStaffHtml: true, dynamicImportAfterNavigation: true,
    role: 'adjuster', membershipBoundRequests: events.filter(e => e.membership === session.membershipId).length,
    assistantMembership: assistant.membershipId, nonManagerDeniedBeforeList: true, foreignTemplateReference404: true,
    createdTemplateId: created.id, recoveredAfterReload: true, createPostCount: 1, createdVersion: 1, updatedVersion: 2,
    structuredMapping: saved.field_mappings, syntheticPreviewValues: ['Jordan Rivera · DEMO', 'OCS-DEMO-1042'],
    pdfDraftId: pdfHeaders['x-ocs-template-id'], pdfVersion: Number(pdfHeaders['x-ocs-template-version']),
    pdfByteCount: downloadedBytes.length, pdfSha256: sha(downloadedBytes), explicitPhysicalDownload: true,
    retainedResponseRevoked: true, retainedResponseAuditCount: await pdfAuditCount(), noAutomaticDownloadBeforeClick,
    noSecondDownloadAfterRevocation,
    businessSnapshotUnchanged: true,
    layouts: [{ stage: 'library', ...initialLibraryLayout }, { stage: 'pdf-v2', ...pdfReadyLayout }], languages: ['es', 'en'],
    keyboardNavigation: true, providerCalls: fixture.providerCalls, externalRequests: external.length, errors,
    productionEvidence: false,
  }, null, 2));
});

