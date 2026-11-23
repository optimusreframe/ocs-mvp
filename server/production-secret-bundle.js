import { parseCursorSigningKeyRing } from './cursor-key-ring.js';
import { parseOidcCookieKeyRing } from './auth/oidc-cookie-keyring.js';
import { parseContactChallengeKeyRing } from './notifications/contact-challenge-keyring.js';
import { parsePortalDeliveryEncryptionKeyRing } from './notifications/portal-delivery-keyring.js';
import { parseRateLimitHmacKeyRing } from './rate-limit/keyring.js';
import { consumeVerifiedApplicationDatabaseLogin, isApplicationDatabaseLoginRole } from './production-database-login.js';

const SECRET_PURPOSES = Object.freeze({
  databasePassword: 'postgres-application-password',
  oidcCookieKeyRing: 'oidc-cookie-key-ring',
  rateLimitHmacKeyRing: 'shared-rate-limit-hmac-key-ring',
  cursorSigningKeyRing: 'cursor-signing-key-ring',
  contactChallengeKeyRing: 'contact-challenge-hmac-key-ring',
  portalDeliveryEncryptionKeyRing: 'portal-delivery-aes-256-gcm-key-ring',
});
const DEFAULT_SECRET_READ_TIMEOUT_MS = 10_000;

function invalid() {
  throw new Error('Production secret provider contract is invalid or unavailable.');
}

function assertReferenceMap(secretReferences) {
  if (!secretReferences || typeof secretReferences !== 'object' || Array.isArray(secretReferences)
    || Object.keys(secretReferences).sort().join(',') !== Object.keys(SECRET_PURPOSES).sort().join(',')) invalid();
  const refs = Object.values(secretReferences);
  if (refs.some((value) => typeof value !== 'string' || !value || value.length > 1024
    || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,1023}$/.test(value) || value.includes('..') || value.endsWith('/'))
    || new Set(refs).size !== refs.length) invalid();
}

/** Validate provider shape without reading credentials or opening connections. */
export function assertProductionSecretProvider(provider) {
  if (!provider || typeof provider !== 'object' || Array.isArray(provider) || typeof provider.kind !== 'string'
    || !/^[a-z][a-z0-9-]{1,31}$/.test(provider.kind)
    || ['local-environment', 'local-file', 'in-memory', 'synthetic-test'].includes(provider.kind)
    || typeof provider.readSecret !== 'function') invalid();
  return provider;
}

function copyProviderValue(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || Object.keys(result).sort().join(',') !== 'value,versionId'
    || typeof result.versionId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(result.versionId)
    || !Buffer.isBuffer(result.value) || result.value.length < 1 || result.value.length > 16_384) invalid();
  return Object.freeze({ versionId: result.versionId, value: Buffer.from(result.value) });
}

function exactUtf8(value) {
  const text = value.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(value)) invalid();
  return text;
}

function readDatabasePassword(providerValue) {
  if (providerValue.value.length > 1024) invalid();
  const text = exactUtf8(providerValue.value);
  if (text.includes('\u0000')) invalid();
  return Buffer.from(providerValue.value);
}

function readSecretWithTimeout(provider, request, timeoutMs) {
  const controller = new AbortController();
  let timer;
  let timedOut = false;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('Secret provider request timed out.'));
    }, timeoutMs);
  });
  const read = Promise.resolve().then(() => provider.readSecret(Object.freeze({ ...request, signal: controller.signal })));
  // A provider may ignore abort and resolve after the caller has failed closed.
  // Such a value can no longer be consumed, so clear its mutable bytes as soon
  // as that late response arrives instead of retaining an orphaned secret.
  read.then((result) => {
    if (timedOut && Buffer.isBuffer(result?.value)) result.value.fill(0);
  }, () => {});
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer));
}

function wipeResolvedSecrets(resolved) {
  for (const item of Object.values(resolved)) {
    if (Buffer.isBuffer(item?.value)) item.value.fill(0);
  }
}

function wipeKeyRing(ring) {
  const keys = ring?.keys instanceof Map ? ring.keys.values()
    : ring?.keys && typeof ring.keys === 'object' ? Object.values(ring.keys) : [];
  for (const key of keys) if (Buffer.isBuffer(key)) key.fill(0);
}

