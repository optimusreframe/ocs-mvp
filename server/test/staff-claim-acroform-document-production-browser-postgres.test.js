import './family-dedicated-test-database.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';
import { PDFDocument } from 'pdf-lib';
import { pool, admin, fixture as staffDataFixture } from './staff-shared-view-api-fixture.js';
import { portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import { createStaffBrowserFixture } from './staff-dedicated-browser-fixture.js';
import { portalSessionForHolder, portalBrowser } from './staff-holder-removal-portal-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';
import { syntheticPdfForm, syntheticMappings } from './pdf-template-form-fixture.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { createTemplateSourceBindingRepository } from '../documents/template-source-bindings.js';
import { createTemplateSourceScanWorker } from '../documents/template-source-scan-worker.js';
import { createTemplateSourceProfileWorker } from '../documents/template-source-profile-worker.js';
import { createDocumentScanWorker, SCANNER_ACTOR_ID } from '../documents/scan-worker.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { assertOcsTestDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const scanner = new Pool({ connectionString: assertOcsTestDatabaseUrl(localScannerDatabaseUrl(), 'ocs_scanner').href, max: 3 });
after(() => scanner.end());
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pathFor = (claimId, draftId) => `/v1/claims/${claimId}/document-template-artifacts/${draftId}`;
const waitFor = async (predicate, message) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(typeof message === 'function' ? await message() : message);
};
const enter = async locator => {
  await locator.focus();
  if (await locator.isDisabled().catch(() => false)) {
    await waitFor(async () => !(await locator.isDisabled()), 'keyboard target remained unavailable during authorized document refresh');
    await locator.focus();
  }
  await locator.press('Enter');
};

