import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { createOidcIdTokenVerifier, OidcTokenError } from '../auth/oidc-id-token.js';

const issuer = 'https://identity.example.invalid';
const audience = 'ocs-web-demo-client';
const requiredAcr = 'ocs-test-mfa';
const requiredAmr = ['mfa'];
const nonce = 'synthetic-nonce-0123456789';
const nowMs = 1_800_000_000_000;
const nowSeconds = Math.floor(nowMs / 1000);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const rotated = generateKeyPairSync('rsa', { modulusLength: 2048 });
const toBase64Url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function jwkFor(key, kid) {
  return { ...key.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256', key_ops: ['verify'] };
}

const keyA = jwkFor(publicKey, 'synthetic-key-a');
const keyB = jwkFor(rotated.publicKey, 'synthetic-key-b');

function makeToken({ header = {}, claims = {}, signer = privateKey } = {}) {
  const encodedHeader = toBase64Url({ alg: 'RS256', typ: 'JWT', kid: 'synthetic-key-a', ...header });
  const encodedClaims = toBase64Url({
    iss: issuer,
    sub: 'synthetic-subject-a',
    aud: audience,
    exp: nowSeconds + 600,
    iat: nowSeconds - 30,
    auth_time: nowSeconds - 30,
    acr: requiredAcr,
    amr: ['pwd', 'mfa'],
    nonce,
    ...claims,
  });
  const input = `${encodedHeader}.${encodedClaims}`;
  const sign = createSign('RSA-SHA256');
  sign.update(input);
  sign.end();
  return `${input}.${sign.sign(signer).toString('base64url')}`;
}

function responseFor(keys) {
  const body = JSON.stringify({ keys });
  return new Response(body, { status: 200, headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) } });
}

function makeVerifier({ keys = [keyA], fetchImpl, config = {} } = {}) {
  let fetchCount = 0;
  const fetchKeys = fetchImpl ?? (async () => { fetchCount += 1; return responseFor(keys); });
  return {
    verify: createOidcIdTokenVerifier({ issuer, audience, jwksUri: `${issuer}/.well-known/jwks.json`, requiredAcr, requiredAmr, fetchImpl: fetchKeys, now: () => nowMs, ...config }),
    get fetchCount() { return fetchCount; },
  };
}

test('OIDC ID token verifier accepts trusted claims and caches explicit JWKS keys', async () => {
  const verifier = makeVerifier();
  const token = makeToken();
  const first = await verifier.verify({ idToken: token, nonce });
  const second = await verifier.verify({ idToken: token, nonce });
  assert.deepEqual(first, { issuer, subject: 'synthetic-subject-a', audience, issuedAt: nowSeconds - 30, authenticatedAt:new Date((nowSeconds-30)*1000).toISOString(), acr: requiredAcr, amr: ['pwd', 'mfa'], expiresAt: nowSeconds + 600 });
  assert.deepEqual(second, first);
  assert.equal(verifier.fetchCount, 1);
  assert.equal(Object.isFrozen(first), true);
});

test('OIDC ID token verifier refreshes an expired known key even while unknown-kid refresh is throttled', async () => {
  let clock = nowMs;
  let fetchCount = 0;
  const verifier = makeVerifier({
    fetchImpl: async () => { fetchCount += 1; return responseFor([keyA]); },
    config: { now: () => clock, jwksCacheTtlMs: 1000, unknownKidRefreshIntervalMs: 30000 },
  });
  const token = makeToken();

  await verifier.verify({ idToken: token, nonce });
  assert.equal(fetchCount, 1);
  clock += 1000;
  const refreshed = await verifier.verify({ idToken: token, nonce });
  assert.equal(refreshed.subject, 'synthetic-subject-a');
  assert.equal(fetchCount, 2);
});

