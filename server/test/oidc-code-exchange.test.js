import assert from 'node:assert/strict';
import test from 'node:test';
import { exchangeOidcAuthorizationCode } from '../auth/oidc-code-exchange.js';
import { OidcTokenError } from '../auth/oidc-id-token.js';

const request = {
  tokenEndpoint: 'https://identity.example.invalid/token',
  clientId: 'ocs-synthetic-client',
  redirectUri: 'https://ocs.example.invalid/v1/auth/oidc/callback',
  code: 'synthetic-code',
  codeVerifier: 'a'.repeat(43),
};

test('OIDC token endpoint transport failures use a fixed exchange error', async () => {
  const canary = 'SYNTHETIC-PRIVATE-TOKEN-ENDPOINT-DETAIL';
  await assert.rejects(
    exchangeOidcAuthorizationCode({ ...request, fetchImpl: async () => { throw new Error(canary); } }),
    (error) => error instanceof OidcTokenError && error.code === 'code_exchange_failed'
      && !error.message.includes(canary) && error.cause === undefined,
  );
});

test('OIDC response stream failures are normalized without retaining provider details', async () => {
  const canary = 'SYNTHETIC-PRIVATE-STREAM-DETAIL';
  const response = {
    ok: true,
    headers: { get: () => null },
    body: {
      getReader: () => ({
        read: async () => { throw new Error(canary); },
        releaseLock() {},
      }),
    },
  };
  await assert.rejects(
    exchangeOidcAuthorizationCode({ ...request, fetchImpl: async () => response }),
    (error) => error instanceof OidcTokenError && error.code === 'invalid_token_response'
      && !error.message.includes(canary) && error.cause === undefined,
  );
});

test('OIDC response status and payload errors remain fixed and bounded', async () => {
  const denied = await exchangeOidcAuthorizationCode({ ...request, fetchImpl: async () => ({ ok: false, body: null }) })
    .catch((error) => error);
  assert.ok(denied instanceof OidcTokenError);
  assert.equal(denied.code, 'code_exchange_failed');

  const malformed = await exchangeOidcAuthorizationCode({ ...request, fetchImpl: async () => new Response('{"error":"synthetic-private-detail"}') })
    .catch((error) => error);
  assert.ok(malformed instanceof OidcTokenError);
  assert.equal(malformed.code, 'missing_id_token');
  assert.equal(malformed.message.includes('synthetic-private-detail'), false);
  assert.equal(malformed.cause, undefined);
});
