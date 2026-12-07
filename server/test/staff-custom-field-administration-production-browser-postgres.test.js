import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { admin } from './staff-shared-view-api-fixture.js';
import { portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { createStaffBrowserFixture } from './staff-dedicated-browser-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const customFieldRoute = '/v1/agency/custom-fields';
const backfillIntentRoute = '/v1/agency/custom-field-backfill-write-intent';
const portfolioRoute = '/v1/claims';
const exactButton = (page, name) => page.getByRole('button', { name, exact: true });
const pressEnter = async locator => { await locator.focus(); await locator.press('Enter'); };
const routeResponse = (page, pathname, method) => page.waitForResponse(response =>
  response.request().method() === method && new URL(response.url()).pathname === pathname);
const customFieldColumnSelector = key => `[data-personal-view-focus="column-custom:${key}"]`;
const viewSelector = key => `[data-personal-view-focus="${key}"]`;
const layout = page => page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));

async function waitForAdmin(page) {
  await page.locator('[data-staff-custom-fields-admin-open]').waitFor();
  await pressEnter(page.locator('[data-staff-custom-fields-admin-open]'));
  await page.locator('.staff-custom-field-admin').waitFor();
  await page.locator('[data-staff-custom-fields-admin-back]').waitFor();
  await page.locator('.staff-custom-field-admin [data-staff-custom-field-form], .staff-custom-field-admin .staff-custom-field-empty, .staff-custom-field-admin .staff-custom-field-item').first().waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'section-title');
}

async function waitForBackfills(page) {
  await exactButton(page, (await page.locator('html').getAttribute('lang')) === 'en' ? 'Complete existing records' : 'Completar registros existentes').click();
  await page.locator('.staff-backfill-admin').waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-backfill-focus="refresh"]');
    return Boolean(button && !button.disabled);
  });
}

async function openPortfolio(page) {
  await pressEnter(page.locator('[data-staff-portfolio-open]'));
  await page.locator('[data-staff-portfolio-personal-views]').waitFor();
  await page.locator(viewSelector('refresh')).waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-personal-view-focus="refresh"]');
    return Boolean(button && !button.disabled);
  });
}

async function showCustomColumn(page, key, label) {
  const choice = page.locator(customFieldColumnSelector(key));
  await choice.waitFor();
  await choice.check();
  const response = page.waitForResponse(candidate => {
    if (candidate.request().method() !== 'GET') return false;
    const url = new URL(candidate.url());
    return url.pathname === portfolioRoute && url.searchParams.get('customFields')?.split(',').includes(key);
  });
  await page.locator(viewSelector('showColumns')).click();
  const payload = await (await response).json();
  assert.equal(payload.customFieldColumns.some(field => field.fieldKey === key && field.label === label), true);
  await page.getByRole('columnheader', { name: label, exact: true }).waitFor();
  return payload;
}

async function assertNoOverflow(page, stage) {
  const measured = await layout(page);
  assert.equal(measured.viewport, 320, `${stage} stays at the requested mobile viewport`);
  assert.equal(measured.document, 320, `${stage} does not create horizontal page overflow`);
  return measured;
}

async function assertPortfolioMobile(page, stage) {
  const measured = await page.evaluate(() => {
    const region = document.querySelector('.ocs-staff-portfolio-results .ocs-staff-portfolio-scroll');
    const table = region?.querySelector('.ocs-staff-portfolio-table');
    const references = [...(region?.querySelectorAll('button[aria-describedby]') ?? [])].map(button => {
      const id = button.getAttribute('aria-describedby');
      const reference = id && document.getElementById(id);
      return Boolean(reference?.classList.contains('ocs-staff-portfolio-reference'));
    });
    return {
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      regionClient: region?.clientWidth ?? 0,
      regionScroll: region?.scrollWidth ?? 0,
      tableScroll: table?.scrollWidth ?? 0,
      accessibleReferences: references.length > 0 && references.every(Boolean),
    };
  });
  assert.equal(measured.viewport, 320, `${stage} uses the requested mobile viewport`);
  assert.equal(measured.document, 320, `${stage} does not create horizontal page overflow: ${JSON.stringify(measured)}`);
  assert.ok(measured.regionClient > 0 && measured.regionClient <= 320, `${stage} constrains the scroll region to the viewport`);
  assert.ok(measured.tableScroll > measured.regionClient && measured.regionScroll >= measured.tableScroll, `${stage} keeps the wide table inside its horizontal scroll region`);
  assert.equal(measured.accessibleReferences, true, `${stage} keeps row descriptions attached to their open buttons`);
  return { stage, ...measured };
}

