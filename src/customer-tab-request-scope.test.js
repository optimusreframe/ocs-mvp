import assert from 'node:assert/strict';
import test from 'node:test';
import { beginCustomerTabRequest, isCurrentCustomerTabRequest } from './customer-tab-request-scope.js';

const currentFor = (request, overrides = {}) => ({
  actor: request.actor,
  clientId: request.clientId,
  tab: request.tab,
  requestContextVersion: request.requestContextVersion,
  ...overrides,
});

test('Customer 360 accepts the newest response and rejects an older response for the same tab', () => {
  const versions = new Map();
  const first = beginCustomerTabRequest(versions, { actor: 'admin-a', clientId: 'client-a', tab: 'policies', requestContextVersion: 3 });
  const latest = beginCustomerTabRequest(versions, { actor: 'admin-a', clientId: 'client-a', tab: 'policies', requestContextVersion: 3 });

  assert.equal(isCurrentCustomerTabRequest(latest, versions, currentFor(latest)), true);
  assert.equal(isCurrentCustomerTabRequest(first, versions, currentFor(first)), false);
});

test('Customer 360 discards pending responses after switching client, actor, role context, or request context', () => {
  const versions = new Map();
  const request = beginCustomerTabRequest(versions, { actor: 'adjuster-a', clientId: 'client-a', tab: 'mortgages', requestContextVersion: 8 });

  assert.equal(isCurrentCustomerTabRequest(request, versions, currentFor(request, { clientId: 'client-b' })), false);
  assert.equal(isCurrentCustomerTabRequest(request, versions, currentFor(request, { actor: 'assistant-a' })), false);
  assert.equal(isCurrentCustomerTabRequest(request, versions, currentFor(request, { requestContextVersion: 9 })), false);
});

test('Customer 360 may cache a current background tab response but cannot show it over a different tab', () => {
  const versions = new Map();
  const request = beginCustomerTabRequest(versions, { actor: 'admin-a', clientId: 'client-a', tab: 'properties', requestContextVersion: 2 });
  const backgroundTab = currentFor(request, { tab: 'claims' });

  assert.equal(isCurrentCustomerTabRequest(request, versions, backgroundTab), true);
  assert.equal(isCurrentCustomerTabRequest(request, versions, backgroundTab, { requireVisibleTab: true }), false);
});

test('policy document and draft pages are discarded if Customer 360 leaves Policies while they are pending', async () => {
  for (const pageKind of ['documents', 'drafts']) {
    const versions = new Map();
    const request = beginCustomerTabRequest(versions, { actor: 'adjuster-a', clientId: 'client-a', tab: 'policies', requestContextVersion: 12 });
    const state = { items: [{ id: `already-authorized-${pageKind}` }] };
    let resolvePage;
    const pendingPage = new Promise((resolve) => { resolvePage = resolve; });
    let activeTab = 'policies';
    const commit = async () => {
      const page = await pendingPage;
      const current = currentFor(request, { tab: activeTab });
      if (isCurrentCustomerTabRequest(request, versions, current, { requireVisibleTab: true })) state.items = page;
    };

    const inFlight = commit();
    activeTab = 'claims';
    resolvePage([{ id: `late-policy-${pageKind}` }]);
    await inFlight;
    assert.deepEqual(state.items, [{ id: `already-authorized-${pageKind}` }]);
  }
});
