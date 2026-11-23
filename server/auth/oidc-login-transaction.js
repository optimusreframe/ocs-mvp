import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { STAFF_PLATFORM_AUTH_MAX_AGE_SECONDS } from './session-cookie.js';

const COOKIE_NAME = 'ocs_oidc_tx';
const COOKIE_PATH = '/v1/auth/oidc/callback';
const COOKIE_AAD_PREFIX = 'ocs:oidc-login:v1:';
const COOKIE_KEYRING_MAGIC = Buffer.from('OCS1', 'ascii');
const COOKIE_KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const PURPOSES = new Set(['staff', 'policyholder', 'mitigation']);
const STATE_TTL_SECONDS = 300;
const COOKIE_ENVELOPE_BYTES_MAX = 2048;

export class OidcLoginTransactionError extends Error {
  constructor(code) {
    super('The OIDC login transaction is invalid or expired.');
    this.name = 'OidcLoginTransactionError';
    this.code = code;
  }
}

const fail = (code) => { throw new OidcLoginTransactionError(code); };
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const stateHash = (state) => createHash('sha256').update(state, 'ascii').digest();

function validateHttpsUri(value, code) {
  let url;
  try { url = new URL(value); } catch { fail(code); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) fail(code);
  return url;
}

function cookieKeyForCreation({ cookieKey, cookieKeyRing }) {
  if (cookieKeyRing !== undefined) {
    if (cookieKey !== undefined || !cookieKeyRing || !COOKIE_KEY_ID.test(cookieKeyRing.activeKeyId ?? '')
      || !(cookieKeyRing.keys instanceof Map) || cookieKeyRing.keys.size < 1 || cookieKeyRing.keys.size > 8) fail('invalid_configuration');
    for (const [keyId, key] of cookieKeyRing.keys) {
      if (!COOKIE_KEY_ID.test(keyId) || !Buffer.isBuffer(key) || key.length !== 32) fail('invalid_configuration');
    }
    const key = cookieKeyRing.keys.get(cookieKeyRing.activeKeyId);
    if (!key) fail('invalid_configuration');
    return { key, keyId: cookieKeyRing.activeKeyId };
  }
  if (!Buffer.isBuffer(cookieKey) || cookieKey.length !== 32) fail('invalid_configuration');
  return { key: cookieKey, keyId: null };
}

function validateCreationConfig({ issuer, clientId, authorizationEndpoint, redirectUri, purpose, requiredAcr, cookieKey, cookieKeyRing, randomBytesFn, expiresInSeconds }) {
  validateHttpsUri(issuer, 'invalid_configuration');
  const authorizationUrl = validateHttpsUri(authorizationEndpoint, 'invalid_configuration');
  validateHttpsUri(redirectUri, 'invalid_configuration');
  if (typeof clientId !== 'string' || !clientId || clientId.length > 512) fail('invalid_configuration');
  if (!PURPOSES.has(purpose)) fail('invalid_configuration');
  if (purpose === 'staff' && (typeof requiredAcr !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(requiredAcr))) fail('invalid_configuration');
  cookieKeyForCreation({ cookieKey, cookieKeyRing });
  if (typeof randomBytesFn !== 'function' || !Number.isInteger(expiresInSeconds) || expiresInSeconds < 30 || expiresInSeconds > STATE_TTL_SECONDS) fail('invalid_configuration');
  const reserved = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'nonce', 'code_challenge', 'code_challenge_method', 'max_age', 'acr_values'];
  if (reserved.some((name) => authorizationUrl.searchParams.has(name))) fail('invalid_configuration');
  return { authorizationUrl };
}

function takeRandomBytes(randomBytesFn, count) {
  const bytes = randomBytesFn(count);
  if (!Buffer.isBuffer(bytes) || bytes.length !== count) fail('random_source_failure');
  return bytes;
}

