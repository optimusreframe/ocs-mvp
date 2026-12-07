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
import { apiTestEvidenceDirectory } from './api-test-evidence.js';

const evidence = apiTestEvidenceDirectory(import.meta.url);
const rows = async (sql, args = []) => (await admin.query(sql, args)).rows;
const policySql = `SELECT agency_id AS "agencyId",role,capabilities,version,updated_by AS "updatedBy"
  FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2`;
const viewportAudit = async (page, filename) => {
  const measurement = await page.evaluate(() => {
    const viewportWidth = innerWidth;
    const elements = [...document.body.querySelectorAll('*')].map(node => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return {
        tag: node.tagName,
        className: typeof node.className === 'string' ? node.className : '',
        text: (node.textContent || '').trim().slice(0, 80),
        left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width),
        clientWidth: node.clientWidth, scrollWidth: node.scrollWidth,
        display: style.display, whiteSpace: style.whiteSpace, overflowX: style.overflowX,
        ancestors: (() => {
          const parents = [];
          for (let parent = node.parentElement; parent && parents.length < 5; parent = parent.parentElement) {
            const bounds = parent.getBoundingClientRect(), parentStyle = getComputedStyle(parent);
            parents.push({
              tag: parent.tagName,
              className: typeof parent.className === 'string' ? parent.className : '',
              id: parent.id,
              left: Math.round(bounds.left), right: Math.round(bounds.right), width: Math.round(bounds.width),
              clientWidth: parent.clientWidth, scrollWidth: parent.scrollWidth,
              display: parentStyle.display, minWidth: parentStyle.minWidth, maxWidth: parentStyle.maxWidth,
              gridTemplateColumns: parentStyle.gridTemplateColumns, boxSizing: parentStyle.boxSizing,
            });
          }
          return parents;
        })(),
      };
    }).filter(item => item.right > viewportWidth + 1 || item.left < -1)
      .sort((left, right) => right.right - left.right).slice(0, 12);
    return {
      viewportWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      outside: elements,
    };
  });
  await page.screenshot({ path: path.join(evidence, filename) });
  return measurement;
};
const measuredElement = locator => locator.evaluate(node => {
  const rect = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  return {
    tag: node.tagName,
    text: (node.textContent || '').trim().slice(0, 120),
    left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom),
    width: Math.round(rect.width), height: Math.round(rect.height),
    clientWidth: node.clientWidth, scrollWidth: node.scrollWidth,
    minWidth: style.minWidth, maxWidth: style.maxWidth, gridTemplateColumns: style.gridTemplateColumns,
    disabled: 'disabled' in node ? node.disabled : null,
    tabIndex: node.tabIndex,
    withinViewport: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
  };
});

