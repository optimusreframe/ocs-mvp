import { parseBackupEncryptionKeyRing } from '../db/backup-keyring.js';
import { listProviderCursorKeyIds } from './provider-cursor-repository.js';

const MAX_SECRET_BYTES = 4096;
const DEFAULT_READ_TIMEOUT_MS = 10_000;

function invalid() {
  throw new Error('Provider cursor key provider contract is invalid or unavailable.');
}

function validReference(reference) {
  return typeof reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,1023}$/.test(reference)
    && !reference.includes('..') && !reference.endsWith('/');
}

function externalProvider(provider) {
  return provider && typeof provider === 'object' && !Array.isArray(provider)
    && typeof provider.kind === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(provider.kind)
    && !['local-environment', 'local-file', 'in-memory', 'synthetic-test'].includes(provider.kind)
    && typeof provider.readSecret === 'function';
}

function exactUtf8(value) {
  const text = value.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(value)) invalid();
  return text;
}

async function resolveWithTimeout(provider, request, timeoutMs) {
  const controller = new AbortController();
  let timer;
  let timedOut = false;
  const read = Promise.resolve().then(() => provider.readSecret(Object.freeze({ ...request, signal: controller.signal })));
  read.then((result) => {
    if (timedOut && Buffer.isBuffer(result?.value)) result.value.fill(0);
  }, () => {});
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([read, timeout]);
  } catch {
    invalid();
  } finally {
    clearTimeout(timer);
  }
}

/** Resolve cursor-encryption keys only from an injected production secret provider. */
export async function loadProductionProviderCursorKeyRing({
  provider,
  secretReference,
  runtime = process.env.OCS_RUNTIME,
  readTimeoutMs = DEFAULT_READ_TIMEOUT_MS,
  requiredKeyIds,
} = {}) {
  if (runtime !== 'production' || !externalProvider(provider) || !validReference(secretReference)
    || !Number.isInteger(readTimeoutMs) || readTimeoutMs < 10 || readTimeoutMs > 30_000
    || !Array.isArray(requiredKeyIds) || requiredKeyIds.length > 8
    || requiredKeyIds.some((keyId) => typeof keyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(keyId))
    || new Set(requiredKeyIds).size !== requiredKeyIds.length) invalid();
  let response;
  let serialized;
  try {
    response = await resolveWithTimeout(provider, {
      reference: secretReference,
      purpose: 'provider-cursor-aes-256-gcm-key-ring',
    }, readTimeoutMs);
    if (!response || typeof response !== 'object' || Array.isArray(response)
      || Object.keys(response).sort().join(',') !== 'value,versionId'
      || typeof response.versionId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(response.versionId)
      || !Buffer.isBuffer(response.value) || response.value.length < 1 || response.value.length > MAX_SECRET_BYTES) invalid();
    serialized = Buffer.from(response.value);
    const keyRing = parseBackupEncryptionKeyRing(exactUtf8(serialized));
    if (requiredKeyIds.some((keyId) => !keyRing.keys.has(keyId))) invalid();
    return Object.freeze({ keyRing, versionId: response.versionId });
  } catch {
    invalid();
  } finally {
    serialized?.fill(0);
    if (Buffer.isBuffer(response?.value)) response.value.fill(0);
  }
}

/** Tenant worker preflight: inventory referenced keys under RLS before loading its ring. */
export async function loadTenantProviderCursorKeyRing({ database, agencyId, ...options } = {}) {
  const requiredKeyIds = await listProviderCursorKeyIds({ database, agencyId });
  const loaded = await loadProductionProviderCursorKeyRing({ ...options, requiredKeyIds });
  return Object.freeze({ ...loaded, requiredKeyIds });
}
