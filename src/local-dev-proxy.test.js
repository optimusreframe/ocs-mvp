import test from 'node:test';
import assert from 'node:assert/strict';
import { handleLocalApiProxyError } from './local-dev-proxy.js';

function responseMock({ headersSent = false, writableEnded = false } = {}) {
  return {
    headersSent,
    writableEnded,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; this.writableEnded = true; },
  };
}

test('a failed local staff-session probe becomes a no-store demo fallback response', () => {
  const response = responseMock();
  assert.equal(handleLocalApiProxyError({ url: '/v1/auth/session' }, response), true);
  assert.equal(response.status, 503);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(response.body).status, 503);
  assert.match(JSON.parse(response.body).detail, /no staff session was created/i);
});

test('query strings do not change the exact session endpoint match', () => {
  const response = responseMock();
  assert.equal(handleLocalApiProxyError({ url: '/v1/auth/session?fresh=1' }, response), true);
  assert.equal(response.status, 503);
});

test('local API routes return a bounded unavailable response without leaking proxy errors', () => {
  for (const url of ['/v1/clients', '/v1/auth/session/extra', '/v1/auth/logout', '/healthz']) {
    const response = responseMock();
    assert.equal(handleLocalApiProxyError({ url }, response), true);
    assert.equal(response.status, 503);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(response.body), {
      status: 503,
      title: 'Local API unavailable',
      detail: 'The local API could not be reached; retry after it is available.',
    });
  }
  for (const url of ['/v1', '/v1?probe=1']) {
    const response = responseMock();
    assert.equal(handleLocalApiProxyError({ url }, response), true);
    assert.equal(response.status, 503);
  }
});

test('non-API paths and already-started responses remain unhandled', () => {
  for (const url of ['/v10/clients', '/v2/clients', '/']) {
    const response = responseMock();
    assert.equal(handleLocalApiProxyError({ url }, response), false);
    assert.equal(response.status, undefined);
  }
  assert.equal(handleLocalApiProxyError({ url: '/v1/auth/session' }, responseMock({ headersSent: true })), false);
  assert.equal(handleLocalApiProxyError({ url: '/v1/auth/session' }, responseMock({ writableEnded: true })), false);
});
