import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlatformOperatorAuthorizer, tenantDeploymentAuthorizationActions } from './platform-operator-authorizer.js';

const actorId = '11111111-1111-4111-8111-111111111111';
const issuer = 'https://identity.example.invalid/tenant';
const subject = 'operator-subject-demo';
const stamp = '2026-11-05T14:00:00.000Z';
const acr = 'urn:ocs:staff:verified';
const amr = ['pwd', 'otp'];

function capabilities() {
  return Object.fromEntries(tenantDeploymentAuthorizationActions.map((action, index) => [action, `ocs.platform.action.${index}`]));
}

function context(overrides = {}) {
  return { identityVerified: true, issuer, subject, ...overrides };
}

function authorityState(overrides = {}) {
  return {
    session: { status: 'active', authenticatedAt: stamp, acr, amr },
    operator: { operatorId: actorId, status: 'active', version: 4, capabilities: Object.values(capabilities()) },
    ...overrides,
  };
}

function authorizer(overrides = {}) {
  const observed = { transactions: 0, inputs: [] };
  const authorize = createPlatformOperatorAuthorizer({
    actionCapabilities: capabilities(),
    assurance: { maxAuthAgeMs: 300_000, requiredAcr: acr, requiredAmr: amr },
    now: () => Date.parse(stamp) + 1,
    withCurrentAuthorizationState: async (input, operation) => {
      observed.transactions += 1;
      observed.inputs.push(input);
      return operation(overrides.state ?? authorityState());
    },
    ...overrides,
  });
  return { authorize, observed };
}

test('control-plane authorizer requires explicit per-action capability and assurance policy', () => {
  assert.throws(() => createPlatformOperatorAuthorizer({
    withCurrentAuthorizationState: async (_input, run) => run(authorityState()),
  }), /explicit capability map/);
  assert.throws(() => createPlatformOperatorAuthorizer({
    withCurrentAuthorizationState: async (_input, run) => run(authorityState()),
    actionCapabilities: capabilities(),
  }), /recent-authentication requirements/);
  assert.throws(() => createPlatformOperatorAuthorizer({
    withCurrentAuthorizationState: async (_input, run) => run(authorityState()),
    actionCapabilities: { ...capabilities(), 'tenant-deployment.unknown': 'ocs.unknown' },
    assurance: { maxAuthAgeMs: 300_000, requiredAcr: 'verified', requiredAmr: ['otp'] },
  }), /cover each tenant-deployment action/);
});

test('authorization uses verified issuer/subject and runs under the current-state transaction callback', async () => {
  const { authorize, observed } = authorizer();
  const action = tenantDeploymentAuthorizationActions[0];
  const result = await authorize({ action, context: context(), execute: async (decision) => decision });
  assert.deepEqual(result, { status: 'active', actorId, operatorVersion: 4 });
  assert.deepEqual(observed.inputs, [{ issuer, subject, capability: capabilities()[action] }]);
  assert.equal(observed.transactions, 1);
});

test('suspension and capability revocation take effect on the next transaction-scoped action check', async () => {
  let state = authorityState();
  const observed = [];
  const authorize = createPlatformOperatorAuthorizer({
    actionCapabilities: capabilities(),
    assurance: { maxAuthAgeMs: 300_000, requiredAcr: acr, requiredAmr: amr },
    now: () => Date.parse(stamp) + 1,
    withCurrentAuthorizationState: async (input, run) => { observed.push(input); return run(state); },
  });
  const action = tenantDeploymentAuthorizationActions[0];
  assert.equal((await authorize({ action, context: context(), execute: async (decision) => decision })).status, 'active');
  state = authorityState({ operator: { ...authorityState().operator, status: 'suspended', version: 5 } });
  await assert.rejects(authorize({ action, context: context(), execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  state = authorityState({ operator: { ...authorityState().operator, capabilities: [] } });
  await assert.rejects(authorize({ action, context: context(), execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  assert.equal(observed.length, 3);
});

test('stale/future assurance and unverified or malformed identity fail before opening authority transaction', async () => {
  const { authorize, observed } = authorizer();
  const action = tenantDeploymentAuthorizationActions[0];
  const hiddenProperty = context();
  Object.defineProperty(hiddenProperty, 'actorId', { value: actorId });
  const symbolProperty = { ...context(), [Symbol('caller-capability')]: 'platform.root' };
  const nonPlainContext = Object.assign(Object.create(null), context());
  for (const invalid of [
    context({ identityVerified: false }),
    context({ issuer: 'http://identity.example.invalid' }),
    context({ issuer: 'https://user:password@identity.example.invalid' }),
    context({ subject: '' }),
    context({ actorId, capabilities: Object.values(capabilities()) }),
    context({ cookie: 'opaque-session-token' }),
    hiddenProperty,
    symbolProperty,
    nonPlainContext,
  ]) {
    await assert.rejects(authorize({ action, context: invalid, execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  }
  await assert.rejects(authorize({ action: 'tenant-deployment.unknown', context: context(), execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  assert.equal(observed.transactions, 0);
});

test('authorizer forwards only the verified issuer, subject, and its server-selected capability', async () => {
  const { authorize, observed } = authorizer();
  const selectedAction = tenantDeploymentAuthorizationActions.find((action) => action.endsWith('worker-lease-coverage'));
  await authorize({ action: selectedAction, context: context(), execute: async (decision) => decision });
  assert.deepEqual(observed.inputs, [{ issuer, subject, capability: capabilities()[selectedAction] }]);
  assert.equal(Object.hasOwn(observed.inputs[0], 'actorId'), false);
  assert.equal(Object.hasOwn(observed.inputs[0], 'capabilities'), false);
  assert.equal(Object.hasOwn(observed.inputs[0], 'cookie'), false);
});

test('stale, future, or insufficient live-session assurance fails inside the locked transaction', async () => {
  for (const session of [
    { status: 'revoked', authenticatedAt: stamp, acr, amr },
    { status: 'active', authenticatedAt: '2026-11-05T13:00:00.000Z', acr, amr },
    { status: 'active', authenticatedAt: '2026-11-05T14:00:01.000Z', acr, amr },
    { status: 'active', authenticatedAt: stamp, acr: 'urn:ocs:staff:basic', amr },
    { status: 'active', authenticatedAt: stamp, acr, amr: ['pwd'] },
  ]) {
    const { authorize, observed } = authorizer({ state: authorityState({ session }) });
    await assert.rejects(authorize({ action: tenantDeploymentAuthorizationActions[1], context: context(), execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
    assert.equal(observed.transactions, 1);
  }
});

test('locked operator authority fails closed when missing or lacking the required action capability', async () => {
  const missing = authorizer({ state: authorityState({ operator: null }) });
  await assert.rejects(missing.authorize({ action: tenantDeploymentAuthorizationActions[0], context: context(), execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  const lacksCapability = authorizer({ state: authorityState({ operator: { ...authorityState().operator, capabilities: [] } }) });
  await assert.rejects(lacksCapability.authorize({ action: tenantDeploymentAuthorizationActions[0], context: context(), execute: async () => true }), { code: 'CONTROL_PLANE_FORBIDDEN' });
});
