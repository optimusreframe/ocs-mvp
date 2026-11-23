import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dashboardPriorityViewScope,
  deleteDashboardPriorityView,
  readDashboardPriorityViews,
  saveDashboardPriorityView,
} from './dashboard-priority-views.js';

function createStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    values,
  };
}

const scope = dashboardPriorityViewScope({ actor: 'staff-demo-a', role: 'Adjuster', agencyId: 'agency-demo-a' });

test('dashboard priority views save and restore only bounded filter preferences', () => {
  const storage = createStorage();
  const saved = saveDashboardPriorityView(storage, scope, {
    name: 'Overdue high urgency',
    filters: { reason: 'overdue', priority: 'high', assignee: 'member-demo-7', sort: 'urgency_desc' },
  }, { now: () => 100, idFactory: () => 'view-1' });

  assert.equal(saved.ok, true);
  assert.deepEqual(readDashboardPriorityViews(storage, scope), [{
    id: 'view-1',
    name: 'Overdue high urgency',
    filters: { reason: 'overdue', priority: 'high', assignee: 'member-demo-7', sort: 'urgency_desc' },
    updatedAt: 100,
  }]);
  assert.doesNotMatch(JSON.stringify([...storage.values.values()]), /clientName|claimId|taskTitle|customer/i);
});

test('dashboard priority views update by selected id and reject duplicate names and malformed filters', () => {
  const storage = createStorage();
  const first = saveDashboardPriorityView(storage, scope, { id: '', name: 'Today', filters: {} }, { idFactory: () => 'view-1' });
  assert.equal(first.ok, true);

  const updated = saveDashboardPriorityView(storage, scope, {
    id: 'view-1', name: 'Due today', filters: { reason: 'due_today', priority: 'all', assignee: 'all', sort: 'due_asc' },
  }, { now: () => 200 });
  assert.equal(updated.ok, true);
  assert.equal(updated.items.length, 1);
  assert.equal(updated.view.name, 'Due today');
  assert.equal(updated.view.updatedAt, 200);

  const duplicate = saveDashboardPriorityView(storage, scope, { name: 'due TODAY', filters: {} }, { idFactory: () => 'view-2' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'duplicate_name');
  const invalid = saveDashboardPriorityView(storage, scope, { name: 'Unsafe', filters: { reason: 'arbitrary', priority: 'high', assignee: 'all', sort: 'due_asc' } });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid_filters');
});

test('dashboard priority views require a name, bounded scope and valid assignee filter', () => {
  const storage = createStorage();
  assert.equal(saveDashboardPriorityView(storage, '', { name: 'Named', filters: {} }).reason, 'invalid_scope');
  assert.equal(saveDashboardPriorityView(storage, scope, { name: '  ', filters: {} }).reason, 'invalid_name');
  assert.equal(saveDashboardPriorityView(storage, scope, { name: 'Bad field', filters: { assignee: 'x'.repeat(129) } }).reason, 'invalid_filters');
  assert.deepEqual(dashboardPriorityViewScope({ actor: '', role: 'Admin', agencyId: 'agency' }), '');
});

test('dashboard priority views are isolated per actor, role and agency', () => {
  const storage = createStorage();
  const adminScope = dashboardPriorityViewScope({ actor: 'staff-demo-a', role: 'Admin', agencyId: 'agency-demo-a' });
  const otherAgencyScope = dashboardPriorityViewScope({ actor: 'staff-demo-a', role: 'Admin', agencyId: 'agency-demo-b' });
  const otherRoleScope = dashboardPriorityViewScope({ actor: 'staff-demo-a', role: 'Adjuster', agencyId: 'agency-demo-a' });
  saveDashboardPriorityView(storage, adminScope, { name: 'Admin priorities', filters: {} }, { idFactory: () => 'admin-view' });
  assert.equal(readDashboardPriorityViews(storage, otherAgencyScope).length, 0);
  assert.equal(readDashboardPriorityViews(storage, otherRoleScope).length, 0);

  assert.equal(deleteDashboardPriorityView(storage, adminScope, 'admin-view').ok, true);
  assert.equal(readDashboardPriorityViews(storage, adminScope).length, 0);
  assert.equal(deleteDashboardPriorityView(storage, adminScope, 'missing').reason, 'not_found');
});

test('dashboard priority view storage failures stay local and return safe errors', () => {
  const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.deepEqual(readDashboardPriorityViews(storage, scope), []);
  assert.equal(saveDashboardPriorityView(storage, scope, { name: 'View', filters: {} }).reason, 'storage_unavailable');
  assert.equal(deleteDashboardPriorityView(storage, scope, 'view-1').reason, 'storage_unavailable');
});

test('dashboard priority view capacity is bounded without silently deleting an existing view', () => {
  const storage = createStorage();
  for (let index = 0; index < 12; index += 1) {
    const saved = saveDashboardPriorityView(storage, scope, { name: `View ${index}`, filters: {} }, { now: () => index + 1, idFactory: () => `view-${index}` });
    assert.equal(saved.ok, true);
  }
  const overflow = saveDashboardPriorityView(storage, scope, { name: 'Newest', filters: {} }, { now: () => 99, idFactory: () => 'view-newest' });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.reason, 'view_limit');
  assert.equal(overflow.items.length, 12);
  assert.equal(overflow.items.some((view) => view.id === 'view-0'), true);
  assert.equal(overflow.items.some((view) => view.id === 'view-newest'), false);
});
