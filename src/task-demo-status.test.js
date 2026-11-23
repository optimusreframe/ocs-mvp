import test from 'node:test';
import assert from 'node:assert/strict';
import { demoTaskStatusOptions, moveDemoTaskStatus } from './task-demo-status.js';
import { claimTaskStatusOptions } from './claim-task-transitions.js';

test('moves only the selected synthetic task and refreshes its local ordering timestamp', () => {
  const tasks = [{ id: 'a', title: 'A', status: 'open', updatedAt: 1 }, { id: 'b', status: 'done', updatedAt: 2 }];
  const moved = moveDemoTaskStatus(tasks, { taskId: 'a', status: 'in_progress', updatedAt: 10 });
  assert.deepEqual(moved, [{ id: 'a', title: 'A', status: 'in_progress', updatedAt: 10 }, tasks[1]]);
  assert.equal(tasks[0].status, 'open');
});

test('supports every task lifecycle status in the local demo', () => {
  for (const status of ['open', 'in_progress', 'blocked', 'done', 'cancelled']) {
    const moved = moveDemoTaskStatus([{ id: 'a', status: 'open' }], { taskId: 'a', status, updatedAt: 10 });
    assert.equal(moved[0].status, status);
  }
});

test('browser demo status choices use the same lifecycle transitions as the API task editor', () => {
  for (const current of ['open', 'in_progress', 'blocked', 'done', 'cancelled']) {
    assert.deepEqual(demoTaskStatusOptions(current), claimTaskStatusOptions(current));
  }
  assert.deepEqual(demoTaskStatusOptions('unknown'), []);
});

test('terminal tasks cannot be reopened or moved to another terminal state', () => {
  const completed = [{ id: 'a', status: 'done', updatedAt: 1 }];
  const cancelled = [{ id: 'b', status: 'cancelled', updatedAt: 2 }];
  assert.throws(() => moveDemoTaskStatus(completed, { taskId: 'a', status: 'open', updatedAt: 10 }), /Invalid demo task transition/);
  assert.throws(() => moveDemoTaskStatus(cancelled, { taskId: 'b', status: 'done', updatedAt: 10 }), /Invalid demo task transition/);
  assert.equal(completed[0].status, 'done');
  assert.equal(cancelled[0].status, 'cancelled');
});

test('rejects unknown tasks, statuses, and malformed state', () => {
  assert.throws(() => moveDemoTaskStatus([], { taskId: 'missing', status: 'done' }), RangeError);
  assert.throws(() => moveDemoTaskStatus([{ id: 'a' }], { taskId: 'a', status: 'deleted' }), /Unsupported/);
  assert.throws(() => moveDemoTaskStatus(null, { taskId: 'a', status: 'done' }), /array/);
});
