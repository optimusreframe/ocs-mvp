import test from 'node:test';
import assert from 'node:assert/strict';
import { filterOverdueCalendarTasks, isCalendarTaskOverdue } from './calendar-overdue-tasks.js';

test('calendar marks past due actionable tasks and excludes terminal, future, and invalid rows', () => {
  const now = new Date('2026-11-01T12:00:00Z');
  const tasks = [
    { id: 'open-late', status: 'open', dueAt: '2026-11-01T11:59:59Z' },
    { id: 'in-progress-late', status: 'in_progress', dueAt: '2026-10-31T23:00:00Z' },
    { id: 'blocked-late', status: 'blocked', dueAt: '2026-10-30T23:00:00Z' },
    { id: 'exact-boundary', status: 'open', dueAt: '2026-11-01T12:00:00Z' },
    { id: 'done', status: 'done', dueAt: '2026-10-30T23:00:00Z' },
    { id: 'cancelled', status: 'cancelled', dueAt: '2026-10-30T23:00:00Z' },
    { id: 'invalid', status: 'open', dueAt: 'not-a-date' },
  ];
  assert.deepEqual(filterOverdueCalendarTasks(tasks, now).map((task) => task.id), ['open-late', 'in-progress-late', 'blocked-late']);
  assert.equal(isCalendarTaskOverdue({ status: 'done', dueAt: '2020-01-01T00:00:00Z' }, now), false);
});

test('overdue calendar filter fails closed for malformed input or clock', () => {
  assert.throws(() => filterOverdueCalendarTasks(null), /array/);
  assert.equal(isCalendarTaskOverdue({ status: 'open', dueAt: '2020-01-01T00:00:00Z' }, 'invalid'), false);
});
