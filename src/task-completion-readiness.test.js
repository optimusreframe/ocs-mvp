import test from 'node:test';
import assert from 'node:assert/strict';
import { taskCompletionReadiness, taskCompletionReadinessMessage } from './task-completion-readiness.js';

const task = { checklistRequired: true };

test('optional checklist never blocks task completion', () => {
  assert.deepEqual(taskCompletionReadiness({ checklistRequired: false }, null), { ready: true, reason: 'not-required' });
});

test('required checklist fails closed until loaded and active', () => {
  assert.deepEqual(taskCompletionReadiness(task, null), { ready: false, reason: 'not-loaded' });
  assert.deepEqual(taskCompletionReadiness(task, { archived: true, items: [{ status: 'active', isRequired: true, isCompleted: true }] }), { ready: false, reason: 'archived' });
  assert.match(taskCompletionReadinessMessage('not-loaded'), /Abre Checklist/);
});

test('required checklist needs at least one active required item', () => {
  assert.deepEqual(taskCompletionReadiness(task, { items: [] }), { ready: false, reason: 'missing' });
  assert.deepEqual(taskCompletionReadiness(task, { items: [{ status: 'archived', isRequired: true, isCompleted: true }] }), { ready: false, reason: 'missing' });
});

test('all active required items must be complete while optional steps do not block', () => {
  assert.deepEqual(taskCompletionReadiness(task, { items: [{ status: 'active', isRequired: true, isCompleted: false }] }), { ready: false, reason: 'incomplete' });
  assert.deepEqual(taskCompletionReadiness(task, { items: [
    { status: 'active', isRequired: true, isCompleted: true },
    { status: 'active', isRequired: true, isCompleted: true },
    { status: 'active', isRequired: false, isCompleted: false },
  ] }), { ready: true, reason: '' });
});
