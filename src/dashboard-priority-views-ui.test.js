import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const css = await readFile(new URL('./full-demo.css', import.meta.url), 'utf8');
const storage = await readFile(new URL('./dashboard-priority-views.js', import.meta.url), 'utf8');

test('dashboard priority saved views expose localized, accessible controls for select, save, delete and reset', () => {
  const render = demo.slice(demo.indexOf('function renderLocalDashboardPriorityInbox('), demo.indexOf('\nasync function loadLocalDashboardPriorities(', demo.indexOf('function renderLocalDashboardPriorityInbox(')));
  for (const control of ['dashboardPriorityViewSelect', 'dashboardPriorityViewName', 'dashboardPriorityViewSave', 'dashboardPriorityViewDelete', 'dashboardPriorityViewReset', 'dashboardPriorityViewStatus']) {
    assert.ok(render.includes(control), `Dashboard is missing ${control}`);
  }
  assert.match(render, /Las vistas se guardan en este navegador/);
  assert.match(render, /Views are saved in this browser/);
  assert.match(render, /aria-live/);
  assert.match(render, /aria-invalid/);
  assert.doesNotMatch(render, /localDashboardPriorityViewState\.name=selectedView\.name/, 'rerenders preserve a pending rename while a view is selected');
  assert.match(css, /\.local-dashboard-priority-saved-views\{display:grid/);
});

test('dashboard saved view controls apply server-side filters and confirm deletion before removing a view', () => {
  const handlerStart = demo.indexOf("const saveButton=event.target.closest?.('#dashboard [data-dashboard-priority-view-save]')");
  const handlerEnd = demo.indexOf("document.addEventListener('click',event=>{if(!import.meta.env.DEV)return;const button=event.target.closest?.('#reports", handlerStart);
  const handler = demo.slice(handlerStart, handlerEnd);
  assert.match(handler, /saveDashboardPriorityView\(/);
  assert.match(handler, /deleteDashboardPriorityView\(/);
  assert.match(handler, /window\.confirm\(/);
  assert.match(handler, /DEFAULT_DASHBOARD_PRIORITY_FILTERS/);
  assert.match(handler, /void loadLocalDashboardPriorities\(\)/);
  const render = demo.slice(demo.indexOf('function renderLocalDashboardPriorityInbox('), demo.indexOf('\nasync function loadLocalDashboardPriorities(', demo.indexOf('function renderLocalDashboardPriorityInbox(')));
  assert.match(render, /if\(chosen\)localDashboardPriorityFilters=\{\.\.\.chosen\.filters\}/);
  assert.match(render, /viewSelect\.addEventListener\('change'/);
});

test('dashboard saved views isolate preferences by agency, actor and role and persist filter fields only', () => {
  assert.match(demo, /workspacePreferenceScopeForSession\(staffAuthSession\.snapshot,\{actor:localApiDemoActor\(\),role:state\.roleDemo,agencyId:DEMO_AGENCY_ID\}\)/);
  assert.match(storage, /return JSON\.stringify\(\[agencyId, actor, role\]\)/);
  assert.match(storage, /filters, updatedAt/);
  assert.doesNotMatch(storage, /claimId|claimNumber|clientName|taskTitle/);
});
