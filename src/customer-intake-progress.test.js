import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCustomerIntakeProgress, fetchCustomerIntakeProgressSnapshot, invalidateCustomerIntakeProgress } from './customer-intake-progress.js';

const ready = (count) => ({ status: 'ready', count });
const empty = {
  profile: ready(1), properties: ready(0), policyholders: ready(0),
  policies: ready(0), mortgages: ready(0), claims: ready(0),
};

test('intake progress distinguishes required relationships from optional policy and mortgage', () => {
  const progress = deriveCustomerIntakeProgress(empty);
  assert.equal(progress.requiredTotal, 4);
  assert.equal(progress.completedRequired, 1);
  assert.equal(progress.percent, 25);
  assert.equal(progress.nextRequiredStep, 'property');
  assert.equal(progress.readyToCreateClaim, false);
  assert.equal(progress.steps.find((step) => step.id === 'policy').status, 'optional');
  assert.equal(progress.steps.find((step) => step.id === 'mortgage').status, 'optional');
});

test('an active property and policyholder make a manual claim ready even when policy and mortgage are absent', () => {
  const progress = deriveCustomerIntakeProgress({
    ...empty, properties: ready(1), policyholders: ready(1),
  });
  assert.equal(progress.readyToCreateClaim, true);
  assert.equal(progress.nextRequiredStep, 'claim');
});

test('restricted and failed reads remain unknown instead of being shown as missing records', () => {
  const progress = deriveCustomerIntakeProgress({
    ...empty,
    properties: { status: 'restricted' },
    policyholders: { status: 'error', message: 'No se pudo validar.' },
  });
  assert.equal(progress.steps.find((step) => step.id === 'property').status, 'restricted');
  assert.equal(progress.steps.find((step) => step.id === 'policyholder').status, 'error');
  assert.equal(progress.steps.find((step) => step.id === 'policyholder').count, null);
  assert.equal(progress.nextRequiredStep, 'claim');
  assert.equal(progress.readyToCreateClaim, false);
});

test('loading state does not announce incomplete records', () => {
  const progress = deriveCustomerIntakeProgress({ profile: { status: 'loading' } });
  assert.equal(progress.steps.find((step) => step.id === 'profile').status, 'loading');
  assert.equal(progress.steps.find((step) => step.id === 'property').status, 'loading');
  assert.equal(progress.completedRequired, 0);
});

test('a successful relationship mutation invalidates cached intake records before refresh', () => {
  const stale = { actor: 'demo-admin', agencyContext: 'agency-a', clientId: 'client-a', requestContextVersion: 7, status: 'ready', records: { properties: { status: 'ready', count: 1 } }, error: '' };
  assert.deepEqual(invalidateCustomerIntakeProgress(stale), { ...stale, status: 'idle', records: null, error: '' });
});

test('intake snapshot requests each relation through a client-scoped API route and returns counts only', async () => {
  const requests = [];
  const snapshot = await fetchCustomerIntakeProgressSnapshot({
    clientId: 'client/a', canAccess: () => true, belongsToClient: (items, id) => items.every((item) => item.clientId === id),
    request: async (path) => { requests.push(path); const scoped = !path.includes('/mortgages?'); return { body: { items: scoped ? [{ clientId: 'client/a' }] : [{ id: 'mortgage-a' }], nextCursor: null } }; },
  });
  assert.deepEqual(new Set(requests), new Set([
    '/v1/properties?clientId=client%2Fa&status=active&limit=100',
    '/v1/clients/client%2Fa/policyholders?status=active&limit=100',
    '/v1/policies?clientId=client%2Fa&status=active&limit=100',
    '/v1/clients/client%2Fa/mortgages?status=active&limit=100',
    '/v1/claims?clientId=client%2Fa&limit=100',
  ]));
  assert.deepEqual(snapshot.properties, { status: 'ready', count: 1 });
  assert.deepEqual(snapshot.mortgages, { status: 'ready', count: 1 });
  assert.equal(JSON.stringify(snapshot).includes('mortgage-a'), false);
});