async function staffJson(actor, method, pathname, { payload, version } = {}) {
  const key = randomUUID();
  const headers = { 'idempotency-key': key };
  if (version !== undefined) headers['if-match'] = `"${version}"`;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const response = await actor.request(pathname, {
    method,
    headers,
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.json(), key };
}

async function clientBackfillConflictScenario({ author, reviewer }) {
  const agencyId = ids.agency;
  const fieldKey = 't8_client_backfill_' + randomUUID().replaceAll('-', '').slice(0, 16);
  const fieldLabel = 'Campo sintético de cliente para conflicto atómico';
  const fieldResponse = await staffJson(author, 'POST', customFieldRoute, {
    payload: { entityType: 'client', fieldKey, label: fieldLabel, fieldType: 'text', required: false, classification: 'internal', readRoles: ['adjuster'], writeRoles: [] },
  });
  assert.equal(fieldResponse.status, 201, JSON.stringify(fieldResponse.body));
  const field = fieldResponse.body;

  const createClient = async name => {
    const created = await staffJson(author, 'POST', '/v1/clients', { payload: { displayName: name } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body;
  };
  const clientA = await createClient('T8 Synthetic backfill target A');
  const clientB = await createClient('T8 Synthetic backfill target B');
  const untouched = await createClient('T8 Synthetic backfill untouched record');
  const targetIds = [clientA.id, clientB.id];
  const expectedValues = new Map([[clientA.id, 'T8 synthetic backfill value A'], [clientB.id, 'T8 synthetic backfill value B']]);
  const backfillPath = `${customFieldRoute}/${field.id}/backfills`;
  const proposalResponse = await staffJson(author, 'POST', backfillPath, {
    payload: { fieldVersion: field.version, items: targetIds.map(recordId => ({ recordId, value: expectedValues.get(recordId) })) },
  });
  assert.equal(proposalResponse.status, 201, JSON.stringify(proposalResponse.body));
  const staleProposal = proposalResponse.body;
  const submitted = await staffJson(author, 'POST', `/v1/agency/custom-field-backfills/${staleProposal.id}/submit`, { version: staleProposal.version });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.deepEqual({ status: submitted.body.status, version: submitted.body.version }, { status: 'pending', version: 2 });

  const rename = await staffJson(author, 'PATCH', `/v1/clients/${clientB.id}`, { version: clientB.version, payload: { displayName: 'T8 Synthetic target B renamed before review' } });
  assert.equal(rename.status, 200, JSON.stringify(rename.body));
  assert.equal(rename.body.version, clientB.version + 1);
  const captureClients = async () => (await admin.query(`SELECT id,display_name AS "displayName",version,custom_values AS "customValues"
    FROM clients WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id`, [agencyId, [...targetIds, untouched.id]])).rows;
  const targetsBeforeConflict = await captureClients();
  assert.equal(targetsBeforeConflict.find(row => row.id === clientB.id).displayName, 'T8 Synthetic target B renamed before review');
  const captureProposal = async proposalId => (await admin.query(`SELECT status,version,field_version AS "fieldVersion",items,item_count AS "itemCount"
    FROM custom_field_backfills WHERE agency_id=$1 AND id=$2`, [agencyId, proposalId])).rows[0];
  const pendingBeforeConflict = await captureProposal(staleProposal.id);
  assert.deepEqual({ status: pendingBeforeConflict.status, version: pendingBeforeConflict.version, fieldVersion: pendingBeforeConflict.fieldVersion, itemCount: pendingBeforeConflict.itemCount },
    { status: 'pending', version: 2, fieldVersion: field.version, itemCount: 2 });

  const traceName = 't8_cf_update_trace_' + randomUUID().replaceAll('-', '');
  const traceSequence = traceName;
  const traceFunction = `${traceName}_fn`;
  const traceTrigger = `${traceName}_trg`;
  await admin.query(`CREATE SEQUENCE public.${traceSequence} START WITH 1 INCREMENT BY 1 CACHE 1`);
  await admin.query(`CREATE FUNCTION public.${traceFunction}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $trace$
    BEGIN
      IF NEW.id='${clientA.id}'::uuid THEN PERFORM nextval('public.${traceSequence}'); END IF;
      RETURN NEW;
    END
    $trace$`);
  await admin.query(`CREATE TRIGGER ${traceTrigger} BEFORE UPDATE ON clients FOR EACH ROW EXECUTE FUNCTION public.${traceFunction}()`);
  let conflict;
  let updateTrace;
  try {
    conflict = await staffJson(reviewer, 'POST', `/v1/agency/custom-field-backfills/${staleProposal.id}/decision`, { version: 2, payload: { decision: 'approve' } });
    assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
    updateTrace = (await admin.query(`SELECT last_value AS "lastValue",is_called AS "isCalled" FROM public.${traceSequence}`)).rows[0];
    assert.deepEqual(updateTrace, { lastValue: '1', isCalled: true }, 'the sequence trigger records UPDATE of A even though the transaction rolls back');
  } finally {
    await admin.query(`DROP TRIGGER IF EXISTS ${traceTrigger} ON clients`);
    await admin.query(`DROP FUNCTION IF EXISTS public.${traceFunction}()`);
    await admin.query(`DROP SEQUENCE IF EXISTS public.${traceSequence}`);
  }

  const targetsAfterConflict = await captureClients();
  assert.deepEqual(targetsAfterConflict, targetsBeforeConflict, 'A update and all field writes roll back after B fails its expected-version check');
  const pendingAfterConflict = await captureProposal(staleProposal.id);
  assert.deepEqual(pendingAfterConflict, pendingBeforeConflict, 'the submitted batch and staged values remain intact at pending v2');
  const applicationAudit = async proposalId => (await admin.query(`SELECT event_type,object_id,actor_id,changes FROM audit_events WHERE agency_id=$1 AND (
      (event_type='agency.custom_field.backfill.applied' AND object_id=$2)
      OR (event_type='client.custom_fields.backfilled' AND object_id=ANY($3::uuid[]))
    ) ORDER BY event_type,object_id`, [agencyId, proposalId, targetIds])).rows;
  assert.deepEqual(await applicationAudit(staleProposal.id), [], 'the failed approval writes no batch or row application audit');

  const cancelled = await staffJson(author, 'POST', `/v1/agency/custom-field-backfills/${staleProposal.id}/cancel`, { version: 2 });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.deepEqual({ status: cancelled.body.status, version: cancelled.body.version, items: cancelled.body.items }, { status: 'cancelled', version: 3, items: [] });
  const currentVersions = targetsAfterConflict.map(row => ({ id: row.id, version: row.version }));
  const freshProposalResponse = await staffJson(author, 'POST', backfillPath, {
    payload: { fieldVersion: field.version, items: targetIds.map(recordId => ({ recordId, value: expectedValues.get(recordId) })) },
  });
  assert.equal(freshProposalResponse.status, 201, JSON.stringify(freshProposalResponse.body));
  const freshProposal = freshProposalResponse.body;
  const freshPending = await staffJson(author, 'POST', `/v1/agency/custom-field-backfills/${freshProposal.id}/submit`, { version: freshProposal.version });
  assert.equal(freshPending.status, 200, JSON.stringify(freshPending.body));
  const approved = await staffJson(reviewer, 'POST', `/v1/agency/custom-field-backfills/${freshProposal.id}/decision`, { version: freshPending.body.version, payload: { decision: 'approve' } });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.deepEqual({ status: approved.body.status, version: approved.body.version, items: approved.body.items }, { status: 'applied', version: 3, items: [] });

  const targetsAfterApply = await captureClients();
  for (const target of [clientA, clientB]) {
    const before = targetsBeforeConflict.find(row => row.id === target.id);
    const after = targetsAfterApply.find(row => row.id === target.id);
    assert.equal(after.version, before.version + 1, `client ${target.id} gets exactly one version increment`);
    assert.equal(after.customValues[fieldKey], expectedValues.get(target.id));
  }
  const untouchedBefore = targetsBeforeConflict.find(row => row.id === untouched.id);
  const untouchedAfter = targetsAfterApply.find(row => row.id === untouched.id);
  assert.deepEqual(untouchedAfter, untouchedBefore, 'the non-target Client stays unchanged');
  assert.equal(Object.hasOwn(untouchedAfter.customValues ?? {}, fieldKey), false);
  const terminalProposal = await captureProposal(freshProposal.id);
  assert.deepEqual({ status: terminalProposal.status, version: terminalProposal.version, fieldVersion: terminalProposal.fieldVersion, itemCount: terminalProposal.itemCount, items: terminalProposal.items },
    { status: 'applied', version: 3, fieldVersion: field.version, itemCount: 2, items: [] });
  const appliedAudit = await applicationAudit(freshProposal.id);
  assert.equal(appliedAudit.filter(row => row.event_type === 'agency.custom_field.backfill.applied').length, 1);
  assert.equal(appliedAudit.filter(row => row.event_type === 'client.custom_fields.backfilled').length, 2);
  assert.deepEqual(new Set(appliedAudit.map(row => row.actor_id)), new Set([reviewer.principalId]));
  assert.deepEqual(new Set(appliedAudit.filter(row => row.event_type === 'client.custom_fields.backfilled').map(row => row.object_id)), new Set(targetIds));

  const facts = {
    actualHttpPostgres: true, productionEvidence: false, agencyId, fieldId: field.id, fieldKey,
    authorMembershipId: author.membershipId, reviewerMembershipId: reviewer.membershipId, distinctReviewer: author.principalId !== reviewer.principalId,
    targets: [clientA.id, clientB.id], untouchedClient: untouched.id, changedClient: clientB.id,
    staleProposal: { id: staleProposal.id, status: pendingBeforeConflict.status, version: pendingBeforeConflict.version, stagedItems: pendingBeforeConflict.items },
    conflict: { status: conflict.status, targetBVersionBefore: clientB.version, targetBVersionAfterRename: rename.body.version,
      trace: { kind: 'PostgreSQL non-transactional sequence from a BEFORE UPDATE trigger on A', ...updateTrace },
      targetsAndStagedBatchUnchanged: true, applicationAuditCount: 0 },
    cancelledProposal: { id: cancelled.body.id, status: cancelled.body.status, version: cancelled.body.version, stagedItems: cancelled.body.items.length },
    freshProposal: { id: freshProposal.id, status: terminalProposal.status, version: terminalProposal.version,
      approvedBy: reviewer.principalId, perTargetVersionDelta: Object.fromEntries(currentVersions.map(row => [row.id, targetsAfterApply.find(target => target.id === row.id).version - row.version])),
      batchAudits: appliedAudit.filter(row => row.event_type === 'agency.custom_field.backfill.applied').length,
      rowAudits: appliedAudit.filter(row => row.event_type === 'client.custom_fields.backfilled').map(row => row.object_id).sort(), stagedItemsAfterApply: terminalProposal.items.length },
    untouchedClientUnchanged: true,
  };
  await writeFile(path.join(evidence, 'client-backfill-conflict-rollback.json'), JSON.stringify(facts, null, 2), { mode: 0o600 });
  return facts;
}

test('Dedicated Staff field administration mounts by Admin authority, recovers a lost backfill acknowledgement, and projects reviewed values by role in the portfolio', { timeout: 240000 }, async t => {
  assert.ok(process.env.OCS_API_TEST_TEMPLATE_DATABASE_NAME);
  const run = await createStaffBrowserFixture(t, evidence, { locale: 'es-ES' });
  const { page, session, origin, fixture, events, errors, external, bundle, hashes, reserveReadWindow, loseWriteAcknowledgement } = run;
  const portfolioLayouts = [];
  const moduleRequests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname.endsWith('.js')) moduleRequests.push(url.pathname);
  });
  const upstream = 'http://127.0.0.1:' + fixture.app.server.address().port;
  const author = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, role: 'agency_admin' });
  const reviewerId = randomUUID(), reviewerMembershipId = randomUUID();
  await admin.query('INSERT INTO auth_principals(id) VALUES($1)', [reviewerId]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status) VALUES($1,$2,$3,'agency_admin','active')", [reviewerMembershipId, ids.agency, reviewerId]);
  const reviewer = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, principalId: reviewerId, role: 'agency_admin' });
  const reviewerContext = await page.context().browser().newContext({ ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 320, height: 900 } });
  const reviewerPage = await reviewerContext.newPage();
  reviewerPage.setDefaultTimeout(7500);
  reviewerPage.on('pageerror', error => errors.push(error.message));
  reviewerPage.on('dialog', dialog => dialog.accept());
  await reviewerContext.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  await reviewer.installBrowserSession(reviewerContext);
  t.after(async () => { await reviewerContext.close(); await author.close(); await reviewer.close(); });
  const clientBackfillFacts = await clientBackfillConflictScenario({ author, reviewer });

  await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['claims.read']::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'", [ids.agency]);
  await admin.query("UPDATE agency_access_policies SET claim_scope='assigned_or_created',version=version+1 WHERE agency_id=$1 AND role='adjuster'", [ids.agency]);
  const extraClaimId = randomUUID();
  const claimNumber = 'T8-' + randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase();
  await admin.query(`UPDATE claims SET assignee_membership_id=$3,created_by=$4,custom_values='{}'::jsonb
    WHERE agency_id=$1 AND id=ANY($2::uuid[])`, [ids.agency, [ids.claim, 'd2315000-0000-4000-8000-000000000004'], session.membershipId, session.principalId]);
  await admin.query(`INSERT INTO claims(id,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,assignee_membership_id,created_by,claim_number)
    SELECT $1,agency_id,client_id,property_id,policy_id,loss_type,loss_date,region,stage,status,workflow_id,workflow_version,$3,$4,$5
    FROM claims WHERE agency_id=$2 AND id=$6`, [extraClaimId, ids.agency, session.membershipId, session.principalId, claimNumber, ids.claim]);
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) SELECT agency_id,$2,policyholder_id FROM claim_policyholders WHERE agency_id=$1 AND claim_id=$3 ON CONFLICT DO NOTHING', [ids.agency, extraClaimId, ids.claim]);
  const claimRows = async () => (await admin.query('SELECT id,version,custom_values FROM claims WHERE agency_id=$1 AND id=ANY($2::uuid[]) ORDER BY id', [ids.agency, [ids.claim, 'd2315000-0000-4000-8000-000000000004', extraClaimId]])).rows;
  const beforeDefinition = await claimRows();

  await page.goto(origin);
  assert.equal(await page.locator('[data-staff-custom-fields-admin-open]').count(), 0, 'a reader with claims.read does not get the Admin entry');
  assert.equal(events.some(event => event.path === customFieldRoute), false, 'the non-admin profile does not load the editor definitions');
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
  assert.equal(await assertNoOverflow(page, 'adjuster profile').then(value => value.document), 320);
  await page.screenshot({ path: path.join(evidence, 'adjuster-profile-no-admin-entry-es-320.png'), fullPage: true });

  await author.installBrowserSession(page.context());
  await page.reload();
  await page.locator('[data-staff-custom-fields-admin-open]').waitFor();
  const modulesBeforeAdmin = new Set(moduleRequests);
  await waitForAdmin(page);
  assert.ok(moduleRequests.some(module => !modulesBeforeAdmin.has(module)), 'the administrative adapter is loaded only after opening its dedicated entry');
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
  const newFieldButton = exactButton(page, '＋ Nuevo campo');
  await newFieldButton.waitFor();
  await newFieldButton.click();
  const fieldForm = page.locator('[data-staff-custom-field-form]');
  await fieldForm.waitFor();
  const fieldKey = 't8_field_' + randomUUID().replaceAll('-', '').slice(0, 18);
  const fieldLabel = 'T8 Campo sintético de cartera para revisar en ancho móvil ' + 'x'.repeat(22);
  assert.equal(fieldLabel.length, 80);
  await fieldForm.locator('[name=fieldKey]').fill(fieldKey);
  await fieldForm.locator('[name=label]').fill(fieldLabel);
  await fieldForm.locator('[name=fieldType]').selectOption('text');
  await fieldForm.locator('[name=readRoles][value=assistant]').uncheck();
  await fieldForm.locator('[name=readRoles][value=accounting]').uncheck();
  await fieldForm.locator('[name=readRoles][value=adjuster]').check();
  for (const role of ['adjuster', 'assistant', 'accounting']) await fieldForm.locator(`[name=writeRoles][value=${role}]`).uncheck();
  assert.deepEqual(await assertNoOverflow(page, 'field definition form'), { viewport: 320, document: 320 });
  await page.screenshot({ path: path.join(evidence, 'field-definition-form-es-320.png'), fullPage: true });
  const createFieldResponse = routeResponse(page, customFieldRoute, 'POST');
  await exactButton(page, 'Crear campo').click();
  const createdResponse = await createFieldResponse;
  assert.equal(createdResponse.status(), 201, await createdResponse.text());
  const field = await createdResponse.json();
  assert.equal(field.fieldKey, fieldKey);
  assert.equal(field.version, 1);
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'status');
  const savedDefinition = (await admin.query('SELECT id,version,classification,read_roles,write_roles FROM agency_custom_fields WHERE agency_id=$1 AND id=$2', [ids.agency, field.id])).rows[0];
  assert.deepEqual(savedDefinition, { id: field.id, version: 1, classification: 'internal', read_roles: ['adjuster'], write_roles: [] });
  assert.deepEqual(await claimRows(), beforeDefinition, 'definition creation does not alter existing claims');

  const definitionCard = page.locator('.staff-custom-field-item').filter({ hasText: fieldKey });
  await definitionCard.getByRole('button', { name: 'Editar', exact: true }).click();
  await fieldForm.locator('[name=classification]').selectOption('sensitive');
  const updateFieldPath = customFieldRoute + '/' + field.id;
  const updateFieldResponse = routeResponse(page, updateFieldPath, 'PATCH');
  await exactButton(page, 'Guardar cambios').click();
  const updatedDefinition = await updateFieldResponse;
  assert.equal(updatedDefinition.status(), 200, await updatedDefinition.text());
  assert.equal(updatedDefinition.headers()['etag'], '"2"');
  assert.equal((await admin.query('SELECT version,classification FROM agency_custom_fields WHERE agency_id=$1 AND id=$2', [ids.agency, field.id])).rows[0].classification, 'sensitive');
  assert.equal((await admin.query('SELECT version FROM agency_custom_fields WHERE agency_id=$1 AND id=$2', [ids.agency, field.id])).rows[0].version, 2);
  assert.deepEqual(await claimRows(), beforeDefinition, 'editing the field definition remains separate from record values');

  await waitForBackfills(page);
  await exactButton(page, 'Preparar propuesta').click();
  await page.locator('[name=backfillEntity]').selectOption('claim');
  await page.locator(`[name=backfillField] option[value="${field.id}"]`).waitFor({ state: 'attached' });
  await page.locator('[name=backfillField]').selectOption(field.id);
  const primaryRecord = page.locator(`[name=backfillInclude][value="${ids.claim}"]`);
  await primaryRecord.waitFor();
  await primaryRecord.check();
  const approvedValue = 'T8_APPROVED_SYNTHETIC_' + 'value-'.repeat(20);
  await page.locator(`[name=backfillValue][data-record-id="${ids.claim}"]`).fill(approvedValue);
  assert.deepEqual(await assertNoOverflow(page, 'backfill preparation form'), { viewport: 320, document: 320 });
  await page.screenshot({ path: path.join(evidence, 'backfill-preparation-es-320.png'), fullPage: true });
  const backfillPath = customFieldRoute + '/' + field.id + '/backfills';
  const committedPromise = loseWriteAcknowledgement(backfillPath);
  const lostBrowserResponse = routeResponse(page, backfillPath, 'POST');
  await exactButton(page, 'Guardar propuesta para revisión').click();
  const [browserAck, committed] = await Promise.all([lostBrowserResponse, committedPromise]);
  assert.equal(browserAck.status(), 502, 'the browser lost the acknowledgement after the synthetic API commit');
  assert.equal(committed.statusCode, 201);
  const draft = JSON.parse(committed.body.toString());
  assert.equal(draft.status, 'draft');
  assert.equal(draft.fieldVersion, 2);
  assert.equal(draft.itemCount, 1);
  await page.locator('[data-backfill-focus="read"]').waitFor();
  assert.equal(events.filter(event => event.method === 'POST' && event.path === backfillPath).length, 1);
  assert.ok(events.some(event => event.method === 'POST' && event.path === backfillPath && event.lostAcknowledgement));

  await page.reload();
  await page.locator('[data-staff-custom-fields-admin-open]').waitFor();
  await waitForAdmin(page);
  await waitForBackfills(page);
  await page.locator('[data-backfill-focus="read"]').waitFor();
  const intentRead = routeResponse(page, backfillIntentRoute, 'GET');
  await page.locator('[data-backfill-focus="read"]').click();
  assert.equal((await intentRead).status(), 200);
  await page.getByText('Operación de valores confirmada.', { exact: true }).waitFor();
  assert.equal(events.filter(event => event.method === 'POST' && event.path === backfillPath).length, 1, 'reload recovery reads the original intent and does not replay the backfill');
  const draftDetail = page.locator('[data-backfill-detail]');
  await draftDetail.waitFor();
  assert.match(await draftDetail.innerText(), new RegExp(fieldLabel));
  assert.match(await draftDetail.innerText(), new RegExp(approvedValue));
  assert.equal((await admin.query('SELECT status,field_version,items,item_count,created_by FROM custom_field_backfills WHERE agency_id=$1 AND id=$2', [ids.agency, draft.id])).rows[0].status, 'draft');
  assert.deepEqual(await assertNoOverflow(page, 'recovered backfill detail'), { viewport: 320, document: 320 });
  await page.screenshot({ path: path.join(evidence, 'backfill-recovered-detail-es-320.png'), fullPage: true });
  const submitPath = '/v1/agency/custom-field-backfills/' + draft.id + '/submit';
  const submitResponse = routeResponse(page, submitPath, 'POST');
  await exactButton(page, 'Enviar a revisión').click();
  assert.equal((await submitResponse).status(), 200);
  const pendingRow = (await admin.query('SELECT status,version,created_by FROM custom_field_backfills WHERE agency_id=$1 AND id=$2', [ids.agency, draft.id])).rows[0];
  assert.deepEqual(pendingRow, { status: 'pending', version: 2, created_by: author.principalId });

  await reserveReadWindow(50);
  await reviewerPage.goto(origin);
  await reviewerPage.locator('[data-staff-custom-fields-admin-open]').waitFor();
  assert.equal(await reviewerPage.locator('html').getAttribute('lang'), 'en');
  await waitForAdmin(reviewerPage);
  await waitForBackfills(reviewerPage);
  await reviewerPage.locator(`[data-backfill-id="${draft.id}"]`).waitFor();
  await reviewerPage.locator(`[data-backfill-id="${draft.id}"] [data-backfill-focus="open"]`).click();
  const reviewDetail = reviewerPage.locator('[data-backfill-detail]');
  await reviewDetail.waitFor();
  assert.match(await reviewDetail.innerText(), new RegExp(fieldLabel));
  assert.match(await reviewDetail.innerText(), new RegExp(approvedValue));
  assert.equal((await assertNoOverflow(reviewerPage, 'English review detail')).document, 320);
  await reviewerPage.screenshot({ path: path.join(evidence, 'reviewer-detail-en-320.png'), fullPage: true });
  const decisionPath = '/v1/agency/custom-field-backfills/' + draft.id + '/decision';
  const decisionResponse = routeResponse(reviewerPage, decisionPath, 'POST');
  await exactButton(reviewerPage, 'Approve and apply values').click();
  assert.equal((await decisionResponse).status(), 200);
  const appliedBackfill = (await admin.query('SELECT status,version,field_version,created_by,decided_by,items,item_count FROM custom_field_backfills WHERE agency_id=$1 AND id=$2', [ids.agency, draft.id])).rows[0];
  assert.deepEqual(appliedBackfill, { status: 'applied', version: 3, field_version: 2, created_by: author.principalId, decided_by: reviewer.principalId, items: [], item_count: 1 });
  const appliedClaim = (await admin.query('SELECT version,custom_values FROM claims WHERE agency_id=$1 AND id=$2', [ids.agency, ids.claim])).rows[0];
  assert.equal(appliedClaim.custom_values[fieldKey], approvedValue);
  assert.equal(appliedClaim.version, beforeDefinition.find(row => row.id === ids.claim).version + 1);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM audit_events WHERE agency_id=$1 AND event_type='agency.custom_field.backfill.applied' AND object_id=$2", [ids.agency, draft.id])).rows[0].n, 1);

  await author.installBrowserSession(page.context());
  await page.reload();
  await page.locator('[data-staff-custom-fields-admin-open]').waitFor();
  await page.locator('[data-staff-portfolio-open]').waitFor();
  await openPortfolio(page);
  const adminBefore = await showCustomColumn(page, fieldKey, fieldLabel);
  assert.equal(adminBefore.items.find(row => row.id === ids.claim).customFields[fieldKey], approvedValue);
  const adminRowsBeforeReclassification = await page.locator('[data-staff-claim-row]').evaluateAll(nodes => nodes.map(node => node.dataset.staffClaimRow).sort());
  assert.ok(adminRowsBeforeReclassification.includes(ids.claim));
  assert.equal(await page.locator(`[data-staff-claim-row="${ids.claim}"] td[headers="ocs-staff-portfolio-h-custom:${fieldKey}"]`).innerText(), approvedValue);
  portfolioLayouts.push(await assertPortfolioMobile(page, 'Admin portfolio before reclassification'));
  await page.screenshot({ path: path.join(evidence, 'admin-portfolio-before-reclassification-es-320.png'), fullPage: true });

  const adjusterBeforeEventOffset = events.length;
  await session.installBrowserSession(page.context());
  await page.reload();
  await page.locator('[data-staff-portfolio-open]').waitFor();
  assert.equal(await page.locator('[data-staff-custom-fields-admin-open]').count(), 0, 'the business reader cannot enter the field editor before reclassification');
  await openPortfolio(page);
  const adjusterBefore = await showCustomColumn(page, fieldKey, fieldLabel);
  assert.equal(adjusterBefore.items.find(row => row.id === ids.claim).customFields[fieldKey], approvedValue, 'the adjuster can read the field before it is restricted');
  const adjusterRowsBeforeReclassification = await page.locator('[data-staff-claim-row]').evaluateAll(nodes => nodes.map(node => node.dataset.staffClaimRow).sort());
  assert.deepEqual(adjusterRowsBeforeReclassification, adminRowsBeforeReclassification);
  assert.equal(await page.locator(`[data-staff-claim-row="${ids.claim}"] td[headers="ocs-staff-portfolio-h-custom:${fieldKey}"]`).innerText(), approvedValue);
  portfolioLayouts.push(await assertPortfolioMobile(page, 'Adjuster portfolio before reclassification'));
  await page.screenshot({ path: path.join(evidence, 'adjuster-portfolio-before-reclassification-es-320.png'), fullPage: true });
  assert.equal(events.slice(adjusterBeforeEventOffset).some(event => event.path === customFieldRoute), false, 'the adjuster reads the permitted projection without loading the administration API');

  await author.installBrowserSession(page.context());
  await page.reload();
  await page.locator('[data-staff-custom-fields-admin-open]').waitFor();
  await waitForAdmin(page);
  const card = page.locator('.staff-custom-field-item').filter({ hasText: fieldKey });
  await card.getByRole('button', { name: 'Editar', exact: true }).click();
  await page.locator('[data-staff-custom-field-form] [name=classification]').selectOption('restricted');
  const restrictedResponse = routeResponse(page, updateFieldPath, 'PATCH');
  await exactButton(page, 'Guardar cambios').click();
  const restricted = await restrictedResponse;
  assert.equal(restricted.status(), 200, await restricted.text());
  assert.equal(restricted.headers()['etag'], '"3"');
  const definitionAfterRestrict = (await admin.query('SELECT version,classification,status FROM agency_custom_fields WHERE agency_id=$1 AND id=$2', [ids.agency, field.id])).rows[0];
  assert.deepEqual(definitionAfterRestrict, { version: 3, classification: 'restricted', status: 'active' });
  assert.deepEqual((await admin.query('SELECT custom_values FROM claims WHERE agency_id=$1 AND id=$2', [ids.agency, ids.claim])).rows[0].custom_values, appliedClaim.custom_values, 'reclassification preserves saved field values');

  await page.locator('[data-staff-custom-fields-admin-back]').click();
  await page.locator('[data-staff-portfolio-open]').waitFor();
  await openPortfolio(page);
  const adminAfter = await showCustomColumn(page, fieldKey, fieldLabel);
  assert.equal(adminAfter.items.find(row => row.id === ids.claim).customFields[fieldKey], approvedValue, 'Admin retains restricted field and value in the portfolio');
  const adminRowsAfterReclassification = await page.locator('[data-staff-claim-row]').evaluateAll(nodes => nodes.map(node => node.dataset.staffClaimRow).sort());
  assert.deepEqual(adminRowsAfterReclassification, adminRowsBeforeReclassification);
  portfolioLayouts.push(await assertPortfolioMobile(page, 'Admin portfolio after reclassification'));
  await page.screenshot({ path: path.join(evidence, 'admin-portfolio-after-reclassification-es-320.png'), fullPage: true });

  const adjusterAfterEventOffset = events.length;
  await session.installBrowserSession(page.context());
  await page.reload();
  await page.locator('[data-staff-portfolio-open]').waitFor();
  assert.equal(await page.locator('[data-staff-custom-fields-admin-open]').count(), 0, 'the business reader cannot enter the field editor');
  await openPortfolio(page);
  const adjusterRows = await page.locator('[data-staff-claim-row]').evaluateAll(nodes => nodes.map(node => node.dataset.staffClaimRow).sort());
  assert.deepEqual(adjusterRows, adjusterRowsBeforeReclassification, 'field read policy changes do not change the reader claim scope');
  assert.equal(await page.locator(customFieldColumnSelector(fieldKey)).count(), 0, 'restricted fields disappear from the reader catalog and view editor');
  assert.doesNotMatch(await page.locator('[data-staff-portfolio-personal-views]').innerText(), new RegExp(fieldLabel));
  assert.doesNotMatch(await page.locator('.ocs-staff-portfolio-results').innerText(), new RegExp(approvedValue));
  const deniedProjection = await session.request(`${portfolioRoute}?customFields=${encodeURIComponent(fieldKey)}&limit=25`);
  assert.equal(deniedProjection.status, 200);
  const deniedBody = await deniedProjection.json();
  assert.equal(deniedBody.customFieldColumns.some(value => value.fieldKey === fieldKey), false);
  assert.equal(deniedBody.items.some(row => Object.hasOwn(row.customFields ?? {}, fieldKey)), false);
  const adjusterRowsAfter = await page.locator('[data-staff-claim-row]').evaluateAll(nodes => nodes.map(node => node.dataset.staffClaimRow).sort());
  assert.deepEqual(adjusterRowsAfter, adminRowsBeforeReclassification);
  portfolioLayouts.push(await assertPortfolioMobile(page, 'Adjuster portfolio after reclassification'));
  await page.screenshot({ path: path.join(evidence, 'adjuster-portfolio-after-reclassification-es-320.png'), fullPage: true });
  assert.equal(events.slice(adjusterAfterEventOffset).some(event => event.path === customFieldRoute), false, 'the adjuster receives only the portfolio projection after reclassification and does not load the administration API');

  assert.deepEqual(await claimRows().then(rows => rows.find(row => row.id === ids.claim).custom_values), appliedClaim.custom_values);
  assert.equal(events.filter(event => event.method === 'POST' && event.path === backfillPath).length, 1);
  assert.ok(events.some(event => event.path === backfillIntentRoute && event.method === 'GET' && event.membership === author.membershipId));
  assert.ok(events.some(event => event.path === decisionPath && event.method === 'POST' && event.membership === reviewer.membershipId));
  assert.ok(events.some(event => event.path === updateFieldPath && event.method === 'PATCH' && event.status === 200 && event.membership === author.membershipId));
  assert.equal(events.some(event => event.status === 429), false, 'the dedicated journey stays within the normal request quota');
  assert.ok([author.membershipId, reviewer.membershipId, session.membershipId].every(membership => events.filter(event => event.membership === membership).length > 0));
  assert.equal(external.length, 0);
  assert.equal(fixture.providerCalls, 0);
  assert.deepEqual(errors, []);
  await writeFile(path.join(evidence, 'field-administration-journey.json'), JSON.stringify({
    bundle, hashes, syntheticOnly: true, dedicatedStaffPackage: true,
    admin: { membershipId: author.membershipId, role: 'agency_admin', entryAvailable: true, dynamicAdapterLoadedOnOpen: true, definitionVersion: 1, updatedDefinitionVersion: 2, restrictedVersion: 3 },
    reviewer: { membershipId: reviewer.membershipId, role: 'agency_admin', language: 'en', approvedDifferentAuthorsBackfill: true },
    adjuster: { membershipId: session.membershipId, role: 'adjuster', capabilities: ['claims.read'], adminEntryAbsent: true, rowsStableAfterClassificationChange: true, restrictedFieldAndValueExcluded: true },
    field: { id: field.id, fieldKey, label: fieldLabel, type: field.fieldType, readableBy: ['adjuster'], required: false },
    backfill: { id: draft.id, fieldVersion: draft.fieldVersion, records: 1, value: approvedValue, lostAckObserved: browserAck.status() === 502, committedStatus: committed.statusCode, createPostCount: events.filter(event => event.method === 'POST' && event.path === backfillPath).length, reloadRecoveryByGet: true, reviewedBy: reviewer.principalId, finalStatus: appliedBackfill.status, terminalStagedItems: appliedBackfill.items.length },
    clientBackfill: clientBackfillFacts,
    portfolio: { adminBeforeVisible: adminBefore.items.some(row => row.customFields[fieldKey] === approvedValue), adminAfterVisible: adminAfter.items.some(row => row.customFields[fieldKey] === approvedValue), adjusterBeforeVisible: adjusterBefore.items.some(row => row.customFields[fieldKey] === approvedValue), adjusterBeforeRows: adjusterRowsBeforeReclassification, adjusterAfterRows: adjusterRowsAfter, adjusterDeniedCatalogCount: deniedBody.customFieldColumns.length },
    layouts: ['adjuster profile', 'field definition form', 'backfill preparation form', 'recovered backfill detail', 'English review detail'].map(stage => ({ stage, viewport: 320, document: 320 })).concat(portfolioLayouts),
    languages: ['es', 'en'], keyboardNavigation: true, externalRequests: external.length, providerCalls: fixture.providerCalls,
    rateLimit429Responses: events.filter(event => event.status === 429).length, requestCountByMembership: Object.fromEntries([author.membershipId, reviewer.membershipId, session.membershipId].map(membership => [membership, events.filter(event => event.membership === membership).length])),
    errors, productionEvidence: false,
  }, null, 2), { mode: 0o600 });
});
