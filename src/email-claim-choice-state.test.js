import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failedEmailClaimChoicePage } from './email-claim-choice-state.js';

test('a failed next claim page retains earlier choices and its cursor for retry', () => {
  const previous = { items: [{ id: 'claim-1' }], cursor: 'cursor-2', hasMore: true };
  const failed = failedEmailClaimChoicePage(previous, 'temporary failure', { append: true });

  assert.deepEqual(failed.items, [{ id: 'claim-1' }]);
  assert.equal(failed.cursor, 'cursor-2');
  assert.equal(failed.hasMore, true);
  assert.equal(failed.error, 'temporary failure');
  assert.ok(Object.isFrozen(failed));
  assert.ok(Object.isFrozen(failed.items));
});

test('a failed first claim page clears options and cursor before a fresh retry', () => {
  const failed = failedEmailClaimChoicePage({ items: [{ id: 'old' }], cursor: 'old-cursor', hasMore: true }, 'offline');

  assert.deepEqual(failed.items, []);
  assert.equal(failed.cursor, '');
  assert.equal(failed.hasMore, false);
  assert.equal(failed.error, 'offline');
});

test('a failed append without a cursor fails closed', () => {
  const failed = failedEmailClaimChoicePage({ items: [{ id: 'old' }], cursor: '', hasMore: false }, 'offline', { append: true });

  assert.deepEqual(failed.items, []);
  assert.equal(failed.cursor, '');
  assert.equal(failed.hasMore, false);
});
