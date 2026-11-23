import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { browserSavedCollection } from './browser-saved-collections.js';
import { dashboardPriorityViewScope } from './dashboard-priority-views.js';

const demoSource = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('saved collection buckets isolate agency, actor, and role scope', () => {
  const state = {};
  const admin = dashboardPriorityViewScope({ agencyId: 'agency-a', actor: 'actor-a', role: 'Admin' });
  const adjuster = dashboardPriorityViewScope({ agencyId: 'agency-a', actor: 'actor-a', role: 'Adjuster' });
  const otherAgency = dashboardPriorityViewScope({ agencyId: 'agency-b', actor: 'actor-a', role: 'Admin' });
  browserSavedCollection(state, admin, 'savedViews').push({ id: 'v1', name: 'Open' });
  assert.equal(browserSavedCollection(state, admin, 'savedViews').length, 1);
  assert.equal(browserSavedCollection(state, adjuster, 'savedViews').length, 0);
  assert.equal(browserSavedCollection(state, otherAgency, 'savedViews').length, 0);
});

test('legacy saved collections are adopted only when the caller permits demo fallback', () => {
  const state = { savedViews: [{ id: 'v1', name: 'Open' }] };
  const scope = dashboardPriorityViewScope({ agencyId: 'demo-agency', actor: 'local-demo-admin', role: 'Admin' });
  assert.deepEqual(browserSavedCollection(state, scope, 'savedViews', { legacy: true }), [{ id: 'v1', name: 'Open' }]);
  assert.deepEqual(browserSavedCollection({ savedViews: [{ id: 'v1', name: 'Open' }] }, dashboardPriorityViewScope({ agencyId: 'tenant-a', actor: 'actor-a', role: 'Admin' }), 'savedViews'), []);
});

test('reports, claim views, and data views have independent scoped buckets', () => {
  const state = {};
  const scope = dashboardPriorityViewScope({ agencyId: 'agency-a', actor: 'actor-a', role: 'Admin' });
  browserSavedCollection(state, scope, 'savedViews').push({ id: 'v', name: 'Claim view' });
  browserSavedCollection(state, scope, 'savedReports').push({ id: 'r', name: 'Report' });
  browserSavedCollection(state, scope, 'savedDataViews').push({ id: 'd', name: 'Table view' });
  assert.deepEqual(Object.keys(state.savedCollectionsByScope[scope]).sort(), ['savedDataViews', 'savedReports', 'savedViews']);
});

test('application routes all three saved collections through the current scoped bucket', () => {
  assert.match(demoSource, /function activeSavedCollection\(collection\)/);
  assert.match(demoSource, /savedCollectionsByScope: \{\}/);
  assert.match(demoSource, /const collectionFor = \(kind\)/);
  assert.match(demoSource, /activeSavedCollection\('savedReports'\)/);
  assert.match(demoSource, /activeSavedCollection\('savedViews'\)/);
  assert.match(demoSource, /activeSavedCollection\('savedDataViews'\)/);
});

test('saved collection create, update, apply, and delete handlers stay on the active bucket', () => {
  assert.match(demoSource, /const list = collectionFor\(config\.kind\)/);
  assert.match(demoSource, /const index = list\.findIndex\(\(item\) => item\.id === saved\.id\)/);
  assert.match(demoSource, /views\.unshift\(\{ id: makeId\('VIEW'/);
  assert.match(demoSource, /views\.unshift\(\{ id: makeId\('DV'/);
  assert.match(demoSource, /activeSavedCollection\('savedViews'\)\[Number\(savedViewButton\.dataset\.claimView\)\]/);
  assert.match(demoSource, /activeSavedCollection\('savedDataViews'\)\.find/);
  assert.match(demoSource, /if\(kind==='report'\)\{const list=activeSavedCollection\('savedReports'\)/);
});

test('saved collection reset clears scoped state through the existing demo reset key', () => {
  assert.match(demoSource, /savedCollectionsByScope: \{\}/);
  assert.match(demoSource, /const DEMO_STORAGE_KEYS = \[STORE_KEY,/);
  assert.match(demoSource, /clearDemoStateStorage\(storage, DEMO_STORAGE_KEYS\)/);
});