/** Clear mutable secret bytes after the runtime that owns a bundle shuts down. */
export function destroyProductionSecretBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') return;
  if (Buffer.isBuffer(bundle.databasePassword)) bundle.databasePassword.fill(0);
  wipeKeyRing(bundle.oidcCookieKeyRing);
  wipeKeyRing(bundle.rateLimitHmacKeyRing);
  wipeKeyRing(bundle.cursorSigningKeyRing);
  wipeKeyRing(bundle.contactChallengeKeyRing);
  wipeKeyRing(bundle.portalDeliveryEncryptionKeyRing);
}

function ringEntries(ring, mapBacked) {
  if (!ring || typeof ring.activeKeyId !== 'string') invalid();
  const entries = mapBacked && ring.keys instanceof Map
    ? [...ring.keys.entries()]
    : !mapBacked && ring.keys && typeof ring.keys === 'object' && !Array.isArray(ring.keys)
      ? Object.entries(ring.keys)
      : null;
  if (!entries || !entries.length || entries.length > 8 || !entries.some(([id]) => id === ring.activeKeyId)
    || entries.some(([id, key]) => typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(id) || !Buffer.isBuffer(key) || key.length !== 32)) invalid();
  return entries;
}

function assertRetainedKeyRing(previous, next, mapBacked) {
  const oldKeys = ringEntries(previous, mapBacked);
  const newKeys = ringEntries(next, mapBacked);
  const newById = new Map(newKeys);
  for (const [keyId, oldKey] of oldKeys) {
    const replacement = newById.get(keyId);
    if (!replacement || !replacement.equals(oldKey)) invalid();
  }
}

/**
 * Enforce only rotations that current consumers can safely verify. Scalar
 * secrets stay fixed until their consumers gain an explicit overlap protocol.
 * Keyrings may stage/promote/roll back only while retaining every old key.
 */
export function assertProductionSecretBundleTransition(previous, next, { previousDatabaseLoginEvidence, nextDatabaseLoginEvidence } = {}) {
  if (!next || !next.versions || typeof next.versions !== 'object') invalid();
  const requiredVersionNames = Object.keys(SECRET_PURPOSES);
  const validateVersions = (versions) => Object.keys(versions).sort().join(',') === [...requiredVersionNames].sort().join(',')
    && requiredVersionNames.every((name) => typeof versions[name] === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(versions[name]));
  if (!validateVersions(next.versions)
    || !Buffer.isBuffer(next.databasePassword) || next.databasePassword.length < 1 || next.databasePassword.length > 1024) invalid();
  ringEntries(next.oidcCookieKeyRing, true);
  ringEntries(next.rateLimitHmacKeyRing, true);
  ringEntries(next.cursorSigningKeyRing, false);
  ringEntries(next.contactChallengeKeyRing, true);
  ringEntries(next.portalDeliveryEncryptionKeyRing, true);
  if (!previous) return Object.freeze({ status: 'initial' });
  if (!previous.versions || !validateVersions(previous.versions)
    || !Buffer.isBuffer(previous.databasePassword)) invalid();

  const previousLoginRole = previous.databaseLoginRole ?? 'ocs_app';
  const nextLoginRole = next.databaseLoginRole ?? 'ocs_app';
  if (!isApplicationDatabaseLoginRole(previousLoginRole) || !isApplicationDatabaseLoginRole(nextLoginRole)) invalid();
  let databaseLoginStatus = 'unchanged';
  if (previousLoginRole === nextLoginRole) {
    if (previous.versions.databasePassword !== next.versions.databasePassword
      || !previous.databasePassword.equals(next.databasePassword)) invalid();
  } else {
    if (previous.versions.databasePassword === next.versions.databasePassword
      || previous.databasePassword.equals(next.databasePassword)
      || !consumeVerifiedApplicationDatabaseLogin(previousDatabaseLoginEvidence, previousLoginRole)
      || !consumeVerifiedApplicationDatabaseLogin(nextDatabaseLoginEvidence, nextLoginRole)) invalid();
    databaseLoginStatus = 'both-logins-verified';
  }
  assertRetainedKeyRing(previous.oidcCookieKeyRing, next.oidcCookieKeyRing, true);
  assertRetainedKeyRing(previous.rateLimitHmacKeyRing, next.rateLimitHmacKeyRing, true);
  assertRetainedKeyRing(previous.cursorSigningKeyRing, next.cursorSigningKeyRing, false);
  assertRetainedKeyRing(previous.contactChallengeKeyRing, next.contactChallengeKeyRing, true);
  assertRetainedKeyRing(previous.portalDeliveryEncryptionKeyRing, next.portalDeliveryEncryptionKeyRing, true);
  return Object.freeze({
    status: 'compatible',
    ...(databaseLoginStatus === 'unchanged' ? {} : { databaseLoginStatus }),
    changedRingVersions: Object.freeze(
      ['oidcCookieKeyRing', 'rateLimitHmacKeyRing', 'cursorSigningKeyRing', 'contactChallengeKeyRing', 'portalDeliveryEncryptionKeyRing']
        .filter((name) => previous.versions[name] !== next.versions[name]),
    ),
  });
}

