import './family-dedicated-test-database.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { admin } from './staff-shared-view-api-fixture.js';
import { portalPostgresIds as ids } from './portal-production-postgres-fixture.js';
import { createPortalStaffCookieFixture } from './portal-staff-cookie-fixture.js';
import { createStaffBrowserFixture } from './staff-dedicated-browser-fixture.js';
import { apiTestEvidenceDirectory } from './api-test-evidence.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const memberPath = target => '/v1/agency/members/' + target;
const intentPath = target => memberPath(target) + '/update-intent';

test('Dedicated Staff Team reviews a member suspension, recovers its lost acknowledgement by GET and revokes only that cookie', async t => {
  const run = await createStaffBrowserFixture(t, evidence, { useProductionRateLimit: true, locale: 'es-ES' });
  const { page, session: adjuster, origin, fixture, events, errors, external, bundle, hashes, holdRead } = run;
  const upstream = 'http://127.0.0.1:' + fixture.app.server.address().port;
  const manager = await createPortalStaffCookieFixture({
    admin, agencyId: ids.agency, upstream, publicOrigin: origin, role: 'agency_admin',
  });
  const colleague = await createPortalStaffCookieFixture({
    admin, agencyId: ids.agency, upstream, publicOrigin: origin, role: 'assistant',
  });
  t.after(async () => { await Promise.allSettled([manager.close(), colleague.close()]); });

  const browser = page.context().browser();
  const adjusterContext = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'es-ES', viewport: { width: 320, height: 900 } });
  const colleagueContext = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'es-ES', viewport: { width: 320, height: 900 } });
  t.after(async () => { await Promise.allSettled([adjusterContext.close(), colleagueContext.close()]); });
  await adjuster.installBrowserSession(adjusterContext);
  await colleague.installBrowserSession(colleagueContext);

  const extraErrors = [], extraExternal = [];
  for (const context of [adjusterContext, colleagueContext]) {
    context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      extraExternal.push(url.origin);
      return route.abort();
    });
  }
  const adjusterPage = await adjusterContext.newPage();
  const colleaguePage = await colleagueContext.newPage();
  for (const extraPage of [adjusterPage, colleaguePage]) extraPage.on('pageerror', error => extraErrors.push(error.message));
  await manager.installBrowserSession(page.context());

  await Promise.all([page.goto(origin), adjusterPage.goto(origin), colleaguePage.goto(origin)]);
  await page.locator('[data-staff-team-open]').waitFor();
  await adjusterPage.locator('[data-staff-portfolio-open]').waitFor();
  await colleaguePage.locator('[data-staff-portfolio-open]').waitFor();

  const targetMembershipId = adjuster.membershipId;
  const before = (await admin.query(
    'SELECT id,display_label,role,status,version FROM memberships WHERE agency_id=$1 AND id=$2',
    [ids.agency, targetMembershipId],
  )).rows[0];
  assert.ok(before);
  assert.equal(before.role, 'adjuster');
  assert.equal(before.status, 'active');
  assert.equal(before.version, 1);
  assert.equal((await adjuster.sdk.readCapabilitiesSnapshot()).role, 'adjuster');
  assert.equal((await colleague.sdk.readCapabilitiesSnapshot()).role, 'assistant');

  const auditBefore = Number((await admin.query(
    "SELECT count(*)::integer AS n FROM audit_events WHERE agency_id=$1 AND object_type='agency_membership' AND object_id=$2 AND event_type='agency.membership.updated'",
    [ids.agency, targetMembershipId],
  )).rows[0].n);
  const historyBefore = Number((await admin.query(
    'SELECT count(*)::integer AS n FROM agency_membership_history WHERE agency_id=$1 AND membership_id=$2',
    [ids.agency, targetMembershipId],
  )).rows[0].n);

  const teamEntry = page.locator('[data-staff-team-open]');
  await teamEntry.focus();
  await page.keyboard.press('Enter');
  const team = page.locator('[data-staff-team]');
  const editTarget = team.locator('[data-team-control="member:edit:' + targetMembershipId + '"]');
  await editTarget.waitFor();
  const targetRow = editTarget.locator('xpath=../..');
  assert.match(await targetRow.locator('p').innerText(), /Ajustador\s*·\s*Activo\s*·\s*v1/);
  await page.screenshot({ path: path.join(evidence, 'team-before-suspension-320.png'), fullPage: true });
  const beforeLayout = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    focused: Boolean(document.activeElement),
  }));
  assert.equal(beforeLayout.viewport, 320);
  assert.equal(beforeLayout.document, 320);

  await editTarget.focus();
  await page.keyboard.press('Enter');
  const statusField = team.locator('[data-team-control="field:status"]');
  await statusField.waitFor();
  assert.equal(await statusField.inputValue(), 'active');
  await statusField.selectOption('suspended');
  const reviewControl = team.locator('[data-team-control="review"]');
  await reviewControl.focus();
  await page.keyboard.press('Enter');
  const review = team.locator('section.staff-client-directory-form');
  await review.waitFor();
  assert.match(await review.innerText(), /Editar membresía/);
  assert.match(await review.innerText(), /Suspendido/);

  const lostAck = run.loseWriteAcknowledgement(memberPath(targetMembershipId), 'PATCH');
  const confirmControl = team.locator('[data-team-control="confirm"]');
  await confirmControl.focus();
  await page.keyboard.press('Enter');
  const committedAck = await lostAck;
  assert.equal(committedAck.statusCode, 200, 'the server committed before the test gateway dropped the acknowledgement');
  await team.getByText('El resultado no está confirmado. Reintenta la misma operación revisada sin cambiar los campos.', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(evidence, 'team-suspension-ack-lost-320.png'), fullPage: true });

  const committed = (await admin.query(
    'SELECT id,display_label,role,status,version FROM memberships WHERE agency_id=$1 AND id=$2',
    [ids.agency, targetMembershipId],
  )).rows[0];
  assert.deepEqual(committed, { ...before, status: 'suspended', version: before.version + 1 });
  const auditAfterCommit = (await admin.query(
    "SELECT actor_id AS \"actorId\" FROM audit_events WHERE agency_id=$1 AND object_type='agency_membership' AND object_id=$2 AND event_type='agency.membership.updated' ORDER BY occurred_at,id",
    [ids.agency, targetMembershipId],
  )).rows;
  assert.equal(auditAfterCommit.length, auditBefore + 1);
  assert.equal(auditAfterCommit.at(-1).actorId, manager.principalId);
  assert.equal(Number((await admin.query(
    'SELECT count(*)::integer AS n FROM agency_membership_history WHERE agency_id=$1 AND membership_id=$2',
    [ids.agency, targetMembershipId],
  )).rows[0].n), historyBefore + 1);

  let targetDeniedStatus = 0;
  await assert.rejects(adjuster.sdk.readCapabilitiesSnapshot(), error => {
    targetDeniedStatus = error.status;
    return [401, 403].includes(error.status);
  });
  const oldCookieAgencies = await adjuster.request('/v1/auth/agencies?limit=100');
  assert.equal(oldCookieAgencies.status, 200);
  const oldCookieAgencyPage = await oldCookieAgencies.json();
  assert.equal(oldCookieAgencyPage.items.some(item => item.membershipId === targetMembershipId), false);
  assert.equal((await colleague.sdk.readCapabilitiesSnapshot()).role, 'assistant');
  await adjusterPage.reload();
  await adjusterPage.getByText('Tu cuenta no tiene una agencia asignada.', { exact: true }).waitFor();
  assert.equal(await adjusterPage.locator('[data-staff-portfolio-open]').count(), 0);
  await colleaguePage.reload();
  await colleaguePage.locator('[data-staff-portfolio-open]').waitFor();
  assert.equal(await colleaguePage.locator('[data-staff-team-open]').count(), 0);
  await page.screenshot({ path: path.join(evidence, 'team-suspended-member-cookie-retired-320.png'), fullPage: true });

  const marker = await page.evaluate(() => Object.entries(sessionStorage)
    .filter(([key]) => key.startsWith('ocs.membership-update.v1:'))
    .map(([, value]) => JSON.parse(value)));
  assert.equal(marker.length, 1);
  assert.equal(marker[0].membershipId, targetMembershipId);
  assert.equal(marker[0].version, before.version);
  assert.equal(Object.hasOwn(marker[0], 'fields'), false);

  await page.reload();
  await page.locator('[data-staff-team-open]').waitFor();
  const reopenedTeamEntry = page.locator('[data-staff-team-open]');
  await reopenedTeamEntry.focus();
  await page.keyboard.press('Enter');
  const recovery = page.locator('[data-staff-team] [data-team-control="recovery:lookup"]');
  await recovery.waitFor();
  const patchCountBeforeRecovery = events.filter(event => event.method === 'PATCH' && event.path === memberPath(targetMembershipId)).length;
  assert.equal(patchCountBeforeRecovery, 1);
  await page.screenshot({ path: path.join(evidence, 'team-suspension-recovery-prompt-320.png'), fullPage: true });
  await recovery.focus();
  await page.keyboard.press('Enter');
  await team.getByText('Resultado guardado verificado. Se consultaron de nuevo los datos actuales del equipo.', { exact: true }).waitFor();
  const recoveredEdit = team.locator('[data-team-control="member:edit:' + targetMembershipId + '"]');
  await recoveredEdit.waitFor();
  const recoveredRow = recoveredEdit.locator('xpath=../..');
  assert.match(await recoveredRow.locator('p').innerText(), /Ajustador\s*·\s*Suspendido\s*·\s*v2/);
  const focusedControl = await page.evaluate(() => document.activeElement?.getAttribute('data-team-control') ?? null);
  assert.equal(focusedControl, 'member:edit:' + targetMembershipId, 'GET recovery returns keyboard focus to the affected membership action');
  const finalLayout = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  assert.deepEqual(finalLayout, { viewport: 320, document: 320 });
  await page.screenshot({ path: path.join(evidence, 'team-suspension-recovered-320.png'), fullPage: true });

  const updateEvents = events.filter(event => event.path === memberPath(targetMembershipId) && event.method === 'PATCH');
  assert.equal(updateEvents.length, 1, 'GET recovery must not replay the PATCH');
  assert.equal(updateEvents[0].status, 200);
  assert.equal(updateEvents[0].lostAcknowledgement, true);
  const recoveryGets = events.filter(event => event.path === intentPath(targetMembershipId) && event.method === 'GET');
  assert.equal(recoveryGets.length, 1);
  assert.equal(recoveryGets[0].status, 200);
  assert.ok(events.some(event => event.path === memberPath(targetMembershipId) && event.method === 'GET' && event.status === 200));
  assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('ocs.membership-update.v1:')).length), 0);
  assert.equal(Number((await admin.query(
    "SELECT count(*)::integer AS n FROM audit_events WHERE agency_id=$1 AND object_type='agency_membership' AND object_id=$2 AND event_type='agency.membership.updated'",
    [ids.agency, targetMembershipId],
  )).rows[0].n), auditBefore + 1);
  assert.equal((await admin.query(
    'SELECT status,version FROM memberships WHERE agency_id=$1 AND id=$2',
    [ids.agency, colleague.membershipId],
  )).rows[0].status, 'active');

  const oldTeamRoot = await team.elementHandle();
  const heldMemberPage = holdRead('/v1/agency/members');
  const oldMemberListResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/v1/agency/members' && response.status() === 200);
  const postflightCapabilityResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/v1/agency/my-capabilities' && [401, 403].includes(response.status());
  });
  const refresh = team.locator('[data-team-control="refresh"]');
  await refresh.focus();
  await page.keyboard.press('Enter');
  assert.equal(await heldMemberPage.received, 200);
  await manager.revoke();
  heldMemberPage.release();
  assert.equal((await oldMemberListResponse).status(), 200);
  const rejectedCapabilityResponse = await postflightCapabilityResponse;
  assert.ok([401, 403].includes(rejectedCapabilityResponse.status()));
  const heldMemberListEvent = events.filter(event => event.method === 'GET' && event.path === '/v1/agency/members').at(-1);
  assert.equal(heldMemberListEvent?.status, 200, 'the held membership list really returned 200 after authority was revoked');
  const heldMemberListIndex = events.indexOf(heldMemberListEvent);
  const authorityRecheckEvent = events.find((event, index) => index > heldMemberListIndex && event.method === 'GET' && event.path === '/v1/agency/my-capabilities' && [401, 403].includes(event.status));
  assert.ok(authorityRecheckEvent, 'the post-read capability check must reject the retained list response');
  await page.getByText('Inicia sesión con la cuenta de tu organización.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-staff-team-open]').count(), 0);
  assert.equal(await page.locator('[data-team-control^="member:edit:"]').count(), 0);
  assert.equal(await oldTeamRoot.evaluate(node => node.isConnected), false);
  assert.equal(await oldTeamRoot.evaluate(node => node.textContent), '');
  assert.doesNotMatch(await page.locator('body').innerText(), new RegExp(targetMembershipId.slice(0, 8)));
  await page.screenshot({ path: path.join(evidence, 'team-stale-held-list-cleared-320.png'), fullPage: true });
  assert.equal((await colleague.sdk.readCapabilitiesSnapshot()).role, 'assistant');
  await colleaguePage.reload();
  await colleaguePage.locator('[data-staff-portfolio-open]').waitFor();

  assert.equal(bundle, process.env.OCS_NATIVE_STAFF_BUNDLE_ID);
  assert.ok(Object.keys(hashes).includes('index.html'));
  assert.equal(fixture.providerCalls, 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(extraErrors, []);
  assert.deepEqual(external, []);
  assert.deepEqual(extraExternal, []);
  const facts = {
    bundle,
    bundleAssetsServed: Object.keys(hashes).length,
    actualHttpPostgresChromium: true,
    syntheticOnly: true,
    productionEvidence: false,
    target: { membershipId: targetMembershipId, principalId: adjuster.principalId, priorCookie: true, before, after: committed },
    administrator: { membershipId: manager.membershipId, principalId: manager.principalId, reviewedVersion: before.version },
    colleague: { membershipId: colleague.membershipId, role: 'assistant', activeAfterSuspension: true },
    committedAcknowledgementDropped: committedAck.statusCode === 200,
    recovery: {
      resultByGet: recoveryGets[0].status === 200,
      patchCount: updateEvents.length,
      intentGetCount: recoveryGets.length,
      currentMemberGet: true,
      markerRetired: true,
    },
    auditRowsAdded: auditAfterCommit.length - auditBefore,
    historyRowsAdded: 1,
    targetCookieCapabilityStatusAfterSuspension: targetDeniedStatus,
    targetCookieNoLongerListsMembership: true,
    heldMemberList: {
      responseStatus: heldMemberListEvent.status,
      authorityRecheckStatus: authorityRecheckEvent.status,
      revokedAdminCookieRevalidated: true,
      oldTeamRootDetachedAndCleared: true,
      targetDataAbsentAfterRelease: true,
      memberControlsAfterRelease: 0,
    },
    keyboardReturnFocus: focusedControl,
    layouts: { beforeLayout, finalLayout },
    screenshots: [
      'team-before-suspension-320.png',
      'team-suspension-ack-lost-320.png',
      'team-suspended-member-cookie-retired-320.png',
      'team-suspension-recovery-prompt-320.png',
      'team-suspension-recovered-320.png',
      'team-stale-held-list-cleared-320.png',
    ],
    providerCalls: fixture.providerCalls,
    browserErrors: errors,
    extraBrowserErrors: extraErrors,
    externalRequests: [...external, ...extraExternal],
    patchAndRecoveryRequests: events.filter(event => event.path === memberPath(targetMembershipId) || event.path === intentPath(targetMembershipId)),
  };
  await writeFile(path.join(evidence, 'team-membership-suspension-facts.json'), JSON.stringify(facts, null, 2));
});
