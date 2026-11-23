import assert from 'node:assert/strict';
import test from 'node:test';
import { parseIfMatchPair, parseIfMatchVersion } from '../etag.js';

test('If-Match version parser accepts only one canonical quoted safe integer', () => {
  assert.equal(parseIfMatchVersion('"0"'), 0);
  assert.equal(parseIfMatchVersion('"12"'), 12);

  for (const value of [undefined, null, 1, '1', '"01"', 'W/"1"', '"1", "2"', '"1"suffix', '"9007199254740992"']) {
    assert.ok(Number.isNaN(parseIfMatchVersion(value)), `rejects ${String(value)}`);
  }
});

test('composite If-Match parser accepts only two canonical quoted safe versions', () => {
  assert.deepEqual(parseIfMatchPair('"1-2"'), { contentVersion: 1, visibilityRevision: 2 });
  assert.deepEqual(parseIfMatchPair('"0-0"'), { contentVersion: 0, visibilityRevision: 0 });

  for (const value of [undefined, '1-2', '"01-2"', 'W/"1-2"', '"1-2", "3-4"', '"1-2"suffix', '"1-9007199254740992"']) {
    assert.equal(parseIfMatchPair(value), null, `rejects ${String(value)}`);
  }
});
