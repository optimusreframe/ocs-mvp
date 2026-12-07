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
import { portalSessionForHolder, portalBrowser } from './staff-holder-removal-portal-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';
import { archiveTransitions } from './staff-entry-archive-native.js';
import { intakeStages, intakeTransitions } from './staff-entry-workflow-native.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const clickByKeyboard = async locator => { await locator.focus(); await locator.press('Enter'); };
const rows = async (sql, args = []) => (await admin.query(sql, args)).rows;

test('Dedicated Staff reviews one linked Welcome draft and a different reviewer publishes it only to its Portal holder', { timeout: 300000 }, async t => {
  const run = await createStaffBrowserFixture(t, evidence, { locale: 'es-ES' });
  const { page, origin, session: author, fixture, events, errors, external, bundle, hashes, holdRead } = run;
  const actorId = author.principalId;
  const lateCapabilityChecks=[];
  const upstream = 'http://127.0.0.1:' + fixture.app.server.address().port;
  const reviewer = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, role: 'agency_admin' });
  t.after(() => reviewer.close());

  const updateRole = async (role, capabilities) => {
    const result = await admin.query(
      'UPDATE agency_role_capabilities SET capabilities=$1,version=version+1 WHERE agency_id=$2 AND role=$3',
      [capabilities, ids.agency, role],
    );
    assert.equal(result.rowCount, 1, 'synthetic role capability row exists');
  };
  const adjusterCapabilities=['clients.read', 'claims.read', 'claims.write', 'approvals.read', 'approvals.write', 'approvals.decide'];
  await updateRole('adjuster', adjusterCapabilities);
  await admin.query('UPDATE clients SET created_by=$1 WHERE agency_id=$2 AND id=$3', [actorId, ids.agency, ids.client]);
  const workflow = { id: randomUUID(), version: 37, stage: 'initial_inspection' };
  await admin.query(
    `INSERT INTO claim_workflows(id,agency_id,version,status,initial_stage,stages,transitions)
     VALUES($1,$2,$3,'published',$4,$5,$6)`,
    [workflow.id, ids.agency, workflow.version, workflow.stage, JSON.stringify(intakeStages), JSON.stringify([...intakeTransitions, ...archiveTransitions])],
  );
  const { rows: [links] } = await admin.query(
    'SELECT property_id,policy_id FROM claims WHERE agency_id=$1 AND id=$2', [ids.agency, ids.claim],
  );
  assert.ok(links.property_id && links.policy_id);

  const outboxBefore = Number((await admin.query('SELECT count(*)::integer AS n FROM portal_delivery_outbox WHERE agency_id=$1', [ids.agency])).rows[0].n);
  await page.goto(origin);
  await clickByKeyboard(page.locator('[data-staff-portfolio-open]'));
  await clickByKeyboard(page.locator('[data-staff-manual-claim-open]'));
  const clientSearch = page.locator('[data-staff-claim-client-search] input[name=q]');
  await clientSearch.fill('Synthetic Client A');
  await clientSearch.press('Enter');
  const clientChoice = page.locator('[data-staff-claim-client="' + ids.client + '"]');
  await clientChoice.waitFor();
  await clickByKeyboard(clientChoice);
  const claimForm = page.locator('[data-client-asset-form="claim"]');
  await claimForm.locator('select[name=propertyId]').selectOption(links.property_id);
  await claimForm.locator('select[name=policyId]').selectOption(links.policy_id);
  await claimForm.locator('input[value="' + ids.holder + '"]').check();
  await claimForm.locator('[name=lossType]').selectOption('fire');
  await claimForm.locator('[name=lossDate]').fill('2026-10-19');
  await clickByKeyboard(page.locator('[data-client-relation-focus="asset:review"]'));
  await page.locator('[data-client-relation-focus="asset:confirm"]').waitFor();
  const claimResponsePromise = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/v1/claims');
  await clickByKeyboard(page.locator('[data-client-relation-focus="asset:confirm"]'));
  const claimResponse = await claimResponsePromise;
  assert.equal(claimResponse.status(), 201);
  const claim = await claimResponse.json();
  const claimId = claim.id;
  const claimReference = 'OCS-' + claimId.replaceAll('-', '').slice(0, 8).toUpperCase();
  assert.deepEqual(claim.policyholderIds, [ids.holder]);

  const unrelatedHolder = randomUUID();
  await admin.query(
    "INSERT INTO policyholders(id,agency_id,client_id,display_name,status) VALUES($1,$2,$3,'Synthetic unrelated Welcome viewer','active')",
    [unrelatedHolder, ids.agency, ids.client],
  );
  await admin.query('INSERT INTO claim_policyholders(agency_id,claim_id,policyholder_id) VALUES($1,$2,$3)', [ids.agency, fixture.unlinkedClaimId, unrelatedHolder]);
  const linkedPortal = await portalSessionForHolder({ admin, agencyId: ids.agency, holderId: ids.holder, app: fixture.app, origin });
  const unrelatedPortal = await portalSessionForHolder({ admin, agencyId: ids.agency, holderId: unrelatedHolder, app: fixture.app, origin });
  const linked = await portalBrowser(t, { staffPage: page, session: linkedPortal, origin, errors, external });
  const unrelated = await portalBrowser(t, { staffPage: page, session: unrelatedPortal, origin, errors, external });
  const portalCard = (portalPage, reference) => portalPage.locator('article').filter({ has: portalPage.getByRole('heading', { name: reference, exact: true }) });
  const openPortalClaim = async (portalPage, reference) => {
    const card = portalCard(portalPage, reference);
    await card.waitFor();
    await clickByKeyboard(card.getByRole('button', { name: 'Ver mensajes, solicitudes y citas', exact: true }));
    await card.locator('[data-portal-claim-workspace]').waitFor();
    return card;
  };

  const beforePortal = await linkedPortal.read('/v1/portal/claims/' + claimId + '/welcome?language=es');
  assert.equal(beforePortal.statusCode, 200);
  assert.deepEqual(beforePortal.json(), { welcome: null, externalServices: false });
  await linked.page.goto(origin + '/#portal');
  const linkedCard = await openPortalClaim(linked.page, claimReference);
  await linkedCard.getByText('No hay mensajes disponibles.', { exact: true }).waitFor();
  const unrelatedList = (await unrelatedPortal.read('/v1/portal/claims')).json();
  assert.ok(unrelatedList.items.some(item => item.id === fixture.unlinkedClaimId));
  assert.equal((await unrelatedPortal.read('/v1/portal/claims/' + claimId + '/welcome?language=es')).statusCode, 404);
  await unrelated.page.goto(origin + '/#portal');
  await unrelated.page.getByRole('heading', { name: claimReference, exact: true }).waitFor({ state: 'detached' });
  await unrelated.page.getByRole('heading', { name: 'T2315-REVOKED-LINK', exact: true }).waitFor();

  // Return from manual intake to the Staff profile, then search by the exact Claim reference.
  await clickByKeyboard(page.getByRole('button', { name: 'Volver al perfil', exact: true }));
  const welcomeEntry = page.locator('[data-staff-welcome-approvals-open]');
  await welcomeEntry.waitFor();
  const approvalsHold = holdRead('/v1/approvals');
  t.after(() => approvalsHold.release());
  await clickByKeyboard(welcomeEntry);
  const welcomeHost = page.locator('[data-staff-welcome-approvals-host]');
  await welcomeHost.waitFor();
  assert.equal(await approvalsHold.received, 200);
  const typeFilter = welcomeHost.getByLabel('Tipo fijo', { exact: true });
  assert.equal(await typeFilter.isDisabled(), true);
  assert.deepEqual(await typeFilter.locator('option').evaluateAll(options => options.map(option => option.value)), ['email_draft']);
  const statusFilter = welcomeHost.locator('select[aria-label="Filtrar por estado"]');
  const search = welcomeHost.getByLabel('Buscar propuestas', { exact: true });
  assert.equal(await statusFilter.isDisabled(), true, 'status cannot be changed while the initial queue read is held');
  assert.equal(await search.isDisabled(), true, 'search cannot be submitted while the initial queue read is held');
  assert.equal(await welcomeHost.getByRole('button', { name: 'Aplicar filtros', exact: true }).isDisabled(), true);
  approvalsHold.release();
  await welcomeHost.locator('[data-approval-id]').waitFor();
  assert.equal(await typeFilter.isDisabled(), true, 'the category remains fixed after loading');
  assert.equal(await statusFilter.inputValue(), 'draft');
  assert.equal(await search.isDisabled(), false);
  await search.fill(claimReference);
  assert.equal(await search.inputValue(), claimReference);
  const filteredRead = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === '/v1/approvals' && url.searchParams.get('q') === claimReference
      && url.searchParams.get('actionType') === 'email_draft' && url.searchParams.get('status') === 'draft';
  });
  await welcomeHost.getByRole('button', { name: 'Aplicar filtros', exact: true }).click();
  await filteredRead;
  const candidate = welcomeHost.locator('[data-approval-id]');
  await candidate.waitFor();
  assert.equal(await candidate.count(), 1);
  const approvalId = await candidate.getAttribute('data-approval-id');
  assert.match(approvalId, /^[0-9a-f-]{36}$/i);
  const byReference = await author.sdk.listApprovals({ status: 'draft', actionType: 'email_draft', q: claimReference });
  assert.equal(byReference.items.length, 1);
  assert.equal(byReference.items[0].id, approvalId);
  assert.equal(byReference.items[0].claimId, claimId);
  assert.equal(byReference.items[0].actionType, 'email_draft');
  assert.equal(byReference.items[0].version, 1);
  const proposalRead = page.waitForRequest(request => new URL(request.url()).pathname === '/v1/approvals/' + approvalId);
  await clickByKeyboard(candidate.getByRole('button', { name: 'Ver propuesta', exact: true }));
  await proposalRead;
  await welcomeHost.locator('[data-approval-proposal-id="' + approvalId + '"]').waitFor();
  assert.equal(await welcomeHost.locator('[data-approval-claim-id]').getAttribute('data-approval-claim-id'), claimId);

  const revised = {
    subject: 'Synthetic Welcome 23 · ' + claimReference,
    content: 'Approved English content for ' + claimReference + '. Literal text: <b>not markup</b>.',
    subjectEs: 'Bienvenida sintética 23 · ' + claimReference,
    contentEs: 'Contenido aprobado en español para ' + claimReference + '. Texto literal: <b>no es formato</b>.',
  };
  const form = welcomeHost.locator('form.ocs-staff-approval-form');
  for (const [field, value] of Object.entries(revised)) await form.locator('[name="' + field + '"]').fill(value);
  const updateRequest = page.waitForRequest(request => request.method() === 'PATCH' && new URL(request.url()).pathname === '/v1/approvals/' + approvalId);
  await clickByKeyboard(form.getByRole('button', { name: 'Guardar borrador', exact: true }));
  const update = await updateRequest;
  assert.equal(update.headers()['if-match'], '"1"');
  assert.match(update.headers()['idempotency-key'], /^[0-9a-f-]{36}$/i);
  const savedApproval = async () => (await rows(
    'SELECT id,status,version,claim_id AS "claimId",action_type AS "actionType",preview,created_by AS "createdBy",decided_by AS "decidedBy" FROM approval_requests WHERE agency_id=$1 AND id=$2',
    [ids.agency, approvalId],
  ))[0];
  let saved = await savedApproval();
  const saveDeadline = Date.now() + 10000;
  while (saved.version !== 2 && Date.now() < saveDeadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
    saved = await savedApproval();
  }
  assert.equal(saved.version, 2);
  assert.equal(saved.status, 'draft');
  for (const [field, value] of Object.entries(revised)) assert.equal(saved.preview[field], value);
  assert.equal(saved.claimId, claimId);
  const submitRequest = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/approvals/' + approvalId + '/submit');
  await clickByKeyboard(welcomeHost.getByRole('button', { name: 'Enviar a revisión', exact: true }));
  const submitted = await submitRequest;
  assert.equal(submitted.headers()['if-match'], '"2"');
  assert.match(submitted.headers()['idempotency-key'], /^[0-9a-f-]{36}$/i);
  const submitDeadline = Date.now() + 10000;
  saved = await savedApproval();
  while (saved.status !== 'pending' && Date.now() < submitDeadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
    saved = await savedApproval();
  }
  assert.equal(saved.status, 'pending');
  assert.equal(saved.version, 3);
  const stillHidden = await linkedPortal.read('/v1/portal/claims/' + claimId + '/welcome?language=es');
  assert.deepEqual(stillHidden.json(), { welcome: null, externalServices: false });
  const authorDecision = await author.request('/v1/approvals/' + approvalId + '/decision', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'if-match': '"3"', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ decision: 'approve', decisionNote: '' }),
  });
  assert.equal(authorDecision.status, 409, 'server rejects an author deciding their own Welcome proposal');
  saved = await savedApproval();
  assert.equal(saved.status, 'pending');
  assert.equal(saved.version, 3);

  async function revokeCapabilityDuringWelcomeRead(capability) {
    const host=page.locator('[data-staff-welcome-approvals-host]');
    await host.waitFor();
    await page.waitForFunction(()=>{const apply=[...document.querySelectorAll('[data-staff-welcome-approvals-host] button')].find(button=>button.textContent==='Aplicar filtros');return Boolean(apply&&!apply.disabled);});
    await host.locator('select[aria-label="Filtrar por estado"]').selectOption('pending');
    await host.getByLabel('Buscar propuestas',{exact:true}).fill(claimReference);
    const eventStart=events.length,held=holdRead('/v1/approvals');t.after(()=>held.release());
    const request=page.waitForRequest(value=>{const url=new URL(value.url());return value.method()==='GET'&&url.pathname==='/v1/approvals'&&url.searchParams.get('q')===claimReference&&url.searchParams.get('status')==='pending'&&url.searchParams.get('actionType')==='email_draft';});
    await clickByKeyboard(host.getByRole('button',{name:'Aplicar filtros',exact:true}));
    await request;
    assert.equal(await held.received,200,'the scoped proposal list returned 200 before capability loss');
    const changed=adjusterCapabilities.filter(value=>value!==capability);
    assert.equal(changed.length,adjusterCapabilities.length-1);
    await updateRole('adjuster',changed);
    const capabilityResponseWait=page.waitForResponse(response=>new URL(response.url()).pathname==='/v1/agency/my-capabilities'&&response.request().method()==='GET');
    held.release();
    const capabilityResponse=await capabilityResponseWait;
    assert.equal(capabilityResponse.status(),200);
    const snapshot=await capabilityResponse.json();
    assert.equal(snapshot.capabilities.includes(capability),false);
    await page.waitForFunction(()=>!document.querySelector('[data-staff-welcome-approvals-open]'));
    assert.equal(await page.locator('[data-staff-welcome-approvals-host]').count(),0,'the dedicated view is retired after its authority recheck');
    assert.equal(await page.locator('[data-approval-id="'+approvalId+'"]').count(),0,'the held 200 list row is not restored');
    assert.equal(await page.locator('[data-approval-proposal-id]').count(),0);
    assert.equal(await page.getByRole('button',{name:'Aprobar propuesta',exact:true}).count(),0);
    const traffic=events.slice(eventStart);
    assert.ok(traffic.some(event=>event.path==='/v1/approvals'&&event.status===200));
    assert.ok(traffic.some(event=>event.path==='/v1/agency/my-capabilities'&&event.status===200));
    lateCapabilityChecks.push({capability,heldListResponse:200,updatedCapabilitySnapshot:200,listRowsAfterRevocation:0,proposalDetailsAfterRevocation:0,decisionControlsAfterRevocation:0});
    await updateRole('adjuster',adjusterCapabilities);
    await page.reload();
    await page.locator('[data-staff-welcome-approvals-open]').waitFor();
    await clickByKeyboard(page.locator('[data-staff-welcome-approvals-open]'));
    await page.locator('[data-staff-welcome-approvals-host]').waitFor();
  }
  await revokeCapabilityDuringWelcomeRead('approvals.read');
  await revokeCapabilityDuringWelcomeRead('claims.read');

  // Use a different active Admin cookie and the same dedicated Staff UI to approve.
  const reviewerContext = await page.context().browser().newContext({ ignoreHTTPSErrors: true, locale: 'es-ES', viewport: { width: 320, height: 900 } });
  t.after(() => reviewerContext.close());
  await reviewer.installBrowserSession(reviewerContext);
  reviewerContext.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const reviewerPage = await reviewerContext.newPage();
  reviewerPage.on('pageerror', error => errors.push(error.message));
  await reviewerPage.goto(origin);
  const reviewerEntry = reviewerPage.locator('[data-staff-welcome-approvals-open]');
  await reviewerEntry.waitFor();
  await clickByKeyboard(reviewerEntry);
  const reviewerHost = reviewerPage.locator('[data-staff-welcome-approvals-host]');
  await reviewerHost.waitFor();
  await reviewerHost.locator('select[aria-label="Filtrar por estado"]').selectOption('pending');
  const reviewerSearch = reviewerHost.getByLabel('Buscar propuestas', { exact: true });
  await reviewerSearch.fill(claimReference);
  const pendingRead = reviewerPage.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname === '/v1/approvals' && url.searchParams.get('q') === claimReference
      && url.searchParams.get('actionType') === 'email_draft' && url.searchParams.get('status') === 'pending';
  });
  await reviewerHost.getByRole('button', { name: 'Aplicar filtros', exact: true }).click();
  await pendingRead;
  const pendingRow = reviewerHost.locator('[data-approval-id="' + approvalId + '"]');
  await pendingRow.waitFor();
  const reviewerOpen = reviewerPage.waitForRequest(request => new URL(request.url()).pathname === '/v1/approvals/' + approvalId);
  await clickByKeyboard(pendingRow.getByRole('button', { name: 'Ver propuesta', exact: true }));
  await reviewerOpen;
  assert.equal(await reviewerHost.locator('[data-approval-proposal-id]').getAttribute('data-approval-proposal-id'), approvalId);
  assert.equal(await reviewerHost.locator('[data-approval-claim-id]').getAttribute('data-approval-claim-id'), claimId);
  await reviewerHost.getByRole('button', { name: 'Aprobar propuesta', exact: true }).waitFor();
  const decisionRequest = reviewerPage.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/approvals/' + approvalId + '/decision');
  await clickByKeyboard(reviewerHost.getByRole('button', { name: 'Aprobar propuesta', exact: true }));
  const decision = await decisionRequest;
  assert.equal(decision.headers()['if-match'], '"3"');
  assert.match(decision.headers()['idempotency-key'], /^[0-9a-f-]{36}$/i);
  const approvalDeadline = Date.now() + 10000;
  saved = await savedApproval();
  while (saved.status !== 'approved' && Date.now() < approvalDeadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
    saved = await savedApproval();
  }
  assert.equal(saved.status, 'approved');
  assert.equal(saved.version, 4);
  assert.equal(saved.createdBy, actorId);
  assert.equal(saved.decidedBy, reviewer.principalId);
  assert.notEqual(saved.createdBy, saved.decidedBy);
  const audited = await rows(
    `SELECT event_type AS "eventType",actor_id AS "actorId",changes
     FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND object_type='approval_request'
       AND event_type IN ('approval.draft.created','approval.draft.updated','approval.submitted','approval.approved')
     ORDER BY occurred_at,id`, [ids.agency, approvalId],
  );
  assert.deepEqual(audited.map(row => row.eventType), ['approval.draft.created', 'approval.draft.updated', 'approval.submitted', 'approval.approved']);
  assert.deepEqual(audited.map(row => row.actorId), [actorId, actorId, actorId, reviewer.principalId]);
  assert.equal(audited.filter(row => row.eventType === 'approval.approved').length, 1);
  const auditChanges = JSON.stringify(audited.map(row => row.changes));
  for (const literal of [revised.subject, revised.subjectEs, revised.content, revised.contentEs]) assert.equal(auditChanges.includes(literal), false);

  const approvedEs = await linkedPortal.read('/v1/portal/claims/' + claimId + '/welcome?language=es');
  const approvedEn = await linkedPortal.read('/v1/portal/claims/' + claimId + '/welcome?language=en');
  for (const response of [approvedEs, approvedEn]) assert.equal(response.statusCode, 200);
  const noticeEs = approvedEs.json().welcome;
  const noticeEn = approvedEn.json().welcome;
  assert.equal(noticeEs.subject, revised.subjectEs);
  assert.equal(noticeEs.content, revised.contentEs);
  assert.equal(noticeEs.language, 'es');
  assert.equal(noticeEn.subject, revised.subject);
  assert.equal(noticeEn.content, revised.content);
  assert.equal(noticeEn.language, 'en');
  for (const notice of [noticeEs, noticeEn]) {
    assert.equal(notice.ctaLabel, 'VER CLAIMS');
    assert.equal(notice.ctaPath, '/#portal');
    assert.equal(notice.deliveryState, 'available_in_portal');
    assert.equal(notice.externalServices, false);
    assert.deepEqual(Object.keys(notice).sort(), ['availableAt', 'content', 'ctaLabel', 'ctaPath', 'deliveryState', 'externalServices', 'language', 'languageFallback', 'subject'].sort());
  }
  assert.deepEqual(Object.keys(approvedEs.json()).sort(), ['externalServices', 'welcome']);
  assert.equal((await unrelatedPortal.read('/v1/portal/claims/' + claimId + '/welcome?language=es')).statusCode, 404);
  const unrelatedAfter = (await unrelatedPortal.read('/v1/portal/claims')).json();
  assert.ok(unrelatedAfter.items.some(item => item.id === fixture.unlinkedClaimId));
  assert.ok(!unrelatedAfter.items.some(item => item.id === claimId));

  await linked.page.reload();
  const finalCard = await openPortalClaim(linked.page, claimReference);
  const welcomeSection = finalCard.locator('[data-portal-claim-part="welcome"]');
  await welcomeSection.locator('.ocs-portal-message strong').waitFor();
  assert.equal(await welcomeSection.locator('.ocs-portal-message strong').textContent(), revised.subjectEs);
  assert.equal(await welcomeSection.locator('.ocs-portal-message p').textContent(), revised.contentEs);
  const cta = welcomeSection.getByRole('link', { name: 'VER CLAIMS', exact: true });
  assert.equal(await cta.getAttribute('href'), '/#portal');
  await linked.page.locator('#ocs-portal-language').selectOption('en');
  await welcomeSection.getByText(revised.subject, { exact: true }).waitFor();
  assert.equal(await welcomeSection.locator('.ocs-portal-message p').textContent(), revised.content);
  await linked.page.screenshot({ path: path.join(evidence, 'approved-welcome-portal-en-320.png'), fullPage: true });
  await linked.page.locator('#ocs-portal-language').selectOption('es');
  await welcomeSection.getByText(revised.subjectEs, { exact: true }).waitFor();
  await linked.page.screenshot({ path: path.join(evidence, 'approved-welcome-portal-es-320.png'), fullPage: true });
  await page.screenshot({ path: path.join(evidence, 'staff-welcome-review-320.png'), fullPage: true });

  await clickByKeyboard(page.getByRole('button', { name: 'Volver al perfil de agencia', exact: true }));
  await page.locator('[data-staff-welcome-approvals-open]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.staffWelcomeApprovalsOpen !== undefined), true,
    'keyboard return restores focus to the original Staff entry');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await reviewerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await linked.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await unrelated.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const outboxAfter = Number((await admin.query('SELECT count(*)::integer AS n FROM portal_delivery_outbox WHERE agency_id=$1', [ids.agency])).rows[0].n);
  assert.equal(outboxAfter, outboxBefore, 'review and publication create no email/SMS delivery intents');
  assert.equal(fixture.providerCalls, 0);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  const proposalTraffic = events.filter(event => event.path === '/v1/approvals' || event.path === '/v1/approvals/' + approvalId || event.path === '/v1/approvals/' + approvalId + '/submit' || event.path === '/v1/approvals/' + approvalId + '/decision');
  assert.ok(proposalTraffic.some(event => event.method === 'GET' && event.path === '/v1/approvals/' + approvalId && event.status === 200));
  assert.ok(proposalTraffic.some(event => event.method === 'POST' && event.path === '/v1/approvals/' + approvalId + '/submit' && event.status === 200));
  assert.ok(proposalTraffic.some(event => event.method === 'POST' && event.path === '/v1/approvals/' + approvalId + '/decision' && event.status === 200));
  if (run.manifest) for (const [file, hash] of Object.entries(hashes)) assert.equal(hash, run.packed.get('dist/' + file), file);
  await writeFile(path.join(evidence, 'welcome-approval-dedicated-verified.json'), JSON.stringify({
    bundle, staffBundle: run.bundle, portalBundle: linked.portalBundle,
    staffHashes: hashes, portalHashes: linked.hashes, viewport: { width: 320, staff: true, portal: true },
    claimId, claimReference, approvalId, category: 'email_draft', status: 'approved', version: 4,
    author: actorId, independentReviewer: reviewer.principalId,
    reviewVersions: [1, 2, 3, 4], authorDecisionConflict: 409,
    linkedPortalBeforeAndPendingHidden: true, unlinkedPortal404AndOwnClaimPreserved: true,
    approvedLiteralSpanishAndEnglishInPortal: true, internalCta: '/#portal',
    portalResponseContainsNoQueueOrRecipientMetadata: true, externalServices: false,
    deliveryIntentsBefore: outboxBefore, deliveryIntentsAfter: outboxAfter,
    providerCalls: fixture.providerCalls, externalRequests: external.length,
    focusReturnedToStaffWelcomeEntry: true, lateCapabilityChecks, layoutsFit320: true,
  }, null, 2));
});
