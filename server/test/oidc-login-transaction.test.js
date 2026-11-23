import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { beginOidcLoginTransaction, consumeOidcLoginTransaction, createOidcLoginTransaction, OidcLoginTransactionError, oidcLoginCookieFromHeader } from '../auth/oidc-login-transaction.js';
import { parseOidcCookieKeyRing } from '../auth/oidc-cookie-keyring.js';

const cookieKey = Buffer.alloc(32, 0x5a);
const base = {
  issuer: 'https://identity.example.invalid',
  clientId: 'ocs-synthetic-client',
  authorizationEndpoint: 'https://identity.example.invalid/authorize',
  redirectUri: 'https://ocs.example.invalid/v1/auth/oidc/callback',
  purpose: 'staff',
  requiredAcr: 'ocs-test-mfa',
  cookieKey,
  now: () => 1_800_000_000_000,
};

test('OIDC login start creates state, nonce, PKCE S256 challenge, and a secure sealed cookie', () => {
  const transaction = createOidcLoginTransaction(base);
  const url = new URL(transaction.authorizationUrl);
  const state = url.searchParams.get('state');
  const nonce = url.searchParams.get('nonce');
  const challenge = url.searchParams.get('code_challenge');
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'openid');
  assert.equal(url.searchParams.get('max_age'), '300', 'staff authentication requests require recent identity-provider authentication');
  assert.equal(url.searchParams.get('acr_values'), base.requiredAcr, 'the identity provider receives the configured assurance policy');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), base.redirectUri);
  assert.equal(url.searchParams.has('code_verifier'), false);
  assert.deepEqual(transaction.stateHash, createHash('sha256').update(state, 'ascii').digest());
  assert.match(transaction.setCookie, /^ocs_oidc_tx=[A-Za-z0-9_-]+; Path=\/v1\/auth\/oidc\/callback; Max-Age=300; HttpOnly; Secure; SameSite=Lax$/);
  assert.equal(oidcLoginCookieFromHeader(`other=demo; ${transaction.cookieName}=${transaction.cookieValue}`), transaction.cookieValue);
  assert.equal(oidcLoginCookieFromHeader(`${transaction.cookieName}=${transaction.cookieValue}; ${transaction.cookieName}=duplicate`), null);
  assert.equal(oidcLoginCookieFromHeader(`${transaction.cookieName}=${transaction.cookieValue}; unrelated=${'x'.repeat(9000)}`), null);
});

test('OIDC login transaction start stores only a state hash through the restricted database function', async () => {
  const calls = [];
  const db = { query: async (...args) => { calls.push(args); return { rows: [{ created: true }] }; } };
  const transaction = await beginOidcLoginTransaction({ db, ...base, randomBytesFn: randomBytes });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'SELECT app_create_auth_login_transaction($1,$2,$3) AS created');
  assert.equal(calls[0][1][0].length, 32);
  assert.equal(calls[0][1][1], 'staff');
  assert.equal(calls[0][1][2], transaction.expiresAt);
  assert.equal(JSON.stringify(calls).includes(transaction.cookieValue), false);
});