test('OIDC ID token verifier does not let an expired cache amplify unknown-kid refreshes', async () => {
  let clock = nowMs;
  let fetchCount = 0;
  const verifier = makeVerifier({
    fetchImpl: async () => { fetchCount += 1; return responseFor([keyA]); },
    config: { now: () => clock, jwksCacheTtlMs: 1000, unknownKidRefreshIntervalMs: 30000 },
  });
  await verifier.verify({ idToken: makeToken(), nonce });
  clock += 1000;
  const unknownKidToken = makeToken({ header: { kid: 'synthetic-unknown-key' } });

  await assert.rejects(verifier.verify({ idToken: unknownKidToken, nonce }), (error) => error instanceof OidcTokenError && error.code === 'signing_key_not_found');
  assert.equal(fetchCount, 1, 'expired-cache unknown keys remain subject to the JWKS refresh throttle');
});

test('OIDC ID token verifier shares one JWKS refresh across concurrent known-key validations', async () => {
  let clock = nowMs;
  let fetchCount = 0;
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
  const verifier = makeVerifier({
    fetchImpl: async () => {
      fetchCount += 1;
      if (fetchCount === 2) await refreshGate;
      return responseFor([keyA]);
    },
    config: { now: () => clock, jwksCacheTtlMs: 1000, unknownKidRefreshIntervalMs: 30000 },
  });
  const token = makeToken();
  await verifier.verify({ idToken: token, nonce });
  clock += 1000;

  const pending = [verifier.verify({ idToken: token, nonce }), verifier.verify({ idToken: token, nonce }), verifier.verify({ idToken: token, nonce })];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCount, 2, 'concurrent validations should share one in-flight JWKS refresh');
  releaseRefresh();
  const identities = await Promise.all(pending);
  assert.deepEqual(identities.map(({ subject }) => subject), ['synthetic-subject-a', 'synthetic-subject-a', 'synthetic-subject-a']);
  assert.equal(fetchCount, 2);
});

test('OIDC ID token verifier rejects invalid claims before loading a signing key', async () => {
  const failures = [
    [makeToken({ claims: { iss: 'https://attacker.example.invalid' } }), nonce, 'issuer_mismatch'],
    [makeToken({ claims: { aud: 'other-client' } }), nonce, 'audience_mismatch'],
    [makeToken({ claims: { exp: nowSeconds - 120 } }), nonce, 'token_expired'],
    [makeToken({ claims: { nbf: nowSeconds + 120 } }), nonce, 'token_not_yet_valid'],
    [makeToken({ claims: { iat: nowSeconds + 120 } }), nonce, 'invalid_issued_at'],
    [makeToken({ claims: { auth_time: nowSeconds - 400 } }), nonce, 'authentication_too_old'],
    [makeToken({ claims: { auth_time: undefined } }), nonce, 'authentication_too_old'],
    [makeToken({ claims: { acr: 'ocs-password-only' } }), nonce, 'assurance_level_mismatch'],
    [makeToken({ claims: { amr: ['pwd'] } }), nonce, 'authentication_method_mismatch'],
    [makeToken({ claims: { amr: 'mfa' } }), nonce, 'authentication_method_mismatch'],
    [makeToken({ claims: { amr: ['mfa', 'mfa'] } }), nonce, 'authentication_method_mismatch'],
    [makeToken(), 'another-synthetic-nonce-012345', 'nonce_mismatch'],
    [makeToken({ claims: { aud: [audience, 'untrusted-audience'] } }), nonce, 'audience_mismatch'],
    [makeToken({ claims: { aud: [audience, 'untrusted-audience'], azp: 'other-client' } }), nonce, 'audience_mismatch'],
    [makeToken({ header: { alg: 'none' } }), nonce, 'unsupported_token'],
    [makeToken({ claims: { sub: 'non-ascii-ñ' } }), nonce, 'invalid_subject'],
  ];
  for (const [idToken, expectedNonce, expectedCode] of failures) {
    const verifier = makeVerifier();
    await assert.rejects(verifier.verify({ idToken, nonce: expectedNonce }), (error) => error instanceof OidcTokenError && error.code === expectedCode);
    assert.equal(verifier.fetchCount, 0, `${expectedCode} must fail before requesting JWKS`);
  }
});