test('denied intake reads stay unknown and never call the API', async () => {
  let calls = 0;
  const snapshot = await fetchCustomerIntakeProgressSnapshot({ clientId: 'client-a', canAccess: () => false, belongsToClient: () => true, request: async () => { calls++; throw new Error('should not call'); } });
  assert.equal(calls, 0);
  assert.equal(snapshot.properties.status, 'restricted');
  assert.equal(snapshot.policyholders.status, 'restricted');
});

test('cross-client records and malformed relation pages fail closed', async () => {
  const snapshot = await fetchCustomerIntakeProgressSnapshot({
    clientId: 'client-a', canAccess: () => true, belongsToClient: (items, id) => items.every((item) => item.clientId === id),
    request: async (path) => path.startsWith('/v1/properties') ? { body: { items: [{ clientId: 'client-b' }], nextCursor: null } } : { body: {} },
  });
  assert.equal(snapshot.properties.status, 'error');
  assert.match(snapshot.properties.message, /ocultaron registros/);
  assert.equal(snapshot.claims.status, 'error');
});

test('intake counts every cursor page and validates every page against the selected client', async () => {
  const requests = [];
  const snapshot = await fetchCustomerIntakeProgressSnapshot({
    clientId: 'client-a', canAccess: () => true,
    belongsToClient: (items, id) => items.every((item) => item.clientId === id),
    request: async (path) => {
      requests.push(path);
      if (path.startsWith('/v1/properties?')) {
        if (path.includes('cursor=next%2Fpage')) return { body: { items: [{ clientId: 'client-a' }], nextCursor: null } };
        return { body: { items: [{ clientId: 'client-a' }, { clientId: 'client-a' }], nextCursor: 'next/page' } };
      }
      return { body: { items: [], nextCursor: null } };
    },
  });
  assert.deepEqual(requests.filter((path) => path.startsWith('/v1/properties?')), [
    '/v1/properties?clientId=client-a&status=active&limit=100',
    '/v1/properties?clientId=client-a&status=active&limit=100&cursor=next%2Fpage',
  ]);
  assert.deepEqual(snapshot.properties, { status: 'ready', count: 3 });
});

test('repeated intake cursors and cross-client records on later pages fail closed', async () => {
  const repeated = await fetchCustomerIntakeProgressSnapshot({
    clientId: 'client-a', canAccess: (key) => key === 'properties', belongsToClient: () => true,
    request: async () => ({ body: { items: [{ clientId: 'client-a' }], nextCursor: 'same' } }),
  });
  assert.equal(repeated.properties.status, 'error');
  assert.match(repeated.properties.message, /paginación.*no avanzó/);

  const crossed = await fetchCustomerIntakeProgressSnapshot({
    clientId: 'client-a', canAccess: (key) => key === 'properties',
    belongsToClient: (items, id) => items.every((item) => item.clientId === id),
    request: async (path) => path.includes('cursor=next')
      ? { body: { items: [{ clientId: 'client-b' }], nextCursor: null } }
      : { body: { items: [{ clientId: 'client-a' }], nextCursor: 'next' } },
  });
  assert.equal(crossed.properties.status, 'error');
  assert.match(crossed.properties.message, /fuera del cliente/);
});

test('a stale intake response cannot trigger another cursor request', async () => {
  let current = true;
  const requests = [];
  const snapshot = await fetchCustomerIntakeProgressSnapshot({
    clientId: 'client-a', canAccess: (key) => key === 'properties',
    belongsToClient: (items, id) => items.every((item) => item.clientId === id),
    isCurrent: () => current,
    request: async (path) => {
      requests.push(path);
      current = false;
      return { body: { items: [{ clientId: 'client-a' }], nextCursor: 'must-not-follow' } };
    },
  });
  assert.deepEqual(requests, ['/v1/properties?clientId=client-a&status=active&limit=100']);
  assert.equal(snapshot.properties, undefined, 'stale data is left for the owning view to discard');
});
