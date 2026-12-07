import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
function pick(name) {
  const index = source.indexOf(`function ${name}(`);
  const start = source.slice(index - 6, index) === 'async ' ? index - 6 : index;
  const tail = source.slice(start);
  return tail.slice(0, tail.slice(1).search(/\n(?:async )?function /) + 1);
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
function harness(pending) {
  const selectedAgency = Object.freeze({
    agencyId: '11111111-1111-4111-8111-111111111111',
    membershipId: '22222222-2222-4222-8222-222222222222',
    role: 'adjuster',
  });
  const initial = Object.freeze({ mode: 'workspace-unavailable', selectedAgency, agencyProfile: null });
  const snapshots = new WeakMap();
  let identity = Object.freeze({});
  let liveSnapshot = initial;
  let logoutPending = false;
  snapshots.set(initial, identity);
  const session = {
    get snapshot() { return liveSnapshot; },
    isCurrentIdentitySnapshot(value) { return !logoutPending && snapshots.get(value) === identity; },
    sharesCurrentIdentitySnapshot(left, right) {
      return !logoutPending && snapshots.get(left) === identity && snapshots.get(right) === identity;
    },
    publishProfile() {
      liveSnapshot = Object.freeze({ ...liveSnapshot, agencyProfile: { displayName: 'Synthetic agency' } });
      snapshots.set(liveSnapshot, identity);
    },
    cloneSnapshot() {
      liveSnapshot = Object.freeze({ ...liveSnapshot });
    },
    replaceIdentity() {
      identity = Object.freeze({});
      liveSnapshot = Object.freeze({ ...liveSnapshot });
      snapshots.set(liveSnapshot, identity);
    },
    setLogoutPending(value) { logoutPending = value; },
  };
  const bound = [];
  const sandbox = {
    __session: session,
    __pending: pending,
    __bind(context, client) {
      bound.push({ context, client });
      return Object.freeze({ original: client });
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(`
    var staffAuthSession=globalThis.__session;
    var staffClaimsClientPromise=globalThis.__pending;
    var staffClaimsClient=null;
    var bindStaffClaimCommandClient=globalThis.__bind;
    function currentStaffAuthGateContext(){return {staffAuthSession}}
  `, sandbox);
  vm.runInContext([
    pick('captureStaffClaimsWorkspaceOwner'),
    pick('staffClaimsWorkspaceClientForSession'),
    pick('staffClaimsClientBindingForSession'),
    pick('staffClaimsClientForSession'),
  ].join('\n'), sandbox);
  return { sandbox, session, bound };
}

test('reset after SDK resolution but before the writer continuation cannot bind the old client', async () => {
  const pending = deferred();
  const h = harness(pending.promise);
  const opening = h.sandbox.staffClaimsClientForSession();

  pending.resolve({ id: 'synthetic-sdk-from-agency-a' });
  // The workspace helper resumes first and queues the writer continuation.
  // This continuation then models clearStaffClaimsWorkspace() in between.
  await Promise.resolve();
  h.sandbox.staffClaimsClientPromise = null;

  await assert.rejects(opening, /agencia activa cambió/);
  assert.equal(h.bound.length, 0);
  assert.equal(h.sandbox.staffClaimsClient, null);
});

test('reset before the SDK resolves also prevents a stale writer bind', async () => {
  const pending = deferred();
  const h = harness(pending.promise);
  const opening = h.sandbox.staffClaimsClientForSession();
  h.sandbox.staffClaimsClientPromise = null;
  pending.resolve({ id: 'synthetic-sdk-from-agency-a' });

  await assert.rejects(opening, /agencia activa cambió/);
  assert.equal(h.bound.length, 0);
});

test('a profile-only snapshot with the same explicit identity may still bind its SDK', async () => {
  const pending = deferred();
  const h = harness(pending.promise);
  const opening = h.sandbox.staffClaimsClientForSession();
  pending.resolve({ id: 'synthetic-sdk-same-agency' });
  await Promise.resolve();
  h.session.publishProfile();

  const result = await opening;
  assert.equal(h.bound.length, 1);
  assert.equal(result.original.id, 'synthetic-sdk-same-agency');
  assert.equal(h.bound[0].context.staffAuthSession, h.session);
  assert.equal(h.bound[0].context.staffAuthSession.snapshot, h.session.snapshot);
});

test('a cloned snapshot or retired identity cannot bind even if agency identifiers match', async () => {
  for (const retirement of ['clone', 'identity', 'logout', 'session']) {
    const pending = deferred();
    const h = harness(pending.promise);
    const opening = h.sandbox.staffClaimsClientForSession();
    if (retirement === 'clone') h.session.cloneSnapshot();
    if (retirement === 'identity') h.session.replaceIdentity();
    if (retirement === 'logout') h.session.setLogoutPending(true);
    if (retirement === 'session') {
      h.sandbox.staffAuthSession = {
        snapshot: h.session.snapshot,
        isCurrentIdentitySnapshot: () => true,
        sharesCurrentIdentitySnapshot: () => true,
      };
    }
    pending.resolve({ id: 'synthetic-sdk-retired' });

    await assert.rejects(opening, /agencia activa cambió/);
    assert.equal(h.bound.length, 0, retirement);
  }
});
