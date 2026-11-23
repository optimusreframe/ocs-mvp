import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { STAFF_PLATFORM_AUTH_MAX_AGE_SECONDS } from './session-cookie.js';

const MAX_TOKEN_BYTES = 16 * 1024;
const MAX_JWKS_BYTES = 256 * 1024;
const MAX_JWKS_KEYS = 50;

export class OidcTokenError extends Error {
  constructor(code) {
    super('The OIDC ID token could not be verified.');
    this.name = 'OidcTokenError';
    this.code = code;
  }
}

const fail = (code) => { throw new OidcTokenError(code); };
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function decodeJsonPart(part, code) {
  try {
    if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) fail(code);
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    if (!isRecord(value)) fail(code);
    return value;
  } catch {
    fail(code);
  }
}

function validateConfig({ issuer, audience, trustedAudiences, jwksUri, requiredAcr, requiredAmr, clockToleranceSeconds, requestTimeoutMs, unknownKidRefreshIntervalMs }) {
  let issuerUrl;
  let jwksUrl;
  try {
    issuerUrl = new URL(issuer);
    jwksUrl = new URL(jwksUri);
  } catch {
    fail('invalid_configuration');
  }
  if (issuerUrl.protocol !== 'https:' || issuerUrl.username || issuerUrl.password || issuerUrl.search || issuerUrl.hash) fail('invalid_configuration');
  if (jwksUrl.protocol !== 'https:' || jwksUrl.username || jwksUrl.password || jwksUrl.hash) fail('invalid_configuration');
  if (typeof audience !== 'string' || !audience || audience.length > 512) fail('invalid_configuration');
  if (!Array.isArray(trustedAudiences) || trustedAudiences.length > 20 || trustedAudiences.some((value) => typeof value !== 'string' || !value || value.length > 512)) fail('invalid_configuration');
  if (typeof requiredAcr !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(requiredAcr)) fail('invalid_configuration');
  if (!Array.isArray(requiredAmr) || requiredAmr.length < 1 || requiredAmr.length > 10
    || requiredAmr.some((value) => typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(value))
    || new Set(requiredAmr).size !== requiredAmr.length) fail('invalid_configuration');
  if (!Number.isInteger(clockToleranceSeconds) || clockToleranceSeconds < 0 || clockToleranceSeconds > 300) fail('invalid_configuration');
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 100 || requestTimeoutMs > 15000) fail('invalid_configuration');
  if (!Number.isInteger(unknownKidRefreshIntervalMs) || unknownKidRefreshIntervalMs < 0 || unknownKidRefreshIntervalMs > 300000) fail('invalid_configuration');
  return { issuer, jwksUri: jwksUrl.href, requiredAcr, requiredAmr: Object.freeze([...requiredAmr]) };
}