/**
 * Resolve production secrets through an explicitly injected adapter. This module
 * contains no SDK, credential discovery, network client, or environment fallback.
 */
export async function loadProductionSecretBundle({
  provider,
  secretReferences,
  databaseLoginRole,
  runtime = process.env.OCS_RUNTIME,
  readTimeoutMs = DEFAULT_SECRET_READ_TIMEOUT_MS,
} = {}) {
  if (runtime !== 'production' || !isApplicationDatabaseLoginRole(databaseLoginRole)) invalid();
  if (!Number.isInteger(readTimeoutMs) || readTimeoutMs < 10 || readTimeoutMs > 30_000) invalid();
  assertReferenceMap(secretReferences);
  assertProductionSecretProvider(provider);

  const resolved = Object.create(null);
  try {
    for (const [name, purpose] of Object.entries(SECRET_PURPOSES)) {
      const response = await readSecretWithTimeout(provider, {
        reference: secretReferences[name],
        purpose,
      }, readTimeoutMs);
      resolved[name] = copyProviderValue(response);
    }
  } catch {
    wipeResolvedSecrets(resolved);
    throw new Error('Production secret provider contract is invalid or unavailable.');
  }

  let cursorSigningKeyRing;
  let contactChallengeKeyRing;
  let portalDeliveryEncryptionKeyRing;
  let oidcCookieKeyRing;
  let rateLimitHmacKeyRing;
  let databasePassword;
  try {
    databasePassword = readDatabasePassword(resolved.databasePassword);
    cursorSigningKeyRing = parseCursorSigningKeyRing(exactUtf8(resolved.cursorSigningKeyRing.value));
    contactChallengeKeyRing = parseContactChallengeKeyRing(exactUtf8(resolved.contactChallengeKeyRing.value));
    portalDeliveryEncryptionKeyRing = parsePortalDeliveryEncryptionKeyRing(exactUtf8(resolved.portalDeliveryEncryptionKeyRing.value));
    oidcCookieKeyRing = parseOidcCookieKeyRing(exactUtf8(resolved.oidcCookieKeyRing.value));
    rateLimitHmacKeyRing = parseRateLimitHmacKeyRing(exactUtf8(resolved.rateLimitHmacKeyRing.value));
    if (!cursorSigningKeyRing || Object.keys(cursorSigningKeyRing.keys).length > 8) invalid();
  } catch {
    databasePassword?.fill(0);
    wipeKeyRing(cursorSigningKeyRing);
    wipeKeyRing(contactChallengeKeyRing);
    wipeKeyRing(portalDeliveryEncryptionKeyRing);
    wipeKeyRing(oidcCookieKeyRing);
    wipeKeyRing(rateLimitHmacKeyRing);
    invalid();
  } finally {
    wipeResolvedSecrets(resolved);
  }

  return Object.freeze({
    databaseLoginRole,
    databasePassword,
    oidcCookieKeyRing,
    rateLimitHmacKeyRing,
    cursorSigningKeyRing,
    contactChallengeKeyRing,
    portalDeliveryEncryptionKeyRing,
    versions: Object.freeze(Object.fromEntries(Object.entries(resolved).map(([name, item]) => [name, item.versionId]))),
  });
}