test('OIDC callback checks cookie, exact state, purpose, config, expiry, then atomically consumes state once', async () => {
  const start = createOidcLoginTransaction(base);
  const url = new URL(start.authorizationUrl);
  const state = url.searchParams.get('state');
  const dbCalls = [];
  let consumed = false;
  const db = { query: async (...args) => {
    dbCalls.push(args);
    if (args[0].startsWith('SELECT app_consume')) {
      const canConsume = !consumed && args[1][1] === 'staff';
      consumed ||= canConsume;
      return { rows: [{ consumed: canConsume }] };
    }
    throw new Error('unexpected database operation');
  } };
  const common = { db, cookieValue: start.cookieValue, state, ...base };
  await assert.rejects(consumeOidcLoginTransaction({ ...common, state: `${state}x` }), (error) => error instanceof OidcLoginTransactionError && error.code === 'state_mismatch');
  await assert.rejects(consumeOidcLoginTransaction({ ...common, purpose: 'policyholder' }), (error) => error instanceof OidcLoginTransactionError && error.code === 'invalid_cookie');
  const callback = await consumeOidcLoginTransaction(common);
  assert.equal(callback.issuer, base.issuer);
  assert.equal(callback.clientId, base.clientId);
  assert.equal(callback.redirectUri, base.redirectUri);
  assert.equal(callback.purpose, 'staff');
  assert.equal(callback.nonce, url.searchParams.get('nonce'));
  assert.match(callback.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(dbCalls.length, 1);
  assert.deepEqual(dbCalls[0][1], [start.stateHash, 'staff']);
  await assert.rejects(consumeOidcLoginTransaction(common), (error) => error instanceof OidcLoginTransactionError && error.code === 'transaction_replayed_or_expired');
});

test('OIDC callback rejects tampered, expired, or configuration-mismatched transactions before consuming state', async () => {
  const start = createOidcLoginTransaction(base);
  const state = new URL(start.authorizationUrl).searchParams.get('state');
  let calls = 0;
  const db = { query: async () => { calls += 1; return { rows: [{ consumed: true }] }; } };
  const common = { db, cookieValue: start.cookieValue, state, ...base };
  await assert.rejects(consumeOidcLoginTransaction({ ...common, cookieValue: `${start.cookieValue}A` }), (error) => error instanceof OidcLoginTransactionError && error.code === 'invalid_cookie');
  await assert.rejects(consumeOidcLoginTransaction({ ...common, clientId: 'other-client' }), (error) => error instanceof OidcLoginTransactionError && error.code === 'transaction_mismatch');
  await assert.rejects(consumeOidcLoginTransaction({ ...common, now: () => 1_800_000_301_000 }), (error) => error instanceof OidcLoginTransactionError && error.code === 'transaction_expired');
  assert.equal(calls, 0);
});

test('OIDC transaction config and authorization endpoints must be explicit HTTPS URLs', () => {
  assert.throws(() => createOidcLoginTransaction({ ...base, issuer: 'http://identity.example.invalid' }), (error) => error instanceof OidcLoginTransactionError && error.code === 'invalid_configuration');
  assert.throws(() => createOidcLoginTransaction({ ...base, authorizationEndpoint: 'https://identity.example.invalid/authorize?state=attacker' }), (error) => error instanceof OidcLoginTransactionError && error.code === 'invalid_configuration');
  assert.throws(() => createOidcLoginTransaction({ ...base, cookieKey: Buffer.alloc(31) }), (error) => error instanceof OidcLoginTransactionError && error.code === 'invalid_configuration');
  assert.throws(() => createOidcLoginTransaction(Object.fromEntries(Object.entries(base).filter(([key]) => key !== 'requiredAcr'))), (error) => error instanceof OidcLoginTransactionError && error.code === 'invalid_configuration');
});

test('OIDC cookie keyring seals the active key ID and keeps pending transactions readable across promotion and rollback', async () => {
  const v1 = randomBytes(32);
  const v2 = randomBytes(32);
  const staged = { activeKeyId: 'v1', keys: new Map([['v1', v1], ['v2', v2]]) };
  const start = createOidcLoginTransaction({ ...base, cookieKey: undefined, cookieKeyRing: staged });
  const bytes = Buffer.from(start.cookieValue, 'base64url');
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'OCS1');
  assert.equal(bytes[4], 2);
  assert.equal(bytes.subarray(5, 7).toString('ascii'), 'v1');

  const state = new URL(start.authorizationUrl).searchParams.get('state');
  const db = { query: async () => ({ rows: [{ consumed: true }] }) };
  const promoted = { activeKeyId: 'v2', keys: new Map([['v1', v1], ['v2', v2]]) };
  const promotedStart = createOidcLoginTransaction({ ...base, cookieKey: undefined, cookieKeyRing: promoted });
  const promotedState = new URL(promotedStart.authorizationUrl).searchParams.get('state');
  const callbackAfterPromotion = await consumeOidcLoginTransaction({ db, cookieValue: promotedStart.cookieValue, state: promotedState, ...base, cookieKey: undefined, cookieKeyRing: promoted });
  assert.equal(callbackAfterPromotion.purpose, 'staff');

  const rolledBack = { activeKeyId: 'v1', keys: new Map([['v1', v1], ['v2', v2]]) };
  const callbackAfterRollback = await consumeOidcLoginTransaction({ db, cookieValue: promotedStart.cookieValue, state: promotedState, ...base, cookieKey: undefined, cookieKeyRing: rolledBack });
  assert.equal(callbackAfterRollback.nonce, new URL(promotedStart.authorizationUrl).searchParams.get('nonce'));

  let databaseCalls = 0;
  const tamperedKeyIdBytes = Buffer.from(promotedStart.cookieValue, 'base64url');
  tamperedKeyIdBytes[6] = '1'.charCodeAt(0);
  const tamperedKeyId = tamperedKeyIdBytes.toString('base64url');
  await assert.rejects(consumeOidcLoginTransaction({ db: { query: async () => { databaseCalls += 1; return { rows: [{ consumed: true }] }; } }, cookieValue: tamperedKeyId, state: promotedState, ...base, cookieKey: undefined, cookieKeyRing: rolledBack }), error => error instanceof OidcLoginTransactionError && error.code === 'invalid_cookie');
  const missingPreviousKey = { activeKeyId: 'v1', keys: new Map([['v1', v1]]) };
  await assert.rejects(consumeOidcLoginTransaction({ db: { query: async () => { databaseCalls += 1; return { rows: [{ consumed: true }] }; } }, cookieValue: promotedStart.cookieValue, state: promotedState, ...base, cookieKey: undefined, cookieKeyRing: missingPreviousKey }), error => error instanceof OidcLoginTransactionError && error.code === 'invalid_cookie');
  assert.equal(databaseCalls, 0, 'a missing key ID fails before state is consumed');

  const serialized = JSON.stringify({ activeKeyId: 'v2', keys: { v1: v1.toString('base64url'), v2: v2.toString('base64url') } });
  assert.equal(parseOidcCookieKeyRing(serialized).activeKeyId, 'v2');
  assert.throws(() => parseOidcCookieKeyRing(JSON.stringify({ activeKeyId: 'v1', keys: { v1: Buffer.alloc(16).toString('base64url') } })), /OIDC cookie key ring/);
});
