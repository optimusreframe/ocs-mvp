import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmailThreadFlagged, toggleEmailThreadFlag } from './email-folder-state.js';

test('email star and archive flags toggle immutably and preserve other threads', () => {
  const current = { 'thread-a': true, 'thread-b': true };
  const next = toggleEmailThreadFlag(current, 'thread-a');
  assert.equal(isEmailThreadFlagged(current, 'thread-a'), true);
  assert.equal(isEmailThreadFlagged(next, 'thread-a'), false);
  assert.equal(isEmailThreadFlagged(next, 'thread-b'), true);
  assert.equal(isEmailThreadFlagged(toggleEmailThreadFlag(next, 'thread-a'), 'thread-a'), true);
});

test('email thread flags require stable nonblank IDs', () => {
  assert.throws(() => toggleEmailThreadFlag({}, ''), /stable email thread ID/);
  assert.throws(() => toggleEmailThreadFlag({}, null), /stable email thread ID/);
});