async function loadJwks({ jwksUri, fetchImpl, requestTimeoutMs }) {
  let response;
  try {
    response = await fetchImpl(jwksUri, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    fail('jwks_unavailable');
  }
  if (!response?.ok) fail('jwks_unavailable');
  const declaredLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JWKS_BYTES) fail('invalid_jwks');
  let body;
  try {
    const reader = response.body?.getReader?.();
    if (!reader) fail('invalid_jwks');
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        size += chunk.length;
        if (size > MAX_JWKS_BYTES) {
          await reader.cancel().catch(() => {});
          fail('invalid_jwks');
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock();
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    body = JSON.parse(text);
  } catch (error) {
    if (error instanceof OidcTokenError) throw error;
    fail('invalid_jwks');
  }
  if (!isRecord(body) || !Array.isArray(body.keys) || body.keys.length > MAX_JWKS_KEYS) fail('invalid_jwks');
  return body.keys;
}

function selectRsaSigningKey(keys, kid) {
  const matches = keys.filter((key) => isRecord(key) && key.kid === kid);
  if (matches.length !== 1) fail('signing_key_not_found');
  const key = matches[0];
  if (key.kty !== 'RSA' || typeof key.n !== 'string' || typeof key.e !== 'string') fail('unsupported_signing_key');
  if (key.use !== undefined && key.use !== 'sig') fail('unsupported_signing_key');
  if (key.alg !== undefined && key.alg !== 'RS256') fail('unsupported_signing_key');
  if (key.key_ops !== undefined && (!Array.isArray(key.key_ops) || !key.key_ops.includes('verify'))) fail('unsupported_signing_key');
  try {
    const publicKey = createPublicKey({ key, format: 'jwk' });
    if ((publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) fail('unsupported_signing_key');
    return publicKey;
  } catch {
    fail('unsupported_signing_key');
  }
}

/**
 * Build a verifier for one explicitly trusted OIDC issuer and client.
 * The caller must still bind the verified subject to a local OCS principal and
 * consume `nonce` as a one-time value in its browser login/session flow.
 */
export function createOidcIdTokenVerifier({
  issuer,
  audience,
  trustedAudiences = [],
  jwksUri,
  requiredAcr,
  requiredAmr,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  clockToleranceSeconds = 60,
  requestTimeoutMs = 5000,
  jwksCacheTtlMs = 300000,
  unknownKidRefreshIntervalMs = 30000,
} = {}) {
  const config = validateConfig({ issuer, audience, trustedAudiences, jwksUri, requiredAcr, requiredAmr, clockToleranceSeconds, requestTimeoutMs, unknownKidRefreshIntervalMs });
  const permittedAudiences = new Set([audience, ...trustedAudiences]);
  if (typeof fetchImpl !== 'function' || typeof now !== 'function') fail('invalid_configuration');
  if (!Number.isInteger(jwksCacheTtlMs) || jwksCacheTtlMs < 0 || jwksCacheTtlMs > 3600000) fail('invalid_configuration');
  let cachedKeys;
  let cacheExpiresAt = 0;
  let lastJwksFetchAt = Number.NEGATIVE_INFINITY;
  let jwksLoadPromise;

  async function keyFor(kid) {
    if (cachedKeys && now() < cacheExpiresAt) {
      const cached = cachedKeys.filter((key) => isRecord(key) && key.kid === kid);
      if (cached.length === 1) return selectRsaSigningKey(cachedKeys, kid);
      if (now() - lastJwksFetchAt < unknownKidRefreshIntervalMs) fail('signing_key_not_found');
    } else if (cachedKeys && now() - lastJwksFetchAt < unknownKidRefreshIntervalMs) {
      const knownKid = cachedKeys.some((key) => isRecord(key) && key.kid === kid);
      if (!knownKid) fail('signing_key_not_found');
    }
    if (!jwksLoadPromise) {
      lastJwksFetchAt = now();
      jwksLoadPromise = loadJwks({ ...config, fetchImpl, requestTimeoutMs }).then((keys) => {
        cachedKeys = keys;
        cacheExpiresAt = now() + jwksCacheTtlMs;
        return keys;
      }).finally(() => { jwksLoadPromise = undefined; });
    }
    const keys = await jwksLoadPromise;
    return selectRsaSigningKey(keys, kid);
  }

  return async function verifyOidcIdToken({ idToken, nonce } = {}) {
    if (typeof idToken !== 'string' || Buffer.byteLength(idToken, 'utf8') > MAX_TOKEN_BYTES) fail('invalid_token');
    if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 512) fail('invalid_nonce');
    const parts = idToken.split('.');
    if (parts.length !== 3 || parts.some((part) => !part)) fail('invalid_token');
    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const header = decodeJsonPart(encodedHeader, 'invalid_token');
    const claims = decodeJsonPart(encodedPayload, 'invalid_token');
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length < 1 || header.kid.length > 256 || header.crit !== undefined || header.jku !== undefined || header.x5u !== undefined || (header.typ !== undefined && header.typ !== 'JWT')) fail('unsupported_token');
    if (claims.iss !== config.issuer) fail('issuer_mismatch');
    if (typeof claims.sub !== 'string' || !/^[\x20-\x7E]{1,255}$/.test(claims.sub)) fail('invalid_subject');
    const audiences = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
    if (!Array.isArray(audiences) || !audiences.length || audiences.some((value) => typeof value !== 'string' || !permittedAudiences.has(value)) || !audiences.includes(audience)) fail('audience_mismatch');
    if (audiences.length > 1 && (typeof claims.azp !== 'string' || claims.azp !== audience)) fail('authorized_party_mismatch');
    if (claims.azp !== undefined && claims.azp !== audience) fail('authorized_party_mismatch');
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) fail('invalid_expiration');
    const nowSeconds = Math.floor(now() / 1000);
    if (claims.exp <= nowSeconds - clockToleranceSeconds) fail('token_expired');
    if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || claims.nbf > nowSeconds + clockToleranceSeconds)) fail('token_not_yet_valid');
    if (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > nowSeconds + clockToleranceSeconds || claims.iat >= claims.exp) fail('invalid_issued_at');
    if (typeof claims.auth_time !== 'number' || !Number.isFinite(claims.auth_time) || claims.auth_time < 0
      || claims.auth_time > nowSeconds + clockToleranceSeconds
      || nowSeconds - claims.auth_time > STAFF_PLATFORM_AUTH_MAX_AGE_SECONDS + clockToleranceSeconds) fail('authentication_too_old');
    if (claims.acr !== config.requiredAcr) fail('assurance_level_mismatch');
    if (!Array.isArray(claims.amr) || claims.amr.length > 20 || new Set(claims.amr).size !== claims.amr.length
      || claims.amr.some((value) => typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(value))
      || !config.requiredAmr.every((value) => claims.amr.includes(value))) fail('authentication_method_mismatch');
    if (claims.nonce !== nonce) fail('nonce_mismatch');
    let signature;
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(encodedSignature)) fail('invalid_token');
      signature = Buffer.from(encodedSignature, 'base64url');
    } catch {
      fail('invalid_token');
    }
    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii');
    const key = await keyFor(header.kid);
    let validSignature = false;
    try { validSignature = verifySignature('RSA-SHA256', signingInput, key, signature); } catch { fail('invalid_signature'); }
    if (!validSignature) fail('invalid_signature');
    return Object.freeze({ issuer: config.issuer, subject: claims.sub, audience, issuedAt: claims.iat, authenticatedAt: new Date(claims.auth_time * 1000).toISOString(), acr: claims.acr, amr: Object.freeze([...claims.amr]), expiresAt: claims.exp });
  };
}
