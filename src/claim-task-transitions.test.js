import assert from 'node:assert/strict';
import test from 'node:test';
import { claimTaskStatusOptions } from './claim-task-transitions.js';

test('task status options match the API transition contract', () => {
  assert.deepEqual(claimTaskStatusOptions('open'), ['open', 'in_progress', 'blocked', 'cancelled', 'done']);
  assert.deepEqual(claimTaskStatusOptions('in_progress'), ['in_progress', 'blocked', 'cancelled', 'done']);
  assert.deepEqual(claimTaskStatusOptions('blocked'), ['blocked', 'open', 'in_progress', 'cancelled', 'done']);
});

test('terminal and unknown task states cannot be reopened from the claim dossier', () => {
  assert.deepEqual(claimTaskStatusOptions('done'), ['done']);
  assert.deepEqual(claimTaskStatusOptions('cancelled'), ['cancelled']);
  assert.deepEqual(claimTaskStatusOptions('unknown'), []);
});
