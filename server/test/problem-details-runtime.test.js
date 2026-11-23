import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { buildApp } from '../app.js';

let previousRuntime;
before(() => {
  previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'local-development';
});
after(() => {
  if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
  else process.env.OCS_RUNTIME = previousRuntime;
});

const problemResponse = (response, status) => {
  assert.equal(response.statusCode, status);
  assert.match(response.headers['content-type'], /^application\/problem\+json\b/);
  const body = response.json();
  assert.equal(body.type, 'about:blank');
  assert.equal(body.status, status);
  assert.equal(typeof body.title, 'string');
  assert.match(body.traceId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  return body;
};

test('runtime problem responses share media type, status, and correlation ID across error sources', async () => {
  const pool = {
    query: async () => ({ rows: [{ '?column?': 1 }] }),
    connect: async () => { throw new Error('synthetic database adapter secret'); },
    end: async () => {},
  };
  const app = await buildApp({ pool, reportInternalError: () => {} });
  await app.ready();
  try {
    const validation = await app.inject({ method: 'GET', url: '/v1/auth/oidc/callback' });
    const validationBody = problemResponse(validation, 400);
    assert.equal(validationBody.detail, 'The request does not match the accepted schema.');

    const unavailableAuth = await app.inject({ method: 'GET', url: '/v1/auth/oidc/start' });
    const unavailableBody = problemResponse(unavailableAuth, 503);
    assert.equal(unavailableBody.title, 'Authentication Unavailable');
    assert.doesNotMatch(unavailableAuth.body, /synthetic database adapter secret/);

    const internal = await app.inject({ method: 'GET', url: '/v1/agency', headers: { 'x-ocs-demo-actor': 'admin-a' } });
    const internalBody = problemResponse(internal, 500);
    assert.equal(internalBody.title, 'Internal Server Error');
    assert.equal(Object.hasOwn(internalBody, 'detail'), false);
    assert.doesNotMatch(internal.body, /synthetic database adapter secret/);
  } finally {
    await app.close();
  }
});

test('database outages and rate limits return bounded problem documents', async () => {
  const databaseFailure = Object.assign(new Error('synthetic connection secret'), { code: 'ECONNREFUSED' });
  const unavailableApp = await buildApp({
    pool: { query: async () => ({ rows: [] }), connect: async () => { throw databaseFailure; }, end: async () => {} },
    reportInternalError: () => {},
  });
  await unavailableApp.ready();
  try {
    const unavailable = await unavailableApp.inject({
      method: 'GET', url: '/v1/agency', headers: { 'x-ocs-demo-actor': 'admin-a' },
    });
    const body = problemResponse(unavailable, 503);
    assert.equal(body.title, 'Service Unavailable');
    assert.equal(body.detail, 'A required service is temporarily unavailable.');
    assert.doesNotMatch(unavailable.body, /synthetic connection secret/);
  } finally {
    await unavailableApp.close();
  }

  const rateLimitedApp = await buildApp({
    pool: { query: async () => ({ rows: [{ '?column?': 1 }] }), end: async () => {} },
    globalRateLimitMax: 1,
  });
  await rateLimitedApp.ready();
  try {
    assert.equal((await rateLimitedApp.inject({ method: 'GET', url: '/healthz' })).statusCode, 200);
    const limited = await rateLimitedApp.inject({ method: 'GET', url: '/healthz' });
    const body = problemResponse(limited, 429);
    assert.equal(body.title, 'Too Many Requests');
    assert.equal(body.detail, 'The request limit was reached. Try again after the indicated delay.');
    assert.match(limited.headers['retry-after'], /^\d+$/);
  } finally {
    await rateLimitedApp.close();
  }
});