test('Dedicated Staff reviews and creates one AcroForm claim document, recovers the lost acknowledgement, and Portal never receives it', { timeout: 300000 }, async t => {
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME);
  const run = await createStaffBrowserFixture(t, evidence, {
    useProductionRateLimit: true,
    locale: 'es-ES',
    acceptDownloads: true,
    allowClaimQuarantine: true,
  });
  const { page, session, origin, fixture, events, errors, external, hashes, bundle, downloadsDirectory, loseWriteAcknowledgement } = run;
  const claimContextVersions = [];
  page.on('response', async response => {
    if (response.request().method() !== 'GET' || new URL(response.url()).pathname !== `/v1/claims/${ids.claim}`) return;
    try { const body = await response.json(); claimContextVersions.push({ version: body.version, id: body.id, clientId: body.clientId }); } catch {}
  });
  const data = await staffDataFixture(t, { seedViews: false, existingAgencyId: ids.agency });
  const templateOwner = data.actors['admin-a'];
  const claimNumber = 'SYN-ACROFORM-' + randomUUID().slice(0, 8).toUpperCase();
  const templateName = 'Synthetic AcroForm claim output ' + randomUUID().slice(0, 8);
  const draftId = randomUUID();
  const storageRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-acroform-claim-source-'));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  const sourceKeys = new Set();
  const sourceStorage = createLocalPrivateStorageAdapter({ root: storageRoot });
  const repositoryStorage = {
    ...sourceStorage,
    async write(input) { sourceKeys.add(input.storageKey); return sourceStorage.write(input); },
  };
  const productionStorage = fixture.privateStorageAdapter;
  const productionRead = productionStorage.read;
  const productionWrite = productionStorage.write;
  const productionRemove = productionStorage.remove;
  productionStorage.read = input => sourceKeys.has(input.storageKey) ? sourceStorage.read(input) : productionRead(input);
  productionStorage.write = input => sourceKeys.has(input.storageKey) ? sourceStorage.write(input) : productionWrite(input);
  productionStorage.remove = input => sourceKeys.has(input.storageKey) ? sourceStorage.remove(input) : productionRemove(input);

  await admin.query("UPDATE agency_role_capabilities SET capabilities=$2,version=version+1 WHERE agency_id=$1 AND role='adjuster'", [ids.agency, ['claims.read', 'clients.read', 'documents.read', 'documents.write', 'documents.templates.manage']]);
  await admin.query("UPDATE agency_access_policies SET claim_scope='agency_wide',client_scope='agency_wide',client_contact_visibility='visible',document_access='all',mortgage_visibility='visible',version=version+1 WHERE agency_id=$1 AND role='adjuster'", [ids.agency]);
  await admin.query('UPDATE claims SET claim_number=$3,assignee_membership_id=$4 WHERE agency_id=$1 AND id=$2', [ids.agency, ids.claim, claimNumber, session.membershipId]);
  await admin.query("UPDATE clients SET display_name='Synthetic AcroForm Policyholder Client' WHERE agency_id=$1 AND id=$2", [ids.agency, ids.client]);

  const privateSource = (await syntheticPdfForm()).bytes;
  const assetRepo = createTemplateSourceAssetRepository({ pool, privateStorageAdapter: repositoryStorage });
  const bindings = createTemplateSourceBindingRepository({ pool, privateStorageAdapter: repositoryStorage });
  await admin.query(`INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by)
    VALUES($1,$2,$3,'estimate','Synthetic AcroForm template',$4,$4)`, [draftId, ids.agency, templateName, templateOwner.id]);
  const asset = await assetRepo.register(templateOwner, { draftId, templateVersion: 1, key: randomUUID(), bytes: privateSource });
  const scannerRole = (await scanner.query('SELECT session_user')).rows[0].session_user;
  await admin.query(`INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id)
    VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [ids.agency, scannerRole, SCANNER_ACTOR_ID]);
  const sourceScanner = createTemplateSourceScanWorker({ pool: scanner, privateStorageAdapter: repositoryStorage, agencyId: ids.agency, assetId: asset.id, scan: async () => ({ status: 'clean' }) });
  assert.equal((await sourceScanner.processOne()).status, 'clean', 'synthetic source file passes the local source malware-scan stand-in');
  const sourceProfiler = createTemplateSourceProfileWorker({ pool: scanner, privateStorageAdapter: repositoryStorage, agencyId: ids.agency, assetId: asset.id });
  assert.equal((await sourceProfiler.processOne()).status, 'accepted', 'the local profile worker inspects the AcroForm fields');
  const inventory = await assetRepo.readInventory(templateOwner, {
    draftId, templateVersion: 1, assetId: asset.id, sourceTemplateVersion: asset.templateVersion,
    sourceVersion: asset.version, sha256: asset.sha256, rendererProfile: asset.rendererProfile, inspectorVersion: 'acroform-inspector-v1',
  });
  const binding = (await bindings.bind(templateOwner, { key: randomUUID(), reference: inventory.reference, mappings: syntheticMappings() })).binding;
  const portalSession = await portalSessionForHolder({ admin, agencyId: ids.agency, holderId: ids.holder, app: fixture.app, origin });
  const portal = await portalBrowser(t, { staffPage: page, session: portalSession, origin, errors, external });

  const row = page.locator(`[data-staff-claim-open="${ids.claim}"]`);
  await page.goto(origin);
  await enter(page.locator('[data-staff-portfolio-open]'));
  await row.waitFor();
  await enter(row);
  await page.locator(`[data-staff-claim-summary="${ids.claim}"]`).waitFor();
  await enter(page.getByRole('button', { name: 'Documentos del expediente', exact: true }));
  const documents = page.locator('[data-staff-claim-documents]');
  await documents.waitFor();
  const chooseTemplate = documents.getByRole('button', { name: 'Elegir template', exact: true });
  await chooseTemplate.waitFor();
  await waitFor(async () => !(await chooseTemplate.isDisabled()), async () => 'template action did not unlock after the authorized document page completed');
  const layout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  assert.equal(layout.viewport, 320);
  assert.ok(layout.document <= 321, 'dedicated claim Documents remains within the 320 px viewport');
  await enter(chooseTemplate);
  const templateButton = documents.locator(`[data-claim-template-focus="template:${draftId}"]`);
  await waitFor(async () => await templateButton.count() === 1 && !(await templateButton.isDisabled()), async () => 'active bound template was not listed: ' + JSON.stringify({
    claimContextVersions,
    templateButtonCount: await templateButton.count(),
    openDisabled: await documents.locator('[data-claim-template-focus="open"]').isDisabled().catch(() => null),
    documentsText: (await documents.innerText()).slice(0, 1200),
    templateCatalogReads: events.filter(event => /document-template-drafts/.test(event.path)),
  }));
  await enter(templateButton);
  await enter(documents.locator('[data-claim-template-focus="review"]'));
  const sourceReviewResponse = await page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === pathFor(ids.claim, draftId) + '/source-review');
  assert.equal(sourceReviewResponse.status(), 200);
  const reviewed = await sourceReviewResponse.json();
  assert.equal(reviewed.claimVersion, 1);
  assert.equal(reviewed.templateVersion, 2);
  assert.equal(reviewed.pages, 2);
  assert.deepEqual(reviewed.mappedFields.map(field => ({ name: field.pdfField, value: field.value })), [
    { name: 'Client Name', value: 'Synthetic AcroForm Policyholder Client' },
    { name: 'Claim Number', value: claimNumber },
    { name: 'Loss Region', value: 'FL' },
  ]);
  await documents.getByText('Client Name: Synthetic AcroForm Policyholder Client', { exact: true }).waitFor();
  await documents.getByText('Claim Number: ' + claimNumber, { exact: true }).waitFor();
  assert.equal((await admin.query('SELECT count(*)::int n FROM documents WHERE agency_id=$1 AND claim_id=$2 AND document_type=\'generated_template\'', [ids.agency, ids.claim])).rows[0].n, 0, 'review is read-only before explicit confirmation');
  assert.equal(events.filter(event => event.method === 'POST' && event.path === pathFor(ids.claim, draftId)).length, 0);

  const artifactPath = pathFor(ids.claim, draftId);
  const lostAcknowledgement = loseWriteAcknowledgement(artifactPath);
  const postResponsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === artifactPath);
  await enter(documents.getByRole('button', { name: 'Crear documento interno', exact: true }));
  const lostResponse = await postResponsePromise;
  const committedResponse = await lostAcknowledgement;
  assert.equal(lostResponse.status(), 502, 'the browser observes the deliberately lost acknowledgement');
  assert.equal(committedResponse.statusCode, 201, 'the real local PostgreSQL transaction committed the one artifact');
  await documents.getByRole('button', { name: 'Consultar resultado', exact: true }).waitFor();
  let output = (await admin.query(`SELECT id,document_type,file_name,media_type,byte_size,content_sha256,classification,visibility,policyholder_id,scan_status,status,storage_key,content_version,visibility_revision
    FROM documents WHERE agency_id=$1 AND claim_id=$2 AND document_type='generated_template'`, [ids.agency, ids.claim])).rows[0];
  assert.ok(output);
  assert.equal(output.classification, 'internal');
  assert.equal(output.visibility, 'internal');
  assert.equal(output.policyholder_id, null);
  assert.equal(output.scan_status, 'pending');
  assert.equal(output.status, 'quarantined');
  assert.equal(Number((await admin.query('SELECT count(*)::int n FROM documents WHERE agency_id=$1 AND claim_id=$2 AND document_type=\'generated_template\'', [ids.agency, ids.claim])).rows[0].n), 1);
  assert.equal(Number((await admin.query('SELECT count(*)::int n FROM claim_template_artifact_receipts WHERE agency_id=$1 AND document_id=$2', [ids.agency, output.id])).rows[0].n), 1);
  const provenance = (await admin.query(`SELECT source_binding_id,source_binding_sha256,source_review_sha256,template_version,claim_version,template_snapshot
    FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2`, [ids.agency, output.id])).rows[0];
  assert.equal(provenance.source_binding_id, binding.id);
  assert.equal(provenance.source_binding_sha256, binding.bindingSha256);
  assert.equal(provenance.template_version, 2);
  assert.equal(provenance.claim_version, 1);
  assert.equal(provenance.source_review_sha256, reviewed.sourceReviewSha256, 'sealed provenance carries the digest from the exact source review shown to Staff');
  const generationAudit = (await admin.query(`SELECT id,actor_id,changes FROM audit_events
    WHERE agency_id=$1 AND event_type='document.template_artifact.generated' AND object_id=$2`, [ids.agency, output.id])).rows;
  assert.equal(generationAudit.length, 1, 'the successful artifact POST creates one generation audit');
  assert.equal(generationAudit[0].changes.templateVersion, 2);
  assert.equal(generationAudit[0].changes.claimVersion, 1);
  assert.equal(generationAudit[0].changes.byteSize, Number(output.byte_size));
  const quarantinedBytes = await fixture.privateStorageAdapter.read({ storageKey: output.storage_key, expectedSha256: output.content_sha256, expectedSize: Number(output.byte_size) });
  assert.equal(sha(quarantinedBytes), output.content_sha256);
  assert.equal(quarantinedBytes.length, Number(output.byte_size));
  const generatedId = output.id;
  const documentReadPath = `/v1/claims/${ids.claim}/documents/${generatedId}`;
  const contentPath = documentReadPath + '/content';
  const staffContentBeforeScan = await session.request(contentPath);
  assert.equal(staffContentBeforeScan.status, 404, 'the real Staff session is denied document bytes until its scan is clean');
  await staffContentBeforeScan.arrayBuffer();
  await page.reload();
  await enter(page.locator('[data-staff-portfolio-open]'));
  await enter(page.locator(`[data-staff-claim-open="${ids.claim}"]`));
  await enter(page.getByRole('button', { name: 'Documentos del expediente', exact: true }));
  await documents.getByRole('button', { name: 'Consultar resultado', exact: true }).waitFor();
  const intentPath = artifactPath.replace('/document-template-artifacts/', '/document-template-artifact-intents/');
  const recoveryPromise = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === intentPath);
  await enter(documents.getByRole('button', { name: 'Consultar resultado', exact: true }));
  const recovered = await recoveryPromise;
  assert.equal(recovered.status(), 200);
  await documents.getByRole('button', { name: 'Ver documento', exact: true }).waitFor();
  const openMetadataPromise = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === documentReadPath);
  await enter(documents.getByRole('button', { name: 'Ver documento', exact: true }));
  assert.equal((await openMetadataPromise).status(), 200);
  const opened = documents.locator(`[data-staff-claim-document-open="${generatedId}"]`);
  await opened.locator('[data-staff-claim-document-heading]').waitFor();
  await opened.getByRole('status').getByText(/Escaneo pendiente/).waitFor();
  assert.equal(await opened.getByRole('button', { name: 'Descargar archivo', exact: true }).count(), 0, 'pending/quarantined output has no download action');
  assert.equal(events.some(event => event.method === 'GET' && event.path === documentReadPath + '/content'), false, 'Staff has not requested output bytes before scan');
  const openedFocus = await page.evaluate(() => ({
    headingFocused: document.activeElement?.matches('[data-staff-claim-document-heading]') ?? false,
    outlineWidth: document.activeElement ? getComputedStyle(document.activeElement).outlineWidth : '0px',
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  assert.equal(openedFocus.headingFocused, true, 'opening exact document moves keyboard focus to its heading');
  assert.ok(openedFocus.document <= openedFocus.viewport + 1, 'opened document view remains within the mobile viewport');

  await portal.page.goto(origin + '/#portal');
  await portal.page.locator('article').filter({ has: portal.page.getByRole('heading', { name: claimNumber, exact: true }) }).waitFor();
  assert.equal(await portalSession.stillInstalled(portal.context), true, 'same holder session is active before output scan');
  const portalListBefore = await portal.page.evaluate(async () => {
    const response = await fetch('/v1/portal/claims', { credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(portalListBefore.status, 200);
  assert.ok(portalListBefore.body.items.some(item => item.id === ids.claim));
  assert.ok(!portalListBefore.body.items.flatMap(item => item.documents).some(document => document.id === generatedId));
  const portalDirectBefore = await portal.page.evaluate(async path => {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, contentType: response.headers.get('content-type'), body: await response.text() };
  }, `/v1/portal/claims/${ids.claim}/documents/${generatedId}/content`);
  assert.equal(portalDirectBefore.status, 404, 'policyholder cannot directly read quarantined internal output');
  assert.doesNotMatch(portalDirectBefore.body, /Synthetic AcroForm|%PDF/);
  assert.equal(await portal.page.getByText(output.file_name, { exact: true }).count(), 0);

  const outputScanner = createDocumentScanWorker({ pool: scanner, privateStorageAdapter: fixture.privateStorageAdapter, agencyId: ids.agency, documentId: generatedId, scan: async () => ({ status: 'clean' }) });
  assert.equal((await outputScanner.processOne()).status, 'clean', 'local synthetic output scan marks the generated private file clean');
  output = (await admin.query(`SELECT id,document_type,file_name,media_type,byte_size,content_sha256,classification,visibility,policyholder_id,scan_status,status,storage_key,content_version,visibility_revision
    FROM documents WHERE agency_id=$1 AND id=$2`, [ids.agency, generatedId])).rows[0];
  assert.equal(output.scan_status, 'clean');
  assert.equal(output.status, 'available_internal');
  assert.equal(output.visibility, 'internal');
  assert.equal(output.classification, 'internal');
  await enter(opened.getByRole('button', { name: 'Volver a documentos', exact: true }));
  await enter(documents.getByRole('button', { name: 'Actualizar documentos', exact: true }));
  await documents.getByRole('button', { name: 'Ver documento', exact: true }).waitFor();
  const refreshedRead = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === documentReadPath);
  await enter(documents.getByRole('button', { name: 'Ver documento', exact: true }));
  assert.equal((await refreshedRead).status(), 200);
  const downloadButton = page.locator(`[data-staff-claim-document-open="${generatedId}"] button`).filter({ hasText: 'Descargar archivo' });
  await waitFor(async () => await downloadButton.count() === 1, 'clean scanned output did not expose its explicit download button');
  const downloadResponse = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === contentPath);
  const downloadPromise = page.waitForEvent('download');
  await enter(downloadButton);
  const downloaded = await downloadPromise;
  assert.equal(await downloaded.failure(), null);
  const downloadedBytes = await readFile(await downloaded.path());
  const contentResponse = await downloadResponse;
  assert.equal(contentResponse.status(), 200);
  assert.equal(downloaded.suggestedFilename(), output.file_name);
  const privateBytes = await fixture.privateStorageAdapter.read({ storageKey: output.storage_key, expectedSha256: output.content_sha256, expectedSize: Number(output.byte_size) });
  assert.deepEqual(downloadedBytes, privateBytes, 'explicit Staff download is the exact scanned, private stored object');
  assert.equal(sha(downloadedBytes), output.content_sha256);
  assert.equal(downloadedBytes.length, Number(output.byte_size));
  const pdf = await PDFDocument.load(downloadedBytes);
  const fields = Object.fromEntries(pdf.getForm().getFields().map(field => [field.getName(), field.getText?.() ?? null]));
  assert.deepEqual(fields, Object.fromEntries(reviewed.mappedFields.map(field => [field.pdfField, field.value])));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'scanned document view remains responsive at 320 px');
  await writeFile(path.join(evidence, 'synthetic-claim-acroform-output.pdf'), downloadedBytes, { mode: 0o600 });
  await page.screenshot({ path: path.join(evidence, 'staff-acroform-document-320.png'), fullPage: true });

  const portalListAfter = await portal.page.evaluate(async () => {
    const response = await fetch('/v1/portal/claims', { credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(portalListAfter.status, 200);
  assert.equal(await portalSession.stillInstalled(portal.context), true, 'the same holder session remains active after output scan');
  assert.ok(!portalListAfter.body.items.flatMap(item => item.documents).some(document => document.id === generatedId));
  const portalDirectAfter = await portal.page.evaluate(async path => {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, contentType: response.headers.get('content-type'), body: await response.text() };
  }, `/v1/portal/claims/${ids.claim}/documents/${generatedId}/content`);
  assert.equal(portalDirectAfter.status, 404, 'policyholder still cannot read the internal document after its scan');
  assert.doesNotMatch(portalDirectAfter.body, /Synthetic AcroForm|%PDF/);
  await portal.page.reload();
  await portal.page.locator('article').filter({ has: portal.page.getByRole('heading', { name: claimNumber, exact: true }) }).waitFor();
  assert.equal(await portalSession.stillInstalled(portal.context), true);
  assert.equal(await portal.page.getByText(output.file_name, { exact: true }).count(), 0);

  const artifactPosts = events.filter(event => event.method === 'POST' && event.path === artifactPath);
  assert.equal(artifactPosts.length, 1, 'lost acknowledgement recovery never replays artifact POST');
  assert.equal(artifactPosts[0].lostAcknowledgement, true);
  assert.equal(events.filter(event => event.method === 'POST' && event.path === artifactPath + '/source-review').length, 1);
  assert.equal(events.filter(event => event.method === 'GET' && event.path === contentPath).length, 1, 'Staff downloaded bytes only after the output scan');
  assert.equal(fixture.providerCalls, 0);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  const staffAssets = Object.fromEntries(Object.entries(hashes).filter(([name]) => /^assets\/(?:staff-entry-claim-documents-[^/]+\.js|staff-[^/]+\.css)$/.test(name)));
  const portalAssets = Object.fromEntries(Object.entries(portal.hashes));
  const summary = {
    productionEvidence: false,
    surfaces: {
      staff: { bundleId: bundle ?? null, profile: run.profile, servedAssets: staffAssets, allServedHashes: hashes },
      portal: { bundleId: portal.portalBundle ?? null, servedAssets: portalAssets },
    },
    browserRuntime: process.version,
    viewportWidth: 320,
    source: { status: 'clean', profile: 'accepted', sha256: asset.sha256, templateVersion: 2, bindingId: binding.id },
    review: { claimVersion: reviewed.claimVersion, templateVersion: reviewed.templateVersion, pages: reviewed.pages, mappedFields: reviewed.mappedFields.map(field => ({ pdfField: field.pdfField, value: field.value })) },
    lostAcknowledgement: { browserStatus: lostResponse.status(), committedStatus: committedResponse.statusCode, postCount: artifactPosts.length, recoveredIntentStatus: recovered.status() },
    output: { id: generatedId, sha256: output.content_sha256, byteSize: Number(output.byte_size), scanStatus: output.scan_status, visibility: output.visibility, classification: output.classification, policyholderId: output.policyholder_id, downloadedSha256: sha(downloadedBytes), downloadedByteSize: downloadedBytes.length, fields },
    staff: { preScanContentStatus: staffContentBeforeScan.status, postScanContentStatus: contentResponse.status(), generationAuditId: generationAudit[0].id },
    portal: { holderSessionRetained: true, preScanListStatus: portalListBefore.status, preScanDirectStatus: portalDirectBefore.status, postScanListStatus: portalListAfter.status, postScanDirectStatus: portalDirectAfter.status, generatedDocumentListedBeforeOrAfter: false },
    checks: { oneOutputRow: true, oneReceipt: true, exactSourceBinding: true, exactSourceReviewDigest: true, oneGenerationAudit: true, noPreScanDownload: true, noPortalContentBeforeOrAfterScan: true, mobileLayout320: true, noExternalRequests: true, providerCalls: fixture.providerCalls },
  };
  await writeFile(path.join(evidence, 'verified.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
});