test('Dedicated Staff role permissions revoke one task write, retain the live Adjuster read session, and restore the exact history version', { timeout: 300000 }, async t => {
  const { page, session, origin, fixture, events, hashes, bundle, errors, external, reserveReadWindow, loseWriteAcknowledgement } =
    await createStaffBrowserFixture(t, evidence, { useProductionRateLimit: true, locale: 'es-ES', timezoneId: 'America/New_York' });
  const upstream = `http://127.0.0.1:${fixture.app.server.address().port}`;
  const manager = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, role: 'agency_admin' });
  t.after(() => manager.close());

  const adminContext = await page.context().browser().newContext({ ignoreHTTPSErrors: true, locale: 'es-ES', timezoneId: 'America/New_York', viewport: { width: 320, height: 900 } });
  t.after(() => adminContext.close());
  await manager.installBrowserSession(adminContext);
  const rejectExternal = async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  };
  await adminContext.route('**/*', rejectExternal);
  const adminPage = await adminContext.newPage();
  adminPage.setDefaultTimeout(10000);
  adminPage.on('pageerror', error => errors.push(error.message));
  const confirmations = [];
  adminPage.on('dialog', async dialog => { confirmations.push(dialog.message()); await dialog.accept(); });

  // Create a second active synthetic Admin so the first Admin can lose access
  // while its original session and membership remain live.
  const demoterPrincipalId = randomUUID();
  const demoterMembershipId = randomUUID();
  await admin.query('INSERT INTO auth_principals(id) VALUES($1)', [demoterPrincipalId]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status) VALUES($1,$2,$3,'agency_admin','active')", [demoterMembershipId, ids.agency, demoterPrincipalId]);
  const demoter = await createPortalStaffCookieFixture({ admin, agencyId: ids.agency, upstream, publicOrigin: origin, principalId: demoterPrincipalId, role: 'agency_admin' });
  t.after(() => demoter.close());

  const required = ['clients.read', 'tasks.read', 'tasks.write'];
  const seeded = (await rows(policySql, [ids.agency, 'adjuster']))[0];
  assert.ok(seeded, 'A synthetic Adjuster capability row exists.');
  if (required.some(capability => !seeded.capabilities.includes(capability))) {
    const capabilities = [...new Set([...seeded.capabilities, ...required])];
    await admin.query('UPDATE agency_role_capabilities SET capabilities=$2,version=version+1,updated_at=clock_timestamp() WHERE agency_id=$1 AND role=\'adjuster\'', [ids.agency, capabilities]);
  }
  const effectiveInitialPolicy = (await rows(policySql, [ids.agency, 'adjuster']))[0];
  const assistantBefore = (await rows(policySql, [ids.agency, 'assistant']))[0];
  const foreignBefore = (await rows(`SELECT agency_id AS "agencyId",role,capabilities,version,updated_by AS "updatedBy"
    FROM agency_role_capabilities WHERE agency_id<>$1 AND role='adjuster' ORDER BY agency_id LIMIT 1`, [ids.agency]))[0];
  assert.ok(assistantBefore, 'A separate synthetic Assistant role is present.');
  assert.ok(foreignBefore, 'A separate agency has an independent Adjuster policy.');

  const clientId = randomUUID();
  const taskId = randomUUID();
  const clientName = `Synthetic Roles client ${randomUUID().slice(0, 8)}`;
  const taskTitle = `Synthetic reviewed task ${randomUUID().slice(0, 8)}`;
  await admin.query(`INSERT INTO clients(id,agency_id,display_name,status,created_by)
    VALUES($1,$2,$3,'active',$4)`, [clientId, ids.agency, clientName, session.principalId]);
  await admin.query(`INSERT INTO tasks(id,agency_id,client_id,title,status,priority,assignee_membership_id,created_by)
    VALUES($1,$2,$3,$4,'open','normal',$5,$6)`, [taskId, ids.agency, clientId, taskTitle, session.membershipId, session.principalId]);
  const clientFact = async () => (await rows('SELECT id,display_name AS "displayName",status,created_by AS "createdBy" FROM clients WHERE agency_id=$1 AND id=$2', [ids.agency, clientId]))[0];
  const taskFact = async () => (await rows('SELECT id,client_id AS "clientId",title,status,version,assignee_membership_id AS "assigneeMembershipId",created_by AS "createdBy" FROM tasks WHERE agency_id=$1 AND id=$2', [ids.agency, taskId]))[0];
  const currentPolicy = async () => (await rows(policySql, [ids.agency, 'adjuster']))[0];
  const policyHistory = async () => rows(`SELECT role,version,capabilities,changed_by AS "changedBy"
    FROM agency_role_capability_history WHERE agency_id=$1 AND role='adjuster' ORDER BY version`, [ids.agency]);
  const roleAudits = async role => rows(`SELECT actor_id AS "actorId",event_type AS "eventType",changes,result,request_id AS "requestId"
    FROM audit_events WHERE agency_id=$1 AND object_type='agency_role_capabilities' AND object_id=$1
      AND event_type='agency.role_capabilities.updated' AND changes->>'role'=$2 ORDER BY occurred_at,id`, [ids.agency, role]);
  const auditStart = (await roleAudits('adjuster')).length;

  const enContext = await page.context().browser().newContext({ ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'America/New_York', viewport: { width: 320, height: 900 } });
  t.after(() => enContext.close());
  await manager.installBrowserSession(enContext);
  await enContext.route('**/*', rejectExternal);
  const enPage = await enContext.newPage();
  enPage.setDefaultTimeout(10000);
  enPage.on('pageerror', error => errors.push(error.message));
  await enPage.goto(origin);
  const enLauncher = enPage.locator('[data-staff-role-capabilities-open]');
  await enLauncher.waitFor();
  assert.equal(await enLauncher.innerText(), 'Role permissions');
  assert.equal(await enPage.locator('[data-staff-access-policies-open]').innerText(), 'Access scope and visibility');
  await enLauncher.focus();
  await enLauncher.press('Enter');
  const enRoot = enPage.locator('[data-role-capabilities-state]');
  await enRoot.waitFor();
  await enRoot.locator('[data-role-capabilities-current-version]').waitFor();
  assert.equal(await enRoot.locator('[aria-label="Select an agency role"]').inputValue(), 'adjuster');
  assert.equal(await enRoot.locator('[aria-label="View tasks"]').isChecked(), true);
  assert.equal(await enRoot.getByRole('button', { name: 'Save permissions', exact: true }).count(), 1);
  assert.ok(await enPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The English role editor fits a 320px viewport.');
  const enViewport = await viewportAudit(enPage, 'role-permissions-en-320.png');
  assert.ok(enViewport.documentWidth <= enViewport.viewportWidth, JSON.stringify(enViewport));
  enViewport.roleEditor = await measuredElement(enRoot);
  enViewport.saveAction = await measuredElement(enRoot.getByRole('button', { name: 'Save permissions', exact: true }));
  const enBack = enPage.locator('[data-staff-role-capabilities-back]');
  await enBack.focus();
  await enBack.press('Enter');
  await enPage.waitForFunction(() => Boolean(document.querySelector('[data-staff-role-capabilities-open]')
    && document.activeElement === document.querySelector('[data-staff-role-capabilities-open]')));
  assert.ok(await enPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await enContext.close();

  await adminPage.goto(origin);
  const launcher = adminPage.locator('[data-staff-role-capabilities-open]');
  const accessLauncher = adminPage.locator('[data-staff-access-policies-open]');
  await launcher.waitFor();
  assert.equal(await launcher.innerText(), 'Roles y permisos');
  assert.equal(await accessLauncher.innerText(), 'Alcance y visibilidad');
  await launcher.focus();
  await launcher.press('Enter');
  const root = adminPage.locator('[data-role-capabilities-state]');
  await root.waitFor();
  const roleSelect = root.locator('[data-role-capabilities-role]');
  const write = root.locator('[data-role-capability="tasks.write"]');
  const read = root.locator('[data-role-capability="tasks.read"]');
  const waitVersion = version => adminPage.waitForFunction(expected => {
    const currentRoot = document.querySelector('[data-role-capabilities-state]');
    const summary = currentRoot?.querySelector('[data-role-capabilities-current-version]');
    return currentRoot?.dataset.roleCapabilitiesState === 'ready'
      && Number(summary?.dataset.roleCapabilitiesCurrentVersion) === expected;
  }, version);
  await roleSelect.waitFor();
  let current = await currentPolicy();
  await waitVersion(current.version);
  assert.equal(await roleSelect.inputValue(), 'adjuster');
  assert.equal(await read.isChecked(), true);
  assert.equal(await write.isChecked(), true);
  assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The Spanish role editor fits a 320px viewport.');
  const adminViewport = await viewportAudit(adminPage, 'role-permissions-es-320.png');
  assert.ok(adminViewport.documentWidth <= adminViewport.viewportWidth, JSON.stringify(adminViewport));
  adminViewport.roleEditor = await measuredElement(root);
  adminViewport.saveAction = await measuredElement(root.locator('[data-role-capability-save]'));
  const rolePatchRequests = [];
  const rolePath = '/v1/agency/role-capabilities/adjuster';
  await adminPage.route(origin + rolePath, async route => {
    const request = route.request();
    if (request.method() === 'PATCH') rolePatchRequests.push({ body: request.postDataJSON(), ifMatch: request.headers()['if-match'], idempotencyKey: request.headers()['idempotency-key'], status: null });
    return route.continue();
  });
  const patchResponse = () => adminPage.waitForResponse(response => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname === rolePath);
  const enter = async locator => { await locator.focus(); await locator.press('Enter'); };

  // A competing Admin advances the version after the role draft was reviewed.
  // The stale save must get 412, reload, and require a new review.
  await write.focus();
  await write.press('Space');
  assert.equal(await write.isChecked(), false);
  const competitorCapabilities = current.capabilities.includes('activity.read')
    ? current.capabilities.filter(capability => capability !== 'activity.read')
    : [...current.capabilities, 'activity.read'];
  const competition = await demoter.request(rolePath, {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': `"${current.version}"`, 'idempotency-key': randomUUID() },
    body: JSON.stringify({ capabilities: competitorCapabilities }),
  });
  assert.equal(competition.status, 200);
  const staleSave = patchResponse();
  await enter(root.locator('[data-role-capability-save]'));
  const staleResponse = await staleSave;
  assert.equal(staleResponse.status(), 412);
  const staleCurrent = await currentPolicy();
  assert.equal(staleCurrent.version, current.version + 1);
  await waitVersion(staleCurrent.version);
  assert.deepEqual([...(await currentPolicy()).capabilities].sort(), [...competitorCapabilities].sort());
  assert.equal(await write.isChecked(), true, 'The failed draft was discarded and the current server permission was reloaded.');
  assert.equal(await root.locator('[data-role-capability-save]').isDisabled(), true, 'A new selection is required after 412.');
  assert.match(await root.locator('[role="status"]').allInnerTexts().then(lines => lines.join('\n')), /cambió en el servidor|policy changed on the server/i);
  assert.deepEqual(rolePatchRequests.at(-1).body, { capabilities: current.capabilities.filter(capability => capability !== 'tasks.write') });
  assert.equal(rolePatchRequests.at(-1).ifMatch, `"${current.version}"`);

  // Stage the Adjuster's exact task transition for review, but do not commit it.
  await page.goto(origin);
  const taskInboxOpen = page.locator('[data-staff-inbox-open]');
  await taskInboxOpen.waitFor();
  await enter(taskInboxOpen);
  const inbox = page.locator('[data-staff-task-inbox]');
  await inbox.waitFor();
  const search = inbox.getByRole('searchbox', { name: 'Buscar tareas' });
  await search.fill(taskTitle);
  await search.press('Enter');
  const taskRow = page.locator(`[data-inbox-task-id="${taskId}"]`);
  await taskRow.waitFor();
  await enter(taskRow.locator(`[data-inbox-task-open="${taskId}"]`));
  await inbox.locator('[data-inbox-detail-title]').waitFor();
  await enter(inbox.getByRole('button', { name: 'Mover a En curso', exact: true }));
  const reviewPanel = inbox.locator('[data-task-command-panel]');
  await reviewPanel.waitFor();
  await reviewPanel.getByRole('button', { name: 'Confirmar cambio', exact: true }).waitFor();
  const reviewViewport = await viewportAudit(page, 'adjuster-command-review-320.png');
  assert.ok(reviewViewport.documentWidth <= reviewViewport.viewportWidth, JSON.stringify(reviewViewport));
  reviewViewport.taskEdit = await measuredElement(inbox.locator('.staff-task-edit'));
  reviewViewport.reviewAction = await measuredElement(reviewPanel.getByRole('button', { name: 'Confirmar cambio', exact: true }));
  const reviewedTaskSnapshot = await taskFact();
  assert.equal(reviewedTaskSnapshot.status, 'open');
  assert.equal(reviewedTaskSnapshot.version, 1);
  assert.equal(events.filter(event => event.method === 'PATCH' && event.path === `/v1/tasks/${taskId}`).length, 0);

  // The second, fresh review is the effective removal: only tasks.write changes.
  current = staleCurrent;
  await write.focus();
  await write.press('Space');
  assert.equal(await write.isChecked(), false);
  const mainSave = patchResponse();
  await enter(root.locator('[data-role-capability-save]'));
  assert.equal((await mainSave).status(), 200);
  const revoked = await currentPolicy();
  await waitVersion(revoked.version);
  assert.equal(revoked.version, current.version + 1);
  assert.deepEqual(revoked.capabilities, current.capabilities.filter(capability => capability !== 'tasks.write'));
  assert.ok(revoked.capabilities.includes('tasks.read'));
  assert.equal(await write.isChecked(), false);
  assert.match(confirmations.at(-1), /adjuster/i);
  assert.match(confirmations.at(-1), /tasks\.write/i);
  const revokeAudit = (await roleAudits('adjuster')).at(-1);
  assert.equal(revokeAudit.actorId, manager.principalId);
  assert.deepEqual(revokeAudit.changes, { role: 'adjuster', addedCapabilities: [], removedCapabilities: ['tasks.write'] });
  const revokedHistory = await policyHistory();
  assert.deepEqual(revokedHistory.find(item => item.version === revoked.version)?.capabilities, revoked.capabilities);

  // The old reviewed operation rechecks live capabilities, submits no PATCH,
  // and the same Adjuster cookie still reads the client and task.
  const taskPatchCountBefore = events.filter(event => event.method === 'PATCH' && event.path === `/v1/tasks/${taskId}`).length;
  const currentCaps = page.waitForResponse(response => response.request().method() === 'GET'
    && new URL(response.url()).pathname === '/v1/agency/my-capabilities');
  await enter(reviewPanel.getByRole('button', { name: 'Confirmar cambio', exact: true }));
  assert.equal((await currentCaps).status(), 200);
  await reviewPanel.getByRole('button', { name: 'Confirmar cambio', exact: true }).waitFor({ state: 'detached' });
  assert.equal(events.filter(event => event.method === 'PATCH' && event.path === `/v1/tasks/${taskId}`).length, taskPatchCountBefore,
    'A command reviewed before revocation was not dispatched from the active Adjuster session.');
  const adjustedCapsResponse = await session.request('/v1/agency/my-capabilities');
  assert.equal(adjustedCapsResponse.status, 200);
  const adjustedCaps = await adjustedCapsResponse.json();
  assert.equal(adjustedCaps.role, 'adjuster');
  assert.ok(adjustedCaps.capabilities.includes('tasks.read'));
  assert.ok(!adjustedCaps.capabilities.includes('tasks.write'));
  assert.equal((await session.request(`/v1/clients/${clientId}`)).status, 200);
  assert.equal((await session.request(`/v1/tasks/${taskId}`)).status, 200);
  assert.equal(await clientFact().then(item => item.id), clientId);
  assert.equal((await taskFact()).status, 'open');
  assert.equal((await taskFact()).version, 1);
  const deniedControl = await session.request(`/v1/tasks/${taskId}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': '"1"', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ status: 'in_progress' }),
  });
  assert.equal(deniedControl.status, 403);
  await page.reload();
  await page.locator('[data-staff-inbox-open]').waitFor();
  await enter(page.locator('[data-staff-inbox-open]'));
  await page.locator('[data-staff-task-inbox]').waitFor();
  const readOnlyInbox = page.locator('[data-staff-task-inbox]');
  const readOnlySearch = readOnlyInbox.getByRole('searchbox', { name: 'Buscar tareas' });
  await readOnlySearch.fill(taskTitle);
  await readOnlySearch.press('Enter');
  const readOnlyTaskRow = page.locator(`[data-inbox-task-id="${taskId}"]`);
  await readOnlyTaskRow.waitFor();
  await enter(readOnlyTaskRow.locator(`[data-inbox-task-open="${taskId}"]`));
  await readOnlyInbox.locator('[data-inbox-detail-title]').filter({ hasText: taskTitle }).waitFor();
  assert.equal(await readOnlyInbox.locator('.staff-task-edit').count(), 0);
  assert.equal(await readOnlyInbox.getByRole('button', { name: 'Mover a En curso', exact: true }).count(), 0);
  assert.equal(await readOnlyInbox.getByRole('button', { name: 'Nueva tarea', exact: true }).count(), 0);
  assert.ok((await readOnlyInbox.innerText()).includes(taskTitle));
  assert.ok(events.filter(event => event.membership === session.membershipId && event.session).length > 0);

  // Restore the exact history version using the dedicated editor.
  const historyButton = root.getByRole('button', { name: 'Ver historial', exact: true });
  await enter(historyButton);
  const baselineHistoryVersion = current.version;
  const baselineHistoryRow = root.locator(`[data-role-capability-history-version="${baselineHistoryVersion}"]`);
  await baselineHistoryRow.waitFor();
  const restoreResponse = version => adminPage.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `${rolePath}/history/${version}/restore`);
  const restoredPromise = restoreResponse(baselineHistoryVersion);
  await enter(root.locator(`[data-role-capability-history-restore="${baselineHistoryVersion}"]`));
  const restoredResponse = await restoredPromise;
  assert.equal(restoredResponse.status(), 200);
  const restored = await currentPolicy();
  await waitVersion(restored.version);
  assert.equal(restored.version, baselineHistoryVersion + 2);
  assert.deepEqual(restored.capabilities, current.capabilities);
  assert.equal(await write.isChecked(), true);
  const coreAudits = (await roleAudits('adjuster')).slice(auditStart).filter(row =>
    row.changes.addedCapabilities?.includes('tasks.write') || row.changes.removedCapabilities?.includes('tasks.write'));
  assert.equal(coreAudits.length, 2);
  assert.deepEqual(coreAudits.map(row => row.changes), [
    { role: 'adjuster', addedCapabilities: [], removedCapabilities: ['tasks.write'] },
    { role: 'adjuster', addedCapabilities: ['tasks.write'], removedCapabilities: [] },
  ]);
  assert.ok(coreAudits.every(row => row.actorId === manager.principalId));
  assert.ok((await policyHistory()).some(item => item.version === baselineHistoryVersion
    && JSON.stringify(item.capabilities) === JSON.stringify(current.capabilities)));
  assert.deepEqual(await clientFact(), { id: clientId, displayName: clientName, status: 'active', createdBy: session.principalId });

  // The original Adjuster browser session has the restored write grant and can
  // perform exactly the reviewed action now.
  await reserveReadWindow(45);
  await page.reload();
  await enter(page.locator('[data-staff-inbox-open]'));
  const restoredInbox = page.locator('[data-staff-task-inbox]');
  await restoredInbox.waitFor();
  const restoredSearch = restoredInbox.getByRole('searchbox', { name: 'Buscar tareas' });
  await restoredSearch.fill(taskTitle);
  await restoredSearch.press('Enter');
  const restoredTaskRow = page.locator(`[data-inbox-task-id="${taskId}"]`);
  await restoredTaskRow.waitFor();
  await enter(restoredTaskRow.locator(`[data-inbox-task-open="${taskId}"]`));
  await restoredInbox.locator('[data-inbox-detail-title]').filter({ hasText: taskTitle }).waitFor();
  await restoredInbox.getByRole('button', { name: 'Mover a En curso', exact: true }).waitFor();
  const restoredViewport = await viewportAudit(page, 'adjuster-task-writable-320.png');
  assert.ok(restoredViewport.documentWidth <= restoredViewport.viewportWidth, JSON.stringify(restoredViewport));
  const restoredAction = restoredInbox.getByRole('button', { name: 'Mover a En curso', exact: true });
  assert.equal(await restoredAction.count(), 1);
  assert.equal(await restoredAction.isVisible(), true);
  restoredViewport.taskEdit = await measuredElement(restoredInbox.locator('.staff-task-edit'));
  await restoredAction.scrollIntoViewIfNeeded();
  restoredViewport.writeAction = await measuredElement(restoredAction);
  assert.equal(restoredViewport.writeAction.withinViewport, true, 'The restored task action can be brought into the 320px viewport for keyboard use.');
  assert.equal(restoredViewport.writeAction.disabled, false);
  await page.screenshot({ path: path.join(evidence, 'adjuster-task-action-320.png') });
  await enter(restoredInbox.getByRole('button', { name: 'Mover a En curso', exact: true }));
  const successfulCommand = restoredInbox.locator('[data-task-command-panel]').getByRole('button', { name: 'Confirmar cambio', exact: true });
  await successfulCommand.waitFor();
  const taskWrite = page.waitForResponse(response => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname === `/v1/tasks/${taskId}`);
  await enter(successfulCommand);
  assert.equal((await taskWrite).status(), 200);
  assert.equal((await taskFact()).status, 'in_progress');
  assert.equal((await taskFact()).version, 2);
  const taskAudit = await rows("SELECT event_type AS \"eventType\",actor_id AS \"actorId\",changes FROM audit_events WHERE agency_id=$1 AND object_type='task' AND object_id=$2 ORDER BY occurred_at,id", [ids.agency, taskId]);
  assert.equal(taskAudit.length, 1);
  assert.equal(taskAudit[0].eventType, 'task.updated');
  assert.equal(taskAudit[0].actorId, session.principalId);

  // An uncertain acknowledgement is reconciled by current policy and history,
  // with one PATCH only and an explicit operator review acknowledgement.
  await reserveReadWindow(45);
  current = await currentPolicy();
  assert.equal(current.version, restored.version);
  const activity = root.locator('[data-role-capability="activity.read"]');
  const activityWasChecked = await activity.isChecked();
  await activity.focus();
  await activity.press('Space');
  const patchOffset = rolePatchRequests.length;
  const roleAuditOffset = (await roleAudits('adjuster')).length;
  const lostAck = loseWriteAcknowledgement(rolePath, 'PATCH');
  const lostResponse = adminPage.waitForResponse(response => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname === rolePath && response.status() === 502);
  await enter(root.locator('[data-role-capability-save]'));
  const committedAck = await lostAck;
  assert.equal(committedAck.statusCode, 200);
  assert.equal((await lostResponse).status(), 502);
  const uncertain = await currentPolicy();
  assert.equal(uncertain.version, current.version + 1);
  assert.equal(uncertain.capabilities.includes('activity.read'), !activityWasChecked);
  await waitVersion(uncertain.version);
  const uncertainNote = root.locator('[data-role-capability-uncertain]');
  await uncertainNote.waitFor();
  assert.match(await uncertainNote.innerText(), /no se atribuye el cambio/i);
  const uncertainReview = root.locator('[data-role-capability-uncertain-review]');
  await uncertainReview.waitFor();
  await adminPage.waitForFunction(() => document.activeElement === document.querySelector('[data-role-capability-uncertain-review]'));
  assert.equal(await uncertainReview.getAttribute('aria-describedby'), await uncertainNote.getAttribute('id'));
  assert.equal(rolePatchRequests.length, patchOffset + 1);
  assert.deepEqual((await roleAudits('adjuster')).slice(roleAuditOffset).map(row => row.changes), [
    { role: 'adjuster', addedCapabilities: activityWasChecked ? [] : ['activity.read'], removedCapabilities: activityWasChecked ? ['activity.read'] : [] },
  ]);
  assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The uncertain acknowledgement fits a 320px viewport.');
  await adminPage.screenshot({ path: path.join(evidence, 'role-permissions-uncertain-es-320.png') });
  await enter(uncertainReview);
  assert.equal(await root.locator('[data-role-capability-uncertain]').count(), 0);
  assert.equal(rolePatchRequests.length, patchOffset + 1, 'Acknowledging the reread does not replay the uncertain update.');
  await waitVersion(uncertain.version);

  // Restore the exact pre-uncertain snapshot to leave the active Adjuster with
  // the reviewed task permissions and the same other capability values.
  const currentHistoryRow = root.locator(`[data-role-capability-history-version="${baselineHistoryVersion}"]`);
  await currentHistoryRow.waitFor();
  const cleanupRestore = restoreResponse(baselineHistoryVersion);
  await enter(root.locator(`[data-role-capability-history-restore="${baselineHistoryVersion}"]`));
  assert.equal((await cleanupRestore).status(), 200);
  const cleaned = await currentPolicy();
  await waitVersion(cleaned.version);
  assert.deepEqual(cleaned.capabilities, current.capabilities);

  // A second Admin demotes this Admin membership while the original session is
  // still active. The next editor read retires the view and creates no PATCH.
  const managerMembership = await demoter.request(`/v1/agency/members/${manager.membershipId}`);
  assert.equal(managerMembership.status, 200);
  const managerMember = await managerMembership.json();
  assert.equal(managerMember.role, 'agency_admin');
  const demotion = await demoter.request(`/v1/agency/members/${manager.membershipId}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': `"${managerMember.version}"`, 'idempotency-key': randomUUID() },
    body: JSON.stringify({ role: 'adjuster' }),
  });
  assert.equal(demotion.status, 200);
  const membershipAfter = await demotion.json();
  assert.equal(membershipAfter.role, 'adjuster');
  assert.equal(membershipAfter.status, 'active');
  const roleWritesBeforeAuthorityLoss = rolePatchRequests.length;
  await enter(root.locator('[data-role-capabilities-refresh]'));
  await adminPage.locator('[data-staff-agency-profile]').waitFor();
  await adminPage.waitForFunction(() => !document.querySelector('[data-staff-role-capabilities-host]')
    && !document.querySelector('[data-staff-role-capabilities-open]')
    && !document.querySelector('[data-staff-access-policies-open]'));
  assert.equal(rolePatchRequests.length, roleWritesBeforeAuthorityLoss);
  const managerCapabilitiesResponse = await manager.request('/v1/agency/my-capabilities');
  assert.equal(managerCapabilitiesResponse.status, 200, 'The Admin session remains authenticated after losing the Admin role.');
  const managerCapabilities = await managerCapabilitiesResponse.json();
  assert.equal(managerCapabilities.role, 'adjuster');
  assert.equal(manager.membershipId, managerMember.id);
  const managerDb = (await rows('SELECT role,status,version FROM memberships WHERE agency_id=$1 AND id=$2', [ids.agency, manager.membershipId]))[0];
  assert.equal(managerDb.role, 'adjuster');
  assert.equal(managerDb.status, 'active');

  assert.deepEqual((await rows(policySql, [ids.agency, 'assistant']))[0], assistantBefore);
  assert.deepEqual((await rows(`SELECT agency_id AS "agencyId",role,capabilities,version,updated_by AS "updatedBy"
    FROM agency_role_capabilities WHERE agency_id=$1 AND role='adjuster'`, [foreignBefore.agencyId]))[0], foreignBefore);
  assert.deepEqual(await taskFact(), { id: taskId, clientId, title: taskTitle, status: 'in_progress', version: 2, assigneeMembershipId: session.membershipId, createdBy: session.principalId });
  assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const completedViewport = await viewportAudit(page, 'adjuster-task-completed-320.png');
  assert.ok(completedViewport.documentWidth <= completedViewport.viewportWidth, JSON.stringify(completedViewport));
  completedViewport.taskEdit = await measuredElement(page.locator('[data-staff-task-inbox] .staff-task-edit'));
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);

  await writeFile(path.join(evidence, 'role-capabilities-verified.json'), JSON.stringify({
    bundle, hashes, viewport: 320, timezoneId: 'America/New_York', agencyId: ids.agency,
    viewportChecks: { adminEs320: adminViewport, adminEn320: enViewport, commandReview320: reviewViewport, writableTask320: restoredViewport, completedTask320: completedViewport },
    taskId, clientId, adjusterPrincipalId: session.principalId, adjusterMembershipId: session.membershipId,
    managerPrincipalId: manager.principalId, managerMembershipId: manager.membershipId,
    demoterPrincipalId, demoterMembershipId, menuEs: 'Roles y permisos', menuEn: 'Role permissions',
    accessScopeEs: 'Alcance y visibilidad', accessScopeEn: 'Access scope and visibility',
    keyboardBackFocusEn: true, taskReviewedBeforeRevocation: true, staleTaskDispatchesAfterRevocation: 0,
    taskReadPreserved: true, clientReadPreserved: true, serverWriteDeniedStatus: deniedControl.status,
    versionSequence: { initial: effectiveInitialPolicy.version, after412: staleCurrent.version, afterRevoke: revoked.version, afterRestore: restored.version, uncertain: uncertain.version, cleanupRestore: cleaned.version },
    coreAuditChanges: coreAudits.map(row => row.changes), uncertainNeutralRead: true,
    uncertainPatchCount: rolePatchRequests.length, unchangedAssistant: true, unchangedForeignAgency: true,
    adminMembershipDemotedWhileSessionActive: managerDb.role === 'adjuster', editorRetiredAfterAuthorityLoss: roleWritesBeforeAuthorityLoss === rolePatchRequests.length,
    taskAudit: taskAudit.map(row => ({ eventType: row.eventType, actorId: row.actorId, changes: row.changes })),
    browserEvents: events.length, browserWrites: events.filter(event => event.method !== 'GET').map(event => ({ path: event.path, status: event.status, membership: event.membership })),
    pageErrors: errors, externalOrigins: external,
  }, null, 2));
});
