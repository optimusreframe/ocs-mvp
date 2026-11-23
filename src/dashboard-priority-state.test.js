import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndSortDashboardPriorities } from './dashboard-priority-state.js';

const items = [
  { id: 'task-c', dueAt: '2026-11-03T09:00:00.000Z', reason: 'due_today', priority: 'normal', assigneeMembershipId: 'member-b' },
  { id: 'task-a', dueAt: '2026-11-02T10:00:00.000Z', reason: 'overdue', priority: 'high', assigneeMembershipId: 'member-a' },
  { id: 'task-b', dueAt: '2026-11-03T12:00:00.000Z', reason: 'due_today', priority: 'urgent', assigneeMembershipId: 'member-b' },
];

test('dashboard priority filters compose for due state, urgency, and responsible member', () => {
  assert.deepEqual(filterAndSortDashboardPriorities(items, { reason: 'due_today', priority: 'urgent', assignee: 'member-b' }).map((item) => item.id), ['task-b']);
  assert.deepEqual(filterAndSortDashboardPriorities(items, { priority: 'high', assignee: 'member-a' }).map((item) => item.id), ['task-a']);
});

test('dashboard priority sorting orders by due date, urgency, or responsible member with stable ties', () => {
  assert.deepEqual(filterAndSortDashboardPriorities(items, { sort: 'due_asc' }).map((item) => item.id), ['task-a', 'task-c', 'task-b']);
  assert.deepEqual(filterAndSortDashboardPriorities(items, { sort: 'urgency_desc' }).map((item) => item.id), ['task-b', 'task-a', 'task-c']);
  assert.deepEqual(filterAndSortDashboardPriorities(items, { sort: 'assignee_asc' }).map((item) => item.id), ['task-a', 'task-b', 'task-c']);
  assert.deepEqual(items.map((item) => item.id), ['task-c', 'task-a', 'task-b'], 'sorting does not mutate dashboard API state');
});

test('dashboard priority state fails to safe defaults for malformed controls or rows', () => {
  assert.deepEqual(filterAndSortDashboardPriorities(null), []);
  assert.deepEqual(filterAndSortDashboardPriorities(items, { reason: 'unknown', priority: 'critical', sort: 'sql' }).map((item) => item.id), ['task-a', 'task-c', 'task-b']);
});
