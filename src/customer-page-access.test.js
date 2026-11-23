import assert from 'node:assert/strict';
import test from 'node:test';
import { customerPageReadFailureState } from './customer-tab-request-scope.js';

test('denied Customer 360 page reads discard cached rows and pagination cursor', () => {
  const cached = [{ id: 'synthetic-mortgage-row' }];
  for (const status of [401, 403, 404]) {
    const result = customerPageReadFailureState({ items: cached, cursor: 'opaque-cursor', append: true, status, message: 'No autorizado' });
    assert.deepEqual(result.items, [], `${status} must remove previously loaded rows`);
    assert.equal(result.cursor, null, `${status} must stop pagination`);
    assert.equal(result.accessDenied, true);
    assert.equal(result.error, 'No autorizado');
  }
});

test('transient Customer 360 pagination failures keep authorized rows but stop automatic retry state', () => {
  const cached = [{ id: 'synthetic-mortgage-row' }];
  const result = customerPageReadFailureState({ items: cached, cursor: 'opaque-cursor', append: true, status: 503, message: 'Temporal' });
  assert.equal(result.items, cached);
  assert.equal(result.cursor, 'opaque-cursor');
  assert.equal(result.accessDenied, false);
  assert.equal(result.error, 'Temporal');
});

test('a failed first Customer 360 page never retains rows from a previous filter', () => {
  const result = customerPageReadFailureState({ items: [{ id: 'stale-row' }], cursor: 'old-cursor', append: false, status: 503, message: 'Temporal' });
  assert.deepEqual(result.items, []);
  assert.equal(result.cursor, null);
});
