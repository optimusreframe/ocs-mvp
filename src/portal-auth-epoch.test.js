import assert from 'node:assert/strict';
import test from 'node:test';
import { createPortalAuthEpoch } from './portal-auth-epoch.js';

test('a newer portal auth attempt invalidates an older in-flight response', () => {
  const epoch = createPortalAuthEpoch();
  const first = epoch.begin();
  const second = epoch.begin();

  assert.notEqual(first, second);
  assert.equal(epoch.isCurrent(first), false);
  assert.equal(epoch.isCurrent(second), true);
});

test('role changes and logout invalidate pending portal authentication', () => {
  const epoch = createPortalAuthEpoch();
  const restore = epoch.begin();
  epoch.invalidate();
  assert.equal(epoch.isCurrent(restore), false);

  const stepUp = epoch.begin();
  epoch.invalidate();
  assert.equal(epoch.isCurrent(stepUp), false);
});

test('invalid or fabricated portal auth operation IDs are never current', () => {
  const epoch = createPortalAuthEpoch();
  const current = epoch.begin();
  assert.equal(epoch.isCurrent(current), true);
  assert.equal(epoch.isCurrent(current + 1), false);
  assert.equal(epoch.isCurrent('1'), false);
  assert.equal(epoch.isCurrent(Number.MAX_SAFE_INTEGER + 1), false);
});

test('session snapshots expose the generation used to fence Portal reads', () => {
  const epoch = createPortalAuthEpoch();
  assert.equal(epoch.snapshot(), 0);
  const restore = epoch.begin();
  assert.equal(epoch.snapshot(), restore);
  epoch.invalidate();
  assert.equal(epoch.snapshot(), restore + 1);
});
