import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendCursorPage } from './cursor-pages.js';

test('cursor pages retain existing rows and append unique older rows', () => {
  const first = Object.freeze({ items: Object.freeze([{ id: 'newest' }, { id: 'middle' }]), nextCursor: 'cursor-2' });
  const older = { items: [{ id: 'middle' }, { id: 'oldest' }], nextCursor: null };

  const merged = appendCursorPage(first, older);

  assert.deepEqual(merged.items.map((item) => item.id), ['newest', 'middle', 'oldest']);
  assert.equal(merged.nextCursor, null);
  assert.ok(Object.isFrozen(merged));
  assert.ok(Object.isFrozen(merged.items));
});

test('the first cursor page is returned unchanged', () => {
  const first = Object.freeze({ items: Object.freeze([{ id: 'newest' }]), nextCursor: null });
  assert.equal(appendCursorPage(null, first), first);
});

test('cursor page merge rejects malformed page shapes', () => {
  assert.throws(() => appendCursorPage(null, {}), TypeError);
  assert.throws(() => appendCursorPage({ items: null }, { items: [] }), TypeError);
});

