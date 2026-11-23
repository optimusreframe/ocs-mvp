import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLocalApiContract, normalizeLoopbackApiOrigin } from './check-local-api-contract.js';

function response(status, body) {
  return { status, json: async () => body };
}

const health = { status: 'ok', runtime: 'local-development', externalServices: false };
const currentSummary = {
  generatedAt: '2026-11-07T12:00:00.000Z',
  source: 'tenant_api',
  claims: { visible: true, activeCount: 0, items: [] },
  tasks: { visible: false, openCount: null, dueTodayCount: null, overdueCount: null, items: [] },
  emailClassifications: { visible: false, draftCount: null, pendingCount: null },
  integrationInbox: { visible: false, pendingClassificationCount: null },
  priorities: { visible: false, items: [] },
  activity: { visible: false, items: [] },
};

test('only plain HTTP loopback origins are accepted', () => {
  assert.equal(normalizeLoopbackApiOrigin('http://127.0.0.1:4180'), 'http://127.0.0.1:4180');
  assert.equal(normalizeLoopbackApiOrigin('http://[::1]:4180/'), 'http://[::1]:4180');
  for (const target of [
    'https://127.0.0.1:4180',
    'http://example.com:4180',
    'http://localhost:4180',
    'http://127.0.0.1:4180/v1',
    'http://user:pass@127.0.0.1:4180',
    'http://127.0.0.1:4180/?token=unsafe',
  ]) assert.throws(() => normalizeLoopbackApiOrigin(target), TypeError, target);
});

test('reports current contract without exposing summary values', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return response(200, url.endsWith('/healthz') ? health : currentSummary);
  };

  const result = await checkLocalApiContract({ target: 'http://127.0.0.1:4181', fetchImpl });
  assert.equal(result.status, 'current');
  assert.deepEqual(calls.map(({ url }) => url), [
    'http://127.0.0.1:4181/healthz',
    'http://127.0.0.1:4181/v1/dashboard/summary',
  ]);
  assert.equal(calls[1].options.method, 'GET');
  assert.equal(calls[1].options.headers['x-ocs-demo-actor'], 'admin-a');
  assert.equal(calls[1].options.cache, 'no-store');
  assert.equal('claims' in result, false);
  assert.equal('activity' in result, false);
});

test('detects an HTTP 200 API with an outdated summary shape', async () => {
  const oldSummary = { ...currentSummary };
  delete oldSummary.integrationInbox;
  const fetchImpl = async (url) => response(200, url.endsWith('/healthz') ? health : oldSummary);

  const result = await checkLocalApiContract({ target: 'http://127.0.0.1:4180', fetchImpl });
  assert.equal(result.status, 'contract_mismatch');
  assert.deepEqual(result.missingKeys, ['integrationInbox']);
  assert.equal(result.malformed, false);
});

test('does not probe the summary unless health confirms local development without external services', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return response(200, { status: 'ok', runtime: 'production', externalServices: true });
  };

  const result = await checkLocalApiContract({ target: 'http://127.0.0.1:4180', fetchImpl });
  assert.equal(result.status, 'not_confirmed_local_development');
  assert.equal(calls.length, 1);
});

test('returns bounded statuses for transport, HTTP, and invalid response failures', async () => {
  const unreachable = await checkLocalApiContract({
    target: 'http://127.0.0.1:4180',
    fetchImpl: async () => { throw new Error('private transport detail'); },
  });
  assert.deepEqual(unreachable, { origin: 'http://127.0.0.1:4180', status: 'unreachable', checked: 'health' });

  const healthError = await checkLocalApiContract({
    target: 'http://127.0.0.1:4180', fetchImpl: async () => response(503, { detail: 'private' }),
  });
  assert.equal(healthError.status, 'health_http_error');
  assert.equal('detail' in healthError, false);

  const malformed = await checkLocalApiContract({
    target: 'http://127.0.0.1:4180',
    fetchImpl: async (url) => response(200, url.endsWith('/healthz') ? health : null),
  });
  assert.equal(malformed.status, 'contract_mismatch');
  assert.equal(malformed.malformed, true);
});