test('OIDC ID token verifier permits only configured additional audiences with the expected authorized party', async () => {
  const token = makeToken({ claims: { aud: [audience, 'trusted-downstream'], azp: audience } });
  const verifier = makeVerifier({ config: { trustedAudiences: ['trusted-downstream'] } });
  assert.equal((await verifier.verify({ idToken: token, nonce })).subject, 'synthetic-subject-a');
  const missingAzp = makeVerifier({ config: { trustedAudiences: ['trusted-downstream'] } });
  await assert.rejects(missingAzp.verify({ idToken: makeToken({ claims: { aud: [audience, 'trusted-downstream'] } }), nonce }), (error) => error instanceof OidcTokenError && error.code === 'authorized_party_mismatch');
});

test('OIDC ID token verifier rejects an invalid signature and refreshes JWKS for key rotation', async () => {
  const invalidSignatureVerifier = makeVerifier();
  await assert.rejects(invalidSignatureVerifier.verify({ idToken: makeToken({ signer: rotated.privateKey }), nonce }), (error) => error instanceof OidcTokenError && error.code === 'invalid_signature');

  let fetchCount = 0;
  let clock = nowMs;
  const rotatingVerifier = makeVerifier({ fetchImpl: async () => {
    fetchCount += 1;
    return responseFor(fetchCount === 1 ? [keyA] : [keyA, keyB]);
  }, config: { now: () => clock, unknownKidRefreshIntervalMs: 1000 } });
  await rotatingVerifier.verify({ idToken: makeToken(), nonce });
  const rotatedToken = makeToken({ header: { kid: 'synthetic-key-b' }, signer: rotated.privateKey, claims: { sub: 'synthetic-subject-b' } });
  await assert.rejects(rotatingVerifier.verify({ idToken: rotatedToken, nonce }), (error) => error instanceof OidcTokenError && error.code === 'signing_key_not_found');
  assert.equal(fetchCount, 1, 'unknown token key identifiers cannot force repeated JWKS downloads');
  clock += 1000;
  const verified = await rotatingVerifier.verify({ idToken: rotatedToken, nonce });
  assert.equal(verified.subject, 'synthetic-subject-b');
  assert.equal(fetchCount, 2);
});

test('OIDC verifier only accepts explicitly configured HTTPS issuer and JWKS URLs', () => {
  assert.throws(() => createOidcIdTokenVerifier({ issuer: 'http://identity.example.invalid', audience, jwksUri: `${issuer}/keys` }), (error) => error instanceof OidcTokenError && error.code === 'invalid_configuration');
  assert.throws(() => createOidcIdTokenVerifier({ issuer, audience, jwksUri: 'http://identity.example.invalid/keys' }), (error) => error instanceof OidcTokenError && error.code === 'invalid_configuration');
  assert.throws(() => createOidcIdTokenVerifier({ issuer, audience, jwksUri: `${issuer}/keys`, requiredAcr, requiredAmr: [] }), (error) => error instanceof OidcTokenError && error.code === 'invalid_configuration');
});

test('OIDC ID token verifier rejects attacker-selected key URLs and bounds remote JWKS response size', async () => {
  const verifier = makeVerifier();
  await assert.rejects(verifier.verify({ idToken: makeToken({ header: { jku: 'https://attacker.example.invalid/keys' } }), nonce }), (error) => error instanceof OidcTokenError && error.code === 'unsupported_token');
  assert.equal(verifier.fetchCount, 0);

  const oversizedBody = JSON.stringify({ keys: [keyA], extra: 'x'.repeat(300_000) });
  const oversized = makeVerifier({ fetchImpl: async () => new Response(oversizedBody, { status: 200 }) });
  await assert.rejects(oversized.verify({ idToken: makeToken(), nonce }), (error) => error instanceof OidcTokenError && error.code === 'invalid_jwks');
});