function sealCookie(payload, { purpose, cookieKey, cookieKeyRing, randomBytesFn }) {
  const { key, keyId } = cookieKeyForCreation({ cookieKey, cookieKeyRing });
  const iv = takeRandomBytes(randomBytesFn, 12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${COOKIE_AAD_PREFIX}${purpose}${keyId ? `:${keyId}` : ''}`, 'ascii'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const envelopeBytes = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  const envelope = (keyId
    ? Buffer.concat([COOKIE_KEYRING_MAGIC, Buffer.from([Buffer.byteLength(keyId, 'ascii')]), Buffer.from(keyId, 'ascii'), envelopeBytes])
    : envelopeBytes).toString('base64url');
  if (Buffer.byteLength(envelope, 'ascii') > COOKIE_ENVELOPE_BYTES_MAX) fail('transaction_too_large');
  return envelope;
}

/** Creates the authorization redirect and a sealed, HttpOnly cookie payload. */
export function createOidcLoginTransaction({
  issuer,
  clientId,
  authorizationEndpoint,
  redirectUri,
  purpose,
  cookieKey,
  cookieKeyRing,
  now = Date.now,
  randomBytesFn = randomBytes,
  expiresInSeconds = STATE_TTL_SECONDS,
  requiredAcr,
} = {}) {
  const { authorizationUrl } = validateCreationConfig({ issuer, clientId, authorizationEndpoint, redirectUri, purpose, requiredAcr, cookieKey, cookieKeyRing, randomBytesFn, expiresInSeconds });
  if (typeof now !== 'function') fail('invalid_configuration');
  const state = takeRandomBytes(randomBytesFn, 32).toString('base64url');
  const nonce = takeRandomBytes(randomBytesFn, 32).toString('base64url');
  const codeVerifier = takeRandomBytes(randomBytesFn, 32).toString('base64url');
  const issuedAtMs = now();
  if (!Number.isSafeInteger(issuedAtMs)) fail('invalid_configuration');
  const expiresAtMs = issuedAtMs + expiresInSeconds * 1000;
  const codeChallenge = createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
  authorizationUrl.searchParams.set('response_type', 'code');
  authorizationUrl.searchParams.set('client_id', clientId);
  authorizationUrl.searchParams.set('redirect_uri', redirectUri);
  authorizationUrl.searchParams.set('scope', 'openid');
  authorizationUrl.searchParams.set('state', state);
  authorizationUrl.searchParams.set('nonce', nonce);
  authorizationUrl.searchParams.set('code_challenge', codeChallenge);
  authorizationUrl.searchParams.set('code_challenge_method', 'S256');
  if (purpose === 'staff') {
    authorizationUrl.searchParams.set('max_age', String(STAFF_PLATFORM_AUTH_MAX_AGE_SECONDS));
    authorizationUrl.searchParams.set('acr_values', requiredAcr);
  }
  const cookieValue = sealCookie({ version: 1, issuer, clientId, redirectUri, purpose, state, nonce, codeVerifier, issuedAtMs, expiresAtMs }, { purpose, cookieKey, cookieKeyRing, randomBytesFn });
  return Object.freeze({
    authorizationUrl: authorizationUrl.href,
    cookieName: COOKIE_NAME,
    cookiePath: COOKIE_PATH,
    cookieValue,
    setCookie: `${COOKIE_NAME}=${cookieValue}; Path=${COOKIE_PATH}; Max-Age=${expiresInSeconds}; HttpOnly; Secure; SameSite=Lax`,
    stateHash: stateHash(state),
    purpose,
    expiresAt: new Date(expiresAtMs).toISOString(),
  });
}

/** Persists only a one-time state hash using the restricted DB function. */
export async function beginOidcLoginTransaction({ db, ...options } = {}) {
  if (!db || typeof db.query !== 'function') fail('invalid_configuration');
  const transaction = createOidcLoginTransaction(options);
  const created = await db.query('SELECT app_create_auth_login_transaction($1,$2,$3) AS created', [transaction.stateHash, transaction.purpose, transaction.expiresAt]);
  if (created.rows[0]?.created !== true) fail('transaction_state_collision');
  return transaction;
}

function decryptCookie(cookieValue, { cookieKey, cookieKeyRing, purpose }) {
  if (typeof cookieValue !== 'string' || !cookieValue || Buffer.byteLength(cookieValue, 'ascii') > COOKIE_ENVELOPE_BYTES_MAX || !/^[A-Za-z0-9_-]+$/.test(cookieValue)) fail('invalid_cookie');
  let envelope;
  try { envelope = Buffer.from(cookieValue, 'base64url'); } catch { fail('invalid_cookie'); }
  if (envelope.toString('base64url') !== cookieValue) fail('invalid_cookie');
  let key = cookieKey;
  let keyId = null;
  let offset = 0;
  if (cookieKeyRing !== undefined) {
    if (!envelope.subarray(0, COOKIE_KEYRING_MAGIC.length).equals(COOKIE_KEYRING_MAGIC)
      || envelope.length < COOKIE_KEYRING_MAGIC.length + 1) fail('invalid_cookie');
    const keyIdLength = envelope[COOKIE_KEYRING_MAGIC.length];
    if (keyIdLength < 1 || keyIdLength > 32 || envelope.length < COOKIE_KEYRING_MAGIC.length + 1 + keyIdLength + 12 + 16 + 2) fail('invalid_cookie');
    keyId = envelope.subarray(COOKIE_KEYRING_MAGIC.length + 1, COOKIE_KEYRING_MAGIC.length + 1 + keyIdLength).toString('ascii');
    if (!COOKIE_KEY_ID.test(keyId) || !Buffer.from(keyId, 'ascii').equals(envelope.subarray(COOKIE_KEYRING_MAGIC.length + 1, COOKIE_KEYRING_MAGIC.length + 1 + keyIdLength))) fail('invalid_cookie');
    key = cookieKeyRing?.keys instanceof Map ? cookieKeyRing.keys.get(keyId) : null;
    if (!Buffer.isBuffer(key) || key.length !== 32) fail('invalid_cookie');
    offset = COOKIE_KEYRING_MAGIC.length + 1 + keyIdLength;
  } else if (!Buffer.isBuffer(cookieKey) || cookieKey.length !== 32) fail('invalid_configuration');
  if (envelope.length - offset < 12 + 16 + 2) fail('invalid_cookie');
  const iv = envelope.subarray(offset, offset + 12);
  const tag = envelope.subarray(offset + 12, offset + 28);
  const ciphertext = envelope.subarray(offset + 28);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${COOKIE_AAD_PREFIX}${purpose}${keyId ? `:${keyId}` : ''}`, 'ascii'));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const payload = JSON.parse(plaintext);
    if (!isRecord(payload)) fail('invalid_cookie');
    return payload;
  } catch {
    fail('invalid_cookie');
  }
}

