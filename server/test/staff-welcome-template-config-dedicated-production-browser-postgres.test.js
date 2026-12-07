import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { admin } from './staff-shared-view-api-fixture.js';
import { portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { createStaffBrowserFixture } from './staff-dedicated-browser-fixture.js';
import { portalSessionForHolder } from './staff-holder-removal-portal-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';
import { intakeStages, intakeTransitions } from './staff-entry-workflow-native.js';
import { archiveTransitions } from './staff-entry-archive-native.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const clickByKeyboard = async locator => { await locator.focus(); await locator.press('Enter'); };
const moveToTextareaEnd = async (page, locator) => {
  const key = await page.evaluate(() => /Mac/i.test(navigator.platform) ? 'Meta+ArrowDown' : 'Control+End');
  await locator.press(key);
};
const textareaPosition = locator => locator.evaluate(node => ({
  focused: document.activeElement === node,
  readOnly: node.readOnly,
  disabled: node.disabled,
  caretAtEnd: node.selectionStart === node.value.length,
  valueLength: node.value.length,
  scrollTop: node.scrollTop,
  scrollHeight: node.scrollHeight,
  clientHeight: node.clientHeight,
}));
const keys = ['subject', 'body', 'subjectEs', 'bodyEs'];
const caps = {
  reader: ['clients.read', 'claims.read'],
  writer: ['clients.read', 'claims.read', 'claims.write', 'approvals.read', 'approvals.write'],
};
const waitPath = (page, method, pathname, status) => page.waitForResponse(response => {
  const url = new URL(response.url());
  return response.request().method() === method && url.pathname === pathname
    && (status === undefined || response.status() === status);
});
const waitRequest = (page, method, pathname) => page.waitForRequest(request => {
  const url = new URL(request.url());
  return request.method() === method && url.pathname === pathname;
});
const render = (value, values) => value.replace(/\{\{(agency_name|claim_number|policyholder_name)\}\}/g, (_all, key) => values[key]);

test('Dedicated Staff configures bilingual Welcome, preserves old drafts, and new Claim provenance reaches only its linked Portal holder', { timeout: 300000 }, async t => {
  const setCapabilities = async (role, values) => {
    const result = await admin.query(
      'UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role=$3',
      [values, ids.agency, role],
    );
    assert.equal(result.rowCount, 1, 'the synthetic agency has the expected capability row');
  };
  await setCapabilities('adjuster', caps.reader);
  const run = await createStaffBrowserFixture(t, evidence, { locale: 'es-ES' });
  const { page, origin, session: author, fixture, events, errors, external, reserveReadWindow, loseWriteAcknowledgement } = run;
  const templateBindings = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/v1/agency/welcome-template') {
      const headers = request.headers();
      templateBindings.push({ method: request.method(), agencyId: headers['x-ocs-agency-id'], membershipId: headers['x-ocs-expected-membership-id'] });
    }
  });
  const upstream = 'http://127.0.0.1:' + fixture.app.server.address().port;
  const reviewer = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, role: 'agency_admin' });
  t.after(() => reviewer.close());
  assert.notEqual(author.principalId, reviewer.principalId, 'a separate Staff principal is available to review the resulting draft');

  const longSubjectEn = ('English {{claim_number}} · ' + 'Read every part of this complete subject carefully · '.repeat(3)).trimEnd() + ' END';
  const longSubjectEs = ('Asunto ES {{claim_number}} · ' + 'Lee el asunto completo en esta pantalla estrecha · '.repeat(3)).trimEnd() + ' FIN';
  const longBodyEn = 'English template text for keyboard reading at a narrow viewport. '.repeat(24)
    + '{{policyholder_name}} · {{claim_number}} · {{agency_name}} · /#portal · END';
  const longBodyEs = 'Texto español para leer con teclado en una pantalla estrecha. '.repeat(24)
    + '{{policyholder_name}} · {{claim_number}} · {{agency_name}} · /#portal · FIN';
  const baselineTemplate = (await admin.query(
    'SELECT version FROM agency_portal_welcome_templates WHERE agency_id=$1', [ids.agency],
  )).rows[0];
  const seedResponse = await reviewer.request('/v1/agency/welcome-template', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'if-match': '"' + (baselineTemplate?.version ?? 0) + '"', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ subject: longSubjectEn, body: longBodyEn, subjectEs: longSubjectEs, bodyEs: longBodyEs }),
  });
  const seededTemplate = await seedResponse.json();
  assert.equal(seedResponse.status, 200, JSON.stringify(seededTemplate));

  const { rows: [links] } = await admin.query(
    'SELECT c.property_id AS "propertyId",c.policy_id AS "policyId",c.region FROM claims c JOIN properties p ON p.agency_id=c.agency_id AND p.id=c.property_id WHERE c.agency_id=$1 AND c.id=$2',
    [ids.agency, ids.claim],
  );
  assert.ok(links?.propertyId && links.region);
  await admin.query('UPDATE clients SET created_by=$1 WHERE agency_id=$2 AND id=$3', [author.principalId, ids.agency, ids.client]);
  const workflow = { id: randomUUID(), version: 37, stage: 'initial_inspection' };
  await admin.query(
    `INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)
     VALUES($1,$2,$3,'published',$4,$5,$6)`,
    [workflow.id, ids.agency, workflow.version, workflow.stage, JSON.stringify(intakeStages), JSON.stringify([...intakeTransitions, ...archiveTransitions])],
  );
  const createClaim = async (actor, lossDate) => {
    const response = await actor.request('/v1/claims', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify({
        clientId: ids.client,
        propertyId: links.propertyId,
        policyId: links.policyId,
        policyholderIds: [ids.holder],
        lossType: 'fire',
        lossDate,
        region: links.region,
      }),
    });
    const payload = await response.json();
    assert.equal(response.status, 201, JSON.stringify(payload));
    return payload;
  };
  const templateBefore = (await admin.query(
    'SELECT version FROM agency_portal_welcome_templates WHERE agency_id=$1', [ids.agency],
  )).rows[0]?.version ?? 0;
  const historyBefore = Number((await admin.query(
    'SELECT count(*)::integer AS n FROM agency_portal_welcome_template_history WHERE agency_id=$1', [ids.agency],
  )).rows[0].n);
  const priorClaim = await createClaim(reviewer, '2026-10-18');
  const draftRows = async claimId => (await admin.query(
    `SELECT id,status,version,claim_id AS "claimId",action_type AS "actionType",preview,created_by AS "createdBy",decided_by AS "decidedBy"
       FROM approval_requests WHERE agency_id=$1 AND claim_id=$2 AND action_type='email_draft' ORDER BY id`,
    [ids.agency, claimId],
  )).rows;
  const [priorDraftBefore] = await draftRows(priorClaim.id);
  assert.ok(priorDraftBefore);
  assert.match(priorDraftBefore.preview.details, new RegExp(`agency template v${templateBefore}`));
  const priorDraftSnapshot = structuredClone(priorDraftBefore);
  const templateAuditBefore = Number((await admin.query(
    "SELECT count(*)::integer AS n FROM audit_events WHERE agency_id=$1 AND event_type='agency.welcome_template.updated'", [ids.agency],
  )).rows[0].n);
  const deliveriesBefore = Number((await admin.query(
    'SELECT count(*)::integer AS n FROM portal_delivery_outbox WHERE agency_id=$1', [ids.agency],
  )).rows[0].n);

  await page.goto(origin);
  await page.locator('[data-staff-welcome-template-open]').waitFor();
  assert.equal(await page.locator('[data-staff-welcome-approvals-open]').count(), 0, 'claims.read alone exposes configuration while the approval queue has its own permission');
  assert.equal(await page.locator('[data-staff-agency-branding-open]').count(), 0, 'claims.read alone does not grant the branding administrator');
  assert.equal(await page.locator('[data-staff-access-policies-open]').count(), 0, 'claims.read alone does not grant the access-policy administrator');
  await run.reserveReadWindow(5);
  const initialTemplateRead = waitPath(page, 'GET', '/v1/agency/welcome-template', 200);
  const heldInitialRead = run.holdRead('/v1/agency/welcome-template');
  t.after(() => heldInitialRead.release());
  await clickByKeyboard(page.locator('[data-staff-welcome-template-open]'));
  const host = page.locator('[data-staff-welcome-template-host]');
  await host.waitFor();
  await host.locator('[data-staff-welcome-template]').waitFor();
  assert.equal(await heldInitialRead.received, 200);
  await host.locator('[data-staff-welcome-template-loading]').waitFor();
  assert.equal(await host.locator('[data-staff-welcome-template-version]').count(), 0, 'a pending read is not presented as a loaded version');
  assert.equal(await host.locator('[data-staff-welcome-subject]').count(), 0, 'a pending read does not show empty text fields as the saved template');
  const pendingReadState = {
    loadingVisible: await host.locator('[data-staff-welcome-template-loading]').count() === 1,
    loadedVersionCount: await host.locator('[data-staff-welcome-template-version]').count(),
    subjectFieldCount: await host.locator('[data-staff-welcome-subject]').count(),
  };
  heldInitialRead.release();
  await initialTemplateRead;
  await host.locator('[data-staff-welcome-template-read-only]').waitFor();
  assert.equal(await host.locator('[data-staff-welcome-template-version]').innerText(), ' · ' + templateBefore);
  const readSubjectEs = host.getByLabel('Asunto · inglés', { exact: true });
  const readBodyEs = host.getByLabel('Contenido · español', { exact: true });
  const readSubjectTextEs = await readSubjectEs.inputValue();
  const readBodyTextEs = await readBodyEs.inputValue();
  assert.equal(readSubjectTextEs, longSubjectEn);
  assert.equal(readBodyTextEs, longBodyEs);
  assert.ok(readSubjectTextEs.endsWith('END'));
  assert.ok(readBodyTextEs.endsWith('FIN'));
  assert.equal(await host.getByLabel('Asunto · español', { exact: true }).inputValue(), longSubjectEs);
  assert.equal(await host.getByLabel('Contenido · inglés', { exact: true }).inputValue(), longBodyEn);
  for (const field of [readSubjectEs, readBodyEs, host.getByLabel('Asunto · español', { exact: true }), host.getByLabel('Contenido · inglés', { exact: true })]) {
    assert.equal(await field.isDisabled(), false);
    assert.equal(await field.getAttribute('readonly'), '');
  }
  assert.equal(await page.evaluate(() => document.activeElement?.id === 'section-title'), true,
    'the keyboard-opened Workspace leaves focus on its section heading');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.staffWelcomeTemplateBack === ''), true);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.staffWelcomeTemplateReadonlySubject === ''), true,
    'Tab reaches the read-only English subject');
  await moveToTextareaEnd(page, readSubjectEs);
  const spanishSubjectPosition = await textareaPosition(readSubjectEs);
  assert.equal(spanishSubjectPosition.focused && spanishSubjectPosition.caretAtEnd && spanishSubjectPosition.readOnly && !spanishSubjectPosition.disabled, true);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.staffWelcomeBody === ''), true,
    'Tab reaches the read-only Spanish body');
  await moveToTextareaEnd(page, readBodyEs);
  const spanishBodyPosition = await textareaPosition(readBodyEs);
  assert.equal(spanishBodyPosition.focused && spanishBodyPosition.caretAtEnd && spanishBodyPosition.readOnly && !spanishBodyPosition.disabled && spanishBodyPosition.scrollTop > 0, true,
    'keyboard navigation reaches the end of a long body without disabling its text control');
  assert.equal(await host.locator('[data-staff-welcome-template-action="save"]').isDisabled(), true);
  assert.equal(events.filter(event => event.path === '/v1/agency/welcome-template' && event.method === 'GET').length, 1);
  const spanishLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  assert.deepEqual(spanishLayout, { viewport: 320, document: 320, body: 320 });
  await page.screenshot({ path: path.join(evidence, 'welcome-template-readonly-es-320.png') });
  const welcomeBack = page.locator('[data-staff-welcome-template-back]');
  await clickByKeyboard(welcomeBack);
  await page.locator('[data-staff-welcome-template-open]').waitFor();
  const welcomeReturnFocus = await page.evaluate(() => document.activeElement?.dataset?.staffWelcomeTemplateOpen === '');
  assert.equal(welcomeReturnFocus, true,
    'return from the dedicated reader restores focus to its launcher');

  const enContext = await page.context().browser().newContext({ ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 320, height: 900 } });
  t.after(() => enContext.close());
  await author.installBrowserSession(enContext);
  await enContext.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const enPage = await enContext.newPage();
  enPage.setDefaultTimeout(7500);
  enPage.on('pageerror', error => errors.push(error.message));
  await enPage.goto(origin);
  await enPage.locator('[data-staff-welcome-template-open]').waitFor();
  assert.equal(await enPage.getByRole('button', { name: 'Welcome template · ES/EN', exact: true }).count(), 1);
  await run.reserveReadWindow(5);
  const englishTemplateRead = waitPath(enPage, 'GET', '/v1/agency/welcome-template', 200);
  await clickByKeyboard(enPage.locator('[data-staff-welcome-template-open]'));
  const enHost = enPage.locator('[data-staff-welcome-template-host]');
  await enHost.locator('[data-staff-welcome-template]').waitFor();
  await englishTemplateRead;
  await enHost.locator('[data-staff-welcome-template-read-only]').waitFor();
  const readSubjectEn = enHost.getByLabel('Subject · English', { exact: true });
  const readBodyEn = enHost.getByLabel('Content · Spanish', { exact: true });
  await readSubjectEn.waitFor();
  assert.equal(await readSubjectEn.inputValue(), longSubjectEn);
  assert.equal(await readBodyEn.inputValue(), longBodyEs);
  assert.ok((await readSubjectEn.inputValue()).endsWith('END'));
  assert.ok((await readBodyEn.inputValue()).endsWith('FIN'));
  assert.equal(await enHost.getByLabel('Subject · Spanish', { exact: true }).inputValue(), longSubjectEs);
  assert.equal(await enHost.getByLabel('Content · English', { exact: true }).inputValue(), longBodyEn);
  for (const field of [readSubjectEn, readBodyEn, enHost.getByLabel('Subject · Spanish', { exact: true }), enHost.getByLabel('Content · English', { exact: true })]) {
    assert.equal(await field.isDisabled(), false);
    assert.equal(await field.getAttribute('readonly'), '');
  }
  assert.equal(await enPage.evaluate(() => document.activeElement?.id === 'section-title'), true);
  await enPage.keyboard.press('Tab');
  assert.equal(await enPage.evaluate(() => document.activeElement?.dataset?.staffWelcomeTemplateBack === ''), true);
  await enPage.keyboard.press('Tab');
  assert.equal(await enPage.evaluate(() => document.activeElement?.dataset?.staffWelcomeTemplateReadonlySubject === ''), true,
    'Tab reaches the English subject in the English interface');
  await moveToTextareaEnd(enPage, readSubjectEn);
  const englishSubjectPosition = await textareaPosition(readSubjectEn);
  assert.equal(englishSubjectPosition.focused && englishSubjectPosition.caretAtEnd && englishSubjectPosition.readOnly && !englishSubjectPosition.disabled, true);
  await enPage.keyboard.press('Tab');
  assert.equal(await enPage.evaluate(() => document.activeElement?.dataset?.staffWelcomeBody === ''), true);
  await moveToTextareaEnd(enPage, readBodyEn);
  const englishBodyPosition = await textareaPosition(readBodyEn);
  assert.equal(englishBodyPosition.focused && englishBodyPosition.caretAtEnd && englishBodyPosition.readOnly && !englishBodyPosition.disabled && englishBodyPosition.scrollTop > 0, true);
  assert.equal(await enHost.locator('[data-staff-welcome-template-action="save"]').isDisabled(), true);
  const englishLayout = await enPage.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  assert.deepEqual(englishLayout, { viewport: 320, document: 320, body: 320 });
  await enPage.screenshot({ path: path.join(evidence, 'welcome-template-readonly-en-320.png') });
  await enContext.close();

  const adminContext = await page.context().browser().newContext({ ignoreHTTPSErrors: true, locale: 'es-ES', viewport: { width: 320, height: 900 } });
  t.after(() => adminContext.close());
  await reviewer.installBrowserSession(adminContext);
  await adminContext.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const adminPage = await adminContext.newPage();
  adminPage.setDefaultTimeout(7500);
  adminPage.on('pageerror', error => errors.push(error.message));
  await adminPage.goto(origin);
  const brandLauncher = adminPage.locator('[data-staff-agency-branding-open]');
  const accessLauncher = adminPage.locator('[data-staff-access-policies-open]');
  await brandLauncher.waitFor();
  await accessLauncher.waitFor();
  const brandMenuLabel = await brandLauncher.innerText();
  const accessScopeMenuLabel = await accessLauncher.innerText();
  assert.equal(brandMenuLabel, 'Logo y marca del Portal');
  assert.equal(accessScopeMenuLabel, 'Alcance y visibilidad');
  await run.reserveReadWindow(5);
  await clickByKeyboard(brandLauncher);
  await adminPage.locator('[data-staff-agency-branding-host] [data-staff-agency-branding-panel]').waitFor();
  await clickByKeyboard(adminPage.locator('[data-staff-agency-branding-back]'));
  await brandLauncher.waitFor();
  const brandReturnFocus = await adminPage.evaluate(() => document.activeElement?.dataset?.staffAgencyBrandingOpen === '');
  assert.equal(brandReturnFocus, true);
  await run.reserveReadWindow(5);
  await clickByKeyboard(accessLauncher);
  await adminPage.locator('[data-staff-access-policies-host] [data-access-policy-state="ready"]').waitFor();
  await clickByKeyboard(adminPage.locator('[data-staff-access-policies-back]'));
  await accessLauncher.waitFor();
  const accessReturnFocus = await adminPage.evaluate(() => document.activeElement?.dataset?.staffAccessPoliciesOpen === '');
  assert.equal(accessReturnFocus, true);
  await adminContext.close();

  await setCapabilities('adjuster', caps.writer);
  const writer = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, principalId: author.principalId, role: 'adjuster' });
  t.after(() => writer.close());
  assert.equal(writer.principalId, author.principalId);
  assert.equal(writer.membershipId, author.membershipId, 'the read-to-write transition keeps the same active membership');
  await author.revoke();
  await writer.installBrowserSession(page.context());
  await reserveReadWindow(5);
  await page.reload();
  await page.locator('[data-staff-welcome-template-open]').waitFor();
  const writerTemplateRead = waitPath(page, 'GET', '/v1/agency/welcome-template', 200);
  await clickByKeyboard(page.locator('[data-staff-welcome-template-open]'));
  await page.locator('[data-staff-welcome-template-host] [data-staff-welcome-template]').waitFor();
  await writerTemplateRead;
  await page.waitForFunction(() => {
    const body = document.querySelector('[data-staff-welcome-body]');
    const loading = [...document.querySelectorAll('[role="status"]')].some(node => node.textContent?.includes('Cargando plantilla guardada'));
    return Boolean(body && !body.disabled && !loading);
  });
  const subject = page.locator('[data-staff-welcome-subject]');
  const body = page.locator('[data-staff-welcome-body]');
  const subjectEs = page.locator('[data-staff-welcome-subject-es]');
  const bodyEs = page.locator('[data-staff-welcome-body-es]');
  for (const field of [subject, body, subjectEs, bodyEs]) assert.equal(await field.isDisabled(), false);

  const firstTemplate = {
    subject: 'Welcome {{claim_number}} · {{agency_name}}',
    body: 'Hello {{policyholder_name}}. Claim {{claim_number}} belongs to {{agency_name}}. Review updates: /#portal',
    subjectEs: 'Bienvenida {{claim_number}} · {{agency_name}}',
    bodyEs: 'Hola {{policyholder_name}}. Claim {{claim_number}} corresponde a {{agency_name}}. Revisa novedades: /#portal',
  };
  await subject.fill(firstTemplate.subject);
  await body.fill(firstTemplate.body);
  await subjectEs.fill(firstTemplate.subjectEs);
  await bodyEs.fill(firstTemplate.bodyEs);
  const lostAcknowledgement = loseWriteAcknowledgement('/v1/agency/welcome-template', 'PATCH');
  const firstPatchRequestPromise = waitRequest(page, 'PATCH', '/v1/agency/welcome-template');
  const lostResponsePromise = waitPath(page, 'PATCH', '/v1/agency/welcome-template', 502);
  await clickByKeyboard(page.locator('[data-staff-welcome-template-save]'));
  const firstPatchRequest = await firstPatchRequestPromise;
  const lostResponse = await lostResponsePromise;
  const committedDespiteLostAck = await lostAcknowledgement;
  assert.equal(lostResponse.status(), 502);
  assert.equal(committedDespiteLostAck.statusCode, 200);
  assert.equal(firstPatchRequest.headers()['if-match'], '"' + templateBefore + '"');
  const firstKey = firstPatchRequest.headers()['idempotency-key'];
  const firstBody = firstPatchRequest.postDataJSON();
  assert.match(firstKey, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(firstBody, firstTemplate);
  await page.locator('[data-staff-welcome-template-retry-notice]').waitFor();
  assert.equal(await body.isDisabled(), true, 'ambiguous save locks the local template until its exact retry resolves');

  const retryRequestPromise = waitRequest(page, 'PATCH', '/v1/agency/welcome-template');
  const retryResponsePromise = waitPath(page, 'PATCH', '/v1/agency/welcome-template', 200);
  await clickByKeyboard(page.locator('[data-staff-welcome-template-save]'));
  const retryRequest = await retryRequestPromise;
  await retryResponsePromise;
  assert.deepEqual(retryRequest.postDataJSON(), firstBody);
  assert.equal(retryRequest.headers()['if-match'], firstPatchRequest.headers()['if-match']);
  assert.equal(retryRequest.headers()['idempotency-key'], firstKey);
  const firstSaved = (await admin.query(
    'SELECT subject,body,subject_es AS "subjectEs",body_es AS "bodyEs",version FROM agency_portal_welcome_templates WHERE agency_id=$1',
    [ids.agency],
  )).rows[0];
  assert.deepEqual({ subject: firstSaved.subject, body: firstSaved.body, subjectEs: firstSaved.subjectEs, bodyEs: firstSaved.bodyEs, version: firstSaved.version }, { ...firstTemplate, version: templateBefore + 1 });
  assert.equal((await admin.query('SELECT count(*)::integer AS n FROM agency_portal_welcome_template_history WHERE agency_id=$1', [ids.agency])).rows[0].n, historyBefore + 1);

  // A concurrent update moves the current version; Staff must show it and ask for another explicit save.
  const competingTemplate = {
    subject: 'Concurrent {{claim_number}}',
    body: 'Concurrent body {{policyholder_name}} {{agency_name}} /#portal',
    subjectEs: 'Concurrent ES {{claim_number}}',
    bodyEs: 'Concurrent body ES {{policyholder_name}} {{agency_name}} /#portal',
  };
  const competingUpdate = await reviewer.request('/v1/agency/welcome-template', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'if-match': '"' + (templateBefore + 1) + '"', 'idempotency-key': randomUUID() },
    body: JSON.stringify(competingTemplate),
  });
  assert.equal(competingUpdate.status, 200, await competingUpdate.text());
  const localTemplate = {
    subject: 'Reviewed locally {{claim_number}} · {{agency_name}}',
    body: 'Local English {{policyholder_name}} {{claim_number}} {{agency_name}} · /#portal',
    subjectEs: 'Revisada localmente {{claim_number}} · {{agency_name}}',
    bodyEs: 'Español local {{policyholder_name}} {{claim_number}} {{agency_name}} · /#portal',
  };
  await subject.fill(localTemplate.subject);
  await body.fill(localTemplate.body);
  await subjectEs.fill(localTemplate.subjectEs);
  await bodyEs.fill(localTemplate.bodyEs);
  const stalePatchRequestPromise = waitRequest(page, 'PATCH', '/v1/agency/welcome-template');
  const stalePatchResponsePromise = waitPath(page, 'PATCH', '/v1/agency/welcome-template', 412);
  await clickByKeyboard(page.locator('[data-staff-welcome-template-save]'));
  const stalePatchRequest = await stalePatchRequestPromise;
  await stalePatchResponsePromise;
  await page.getByText('Se conservan tus cambios locales.', { exact: false }).waitFor();
  assert.equal(stalePatchRequest.headers()['if-match'], '"' + (templateBefore + 1) + '"');
  assert.equal(await page.locator('[data-staff-welcome-template-version]').innerText(), ' · ' + (templateBefore + 2));
  assert.equal(await subject.inputValue(), localTemplate.subject);
  assert.equal(await body.inputValue(), localTemplate.body);
  assert.equal(await page.locator('[data-staff-welcome-template-save]').isDisabled(), false);
  assert.match(await page.locator('[data-staff-welcome-template-save]').innerText(), /Guardar mis cambios sobre la versión leída/);

  const reviewedPatchRequestPromise = waitRequest(page, 'PATCH', '/v1/agency/welcome-template');
  const reviewedPatchResponsePromise = waitPath(page, 'PATCH', '/v1/agency/welcome-template', 200);
  await clickByKeyboard(page.locator('[data-staff-welcome-template-save]'));
  const reviewedPatchRequest = await reviewedPatchRequestPromise;
  await reviewedPatchResponsePromise;
  assert.equal(reviewedPatchRequest.headers()['if-match'], '"' + (templateBefore + 2) + '"');
  assert.notEqual(reviewedPatchRequest.headers()['idempotency-key'], stalePatchRequest.headers()['idempotency-key']);
  const savedTemplate = (await admin.query(
    'SELECT subject,body,subject_es AS "subjectEs",body_es AS "bodyEs",version FROM agency_portal_welcome_templates WHERE agency_id=$1',
    [ids.agency],
  )).rows[0];
  assert.deepEqual({ subject: savedTemplate.subject, body: savedTemplate.body, subjectEs: savedTemplate.subjectEs, bodyEs: savedTemplate.bodyEs, version: savedTemplate.version }, { ...localTemplate, version: templateBefore + 3 });
  assert.equal(Number((await admin.query(
    "SELECT count(*)::integer AS n FROM audit_events WHERE agency_id=$1 AND event_type='agency.welcome_template.updated'", [ids.agency],
  )).rows[0].n), templateAuditBefore + 3, 'the lost-ack replay adds no second template history or audit effect');
  assert.equal((await admin.query('SELECT count(*)::integer AS n FROM agency_portal_welcome_template_history WHERE agency_id=$1', [ids.agency])).rows[0].n, historyBefore + 3);

  const newClaim = await createClaim(writer, '2026-10-19');
  const newDraftRows = await draftRows(newClaim.id);
  assert.equal(newDraftRows.length, 1, 'the current template creates exactly one Welcome draft for the new Claim');
  const [newDraft] = newDraftRows;
  assert.equal(newDraft.status, 'draft');
  assert.equal(newDraft.version, 1);
  const claimReference = 'OCS-' + newClaim.id.replaceAll('-', '').slice(0, 8).toUpperCase();
  const agencyName = (await admin.query('SELECT display_name FROM agencies WHERE id=$1', [ids.agency])).rows[0].display_name;
  const holderName = (await admin.query('SELECT display_name FROM policyholders WHERE agency_id=$1 AND id=$2', [ids.agency, ids.holder])).rows[0].display_name;
  const values = { agency_name: agencyName, claim_number: claimReference, policyholder_name: holderName };
  assert.equal(newDraft.preview.subject, render(localTemplate.subject, values));
  assert.equal(newDraft.preview.content, render(localTemplate.body, values));
  assert.equal(newDraft.preview.subjectEs, render(localTemplate.subjectEs, values));
  assert.equal(newDraft.preview.contentEs, render(localTemplate.bodyEs, values));
  assert.equal(newDraft.preview.ctaLabel, 'VER CLAIMS');
  assert.equal(newDraft.preview.ctaPath, '/#portal');
  assert.equal(newDraft.preview.details, `Welcome draft created with agency template v${savedTemplate.version}. Client Portal access is local/demo. No email was sent.`);
  assert.equal(newDraft.createdBy, writer.principalId);
  assert.deepEqual(await draftRows(priorClaim.id), [priorDraftSnapshot], 'saving a new template and creating another Claim do not alter the older draft');

  const submit = await writer.request('/v1/approvals/' + newDraft.id + '/submit', {
    method: 'POST',
    headers: { 'if-match': '"1"', 'idempotency-key': randomUUID() },
  });
  const submitted = await submit.json();
  assert.equal(submit.status, 200, JSON.stringify(submitted));
  assert.equal(submitted.status, 'pending');
  const approved = await reviewer.request('/v1/approvals/' + newDraft.id + '/decision', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'if-match': '"2"', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ decision: 'approve', decisionNote: '' }),
  });
  const approval = await approved.json();
  assert.equal(approved.status, 200, JSON.stringify(approval));
  assert.equal(approval.status, 'approved');

  const unrelatedHolder = randomUUID();
  await admin.query(
    "INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic unrelated Welcome viewer','active')",
    [unrelatedHolder, ids.agency, ids.client],
  );
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)', [ids.agency, fixture.unlinkedClaimId, unrelatedHolder]);
  const linkedPortal = await portalSessionForHolder({ admin, agencyId: ids.agency, holderId: ids.holder, app: fixture.app, origin });
  const unrelatedPortal = await portalSessionForHolder({ admin, agencyId: ids.agency, holderId: unrelatedHolder, app: fixture.app, origin });
  const englishWelcome = await linkedPortal.read('/v1/portal/claims/' + newClaim.id + '/welcome?language=en');
  const spanishWelcome = await linkedPortal.read('/v1/portal/claims/' + newClaim.id + '/welcome?language=es');
  assert.equal(englishWelcome.statusCode, 200);
  assert.equal(spanishWelcome.statusCode, 200);
  const en = englishWelcome.json().welcome;
  const es = spanishWelcome.json().welcome;
  assert.equal(en.subject, render(localTemplate.subject, values));
  assert.equal(en.content, render(localTemplate.body, values));
  assert.equal(en.language, 'en');
  assert.equal(en.languageFallback, false);
  assert.equal(es.subject, render(localTemplate.subjectEs, values));
  assert.equal(es.content, render(localTemplate.bodyEs, values));
  assert.equal(es.language, 'es');
  assert.equal(es.languageFallback, false);
  for (const welcome of [en, es]) {
    assert.equal(welcome.ctaLabel, 'VER CLAIMS');
    assert.equal(welcome.ctaPath, '/#portal');
    assert.equal(welcome.deliveryState, 'available_in_portal');
    assert.equal(welcome.externalServices, false);
    assert.equal(Object.hasOwn(welcome, 'recipientEmail'), false);
    assert.equal(Object.hasOwn(welcome, 'details'), false);
  }
  assert.equal((await unrelatedPortal.read('/v1/portal/claims/' + newClaim.id + '/welcome?language=es')).statusCode, 404);
  // Revoke only approvals.write from this same live session/membership and require a fresh read to disable writes.
  const writerMembership = writer.membershipId;
  const patchesBeforePermissionRead = events.filter(event => event.path === '/v1/agency/welcome-template' && event.method === 'PATCH').length;
  await setCapabilities('adjuster', caps.writer.filter(value => value !== 'approvals.write'));
  await reserveReadWindow(5);
  const readOnlyRefresh = waitPath(page, 'GET', '/v1/agency/welcome-template', 200);
  await clickByKeyboard(page.locator('[data-staff-welcome-template-refresh]'));
  await readOnlyRefresh;
  await page.locator('[data-staff-welcome-template-read-only]').waitFor();
  await page.waitForFunction(() => {
    const input = document.querySelector('[data-staff-welcome-body]');
    const save = document.querySelector('[data-staff-welcome-template-save]');
    const loading = [...document.querySelectorAll('[role="status"]')].some(node => node.textContent?.includes('Cargando plantilla guardada'));
    return Boolean(input?.readOnly && !input.disabled && save?.disabled && !loading);
  });
  assert.equal(writer.membershipId, writerMembership, 'permission changed without replacing this membership');
  assert.equal(await body.inputValue(), localTemplate.body, 'saved text remains readable after losing writer permission');
  assert.equal(events.filter(event => event.path === '/v1/agency/welcome-template' && event.method === 'PATCH').length, patchesBeforePermissionRead, 'the disabled editor sends no additional write');
  assert.equal(Number((await admin.query('SELECT count(*)::integer AS n FROM portal_delivery_outbox WHERE agency_id=$1', [ids.agency])).rows[0].n), deliveriesBefore);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const templatePatches = events.filter(event => event.path === '/v1/agency/welcome-template' && event.method === 'PATCH');
  assert.equal(templatePatches.length, 4, 'the lost-ack attempt and exact replay precede the 412 and reviewed save');
  assert.equal(new Set(templatePatches.map(event => event.keyHash)).size, 3, 'exact retry reuses its idempotency key; the reviewed attempt creates one new intent');
  assert.equal(templatePatches[0].keyHash, templatePatches[1].keyHash);
  assert.notEqual(templatePatches[2].keyHash, templatePatches[3].keyHash);
  assert.equal(events.filter(event => event.path === '/v1/agency/welcome-template' && event.lostAcknowledgement).length, 1);
  assert.ok(events.filter(event => event.path === '/v1/agency/welcome-template').every(event => event.membership === writer.membershipId));
  assert.ok(templateBindings.length >= 7);
  assert.ok(templateBindings.every(binding => binding.agencyId === ids.agency && binding.membershipId === writer.membershipId), 'template GET/PATCH requests bind the selected agency and membership');

  await writeFile(path.join(evidence, 'welcome-template-config-verified.json'), JSON.stringify({
    authorId: writer.principalId,
    reviewerId: reviewer.principalId,
    membershipId: writer.membershipId,
    readOnlyWithClaimsRead: true,
    permissionSessionTransition: { samePrincipal: author.principalId === writer.principalId, sameMembership: author.membershipId === writer.membershipId, readerCapabilities: caps.reader, writerCapabilities: caps.writer },
    bilingualEditorLocaleChecks: {
      es: true,
      en: true,
      viewportWidth: 320,
      layout: { es: spanishLayout, en: englishLayout },
      pendingReadState,
      readOnlyTextNavigation: {
        es: { subject: spanishSubjectPosition, body: spanishBodyPosition, visibleEndMarkers: ['END', 'FIN'] },
        en: { subject: englishSubjectPosition, body: englishBodyPosition, visibleEndMarkers: ['END', 'FIN'] },
      },
      readOnlySaveDisabled: true,
      welcomeReturnFocus,
    },
    menuNavigation: {
      brandLabel: brandMenuLabel,
      accessScopeLabel: accessScopeMenuLabel,
      brandReturnFocus,
      accessReturnFocus,
    },
    sameMembershipPermissionRevocation: { changedOnly: 'approvals.write', saveDisabledAfterFreshRead: true, templateStillReadable: true },
    lostAcknowledgement: {
      upstreamStatus: committedDespiteLostAck.statusCode,
      browserStatus: lostResponse.status(),
      sameIdempotencyKey: retryRequest.headers()['idempotency-key'] === firstKey,
      sameIfMatch: retryRequest.headers()['if-match'] === firstPatchRequest.headers()['if-match'],
      sameBody: JSON.stringify(retryRequest.postDataJSON()) === JSON.stringify(firstBody),
      historyRowsAfterReplay: historyBefore + 1,
    },
    staleVersion: { status: 412, currentVersionPresented: templateBefore + 2, explicitReReviewSave: savedTemplate.version === templateBefore + 3 },
    priorClaimId: priorClaim.id,
    priorDraftVersion: priorDraftSnapshot.preview.details,
    newClaimId: newClaim.id,
    newClaimReference: claimReference,
    templateVersion: savedTemplate.version,
    newDraftCount: newDraftRows.length,
    provenance: newDraft.preview.details,
    approval: { status: 'approved', independentReviewer: reviewer.principalId !== author.principalId },
    portalProjection: { english: true, spanish: true, internalCta: '/#portal', unrelatedHolderStatus: 404 },
    requestBindings: { count: templateBindings.length, agencyIds: [...new Set(templateBindings.map(binding => binding.agencyId))], membershipIds: [...new Set(templateBindings.map(binding => binding.membershipId))], methods: templateBindings.reduce((counts, binding) => ({ ...counts, [binding.method]: (counts[binding.method] ?? 0) + 1 }), {}) },
    deliveryOutboxDelta: 0,
    pageErrors: errors,
    externalRequests: external,
  }, null, 2));
});
