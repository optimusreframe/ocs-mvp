import assert from 'node:assert/strict';
import test from 'node:test';
import { createPortalAuthRequestTracker } from './portal-auth-request-tracker.js';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('logout drain waits for in-flight portal login cleanup before continuing', async () => {
  const tracker = createPortalAuthRequestTracker();
  const response = deferred();
  const events = [];
  const login = tracker.run(async () => {
    await response.promise;
    events.push('stale challenge revoked');
  });
  const logout = (async () => {
    await tracker.drain();
    events.push('logout completed');
  })();

  await Promise.resolve();
  assert.deepEqual(events, []);
  assert.equal(tracker.pendingCount, 1);
  response.resolve();
  await Promise.all([login, logout]);
  assert.deepEqual(events, ['stale challenge revoked', 'logout completed']);
  assert.equal(tracker.pendingCount, 0);
});

test('logout drain also waits for a step-up response that can create a session', async () => {
  const tracker = createPortalAuthRequestTracker();
  const response = deferred();
  let logoutStarted = false;
  const stepUp = tracker.run(() => response.promise);
  const logout = (async () => {
    await tracker.drain();
    logoutStarted = true;
  })();

  await Promise.resolve();
  assert.equal(logoutStarted, false);
  response.resolve({ authenticated: true });
  await Promise.all([stepUp, logout]);
  assert.equal(logoutStarted, true);
});

test('failed auth operations still leave the tracker drainable', async () => {
  const tracker = createPortalAuthRequestTracker();
  const failed = tracker.run(async () => { throw new Error('synthetic request failure'); });
  await assert.rejects(failed, /synthetic request failure/);
  await tracker.drain();
  assert.equal(tracker.pendingCount, 0);
});