function sameTextConstantTime(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

/** Atomically validates and consumes a callback transaction exactly once. */
export async function consumeOidcLoginTransaction({
  db,
  cookieValue,
  state,
  issuer,
  clientId,
  redirectUri,
  purpose,
  cookieKey,
  cookieKeyRing,
  now = Date.now,
} = {}) {
  if (!db || typeof db.query !== 'function' || !PURPOSES.has(purpose) || typeof now !== 'function') fail('invalid_configuration');
  cookieKeyForCreation({ cookieKey, cookieKeyRing });
  const payload = decryptCookie(cookieValue, { cookieKey, cookieKeyRing, purpose });
  if (payload.version !== 1 || payload.issuer !== issuer || payload.clientId !== clientId || payload.redirectUri !== redirectUri || payload.purpose !== purpose) fail('transaction_mismatch');
  if (!sameTextConstantTime(payload.state, state)) fail('state_mismatch');
  if (typeof payload.nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(payload.nonce) || typeof payload.codeVerifier !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(payload.codeVerifier)) fail('invalid_cookie');
  const nowMs = now();
  if (!Number.isSafeInteger(nowMs)) fail('invalid_configuration');
  if (!Number.isSafeInteger(payload.issuedAtMs) || !Number.isSafeInteger(payload.expiresAtMs) || payload.expiresAtMs <= nowMs || payload.issuedAtMs > nowMs || payload.expiresAtMs - payload.issuedAtMs > STATE_TTL_SECONDS * 1000) fail('transaction_expired');
  const result = await db.query('SELECT app_consume_auth_login_transaction($1,$2) AS consumed', [stateHash(state), purpose]);
  if (result.rows[0]?.consumed !== true) fail('transaction_replayed_or_expired');
  return Object.freeze({ issuer, clientId, redirectUri, purpose, nonce: payload.nonce, codeVerifier: payload.codeVerifier, expiresAt: new Date(payload.expiresAtMs).toISOString() });
}

/** Reject duplicate cookie names to avoid parser disagreement. */
export function oidcLoginCookieFromHeader(cookieHeader) {
  if (typeof cookieHeader !== 'string' || cookieHeader.length > 8192) return null;
  const matches = cookieHeader.split(';').map((item) => item.trim()).filter((item) => item.startsWith(`${COOKIE_NAME}=`));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(COOKIE_NAME.length + 1);
  return /^[A-Za-z0-9_-]+$/.test(value) && Buffer.byteLength(value, 'ascii') <= COOKIE_ENVELOPE_BYTES_MAX ? value : null;
}
