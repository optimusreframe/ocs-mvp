import { parseBackupEncryptionKeyRing } from './backup-keyring.js';

const MAX_SECRET_BYTES = 4096;

function invalid() {
  throw new Error('Backup key provider contract is invalid or unavailable.');
}

function assertReference(reference) {
  if (typeof reference !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,1023}$/.test(reference)
    || reference.includes('..') || reference.endsWith('/')) invalid();
}

function providerKindIsExternal(kind) {
  return typeof kind === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(kind)
    && !['local-environment', 'local-file', 'in-memory', 'synthetic-test'].includes(kind);
}

function exactUtf8(value) {
  const text = value.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(value)) invalid();
  return text;
}

/** Load backup keys only for an explicitly invoked backup/restore worker, never the web runtime. */
export async function loadProductionBackupKeyRing({ provider, secretReference, runtime = process.env.OCS_RUNTIME } = {}) {
  if (runtime !== 'production' || !providerKindIsExternal(provider?.kind) || typeof provider.readSecret !== 'function') invalid();
  assertReference(secretReference);
  let response;
  try {
    response = await provider.readSecret(Object.freeze({ reference: secretReference, purpose: 'backup-encryption-key-ring' }));
  } catch {
    invalid();
  }
  if (!response || typeof response !== 'object' || Array.isArray(response)
    || Object.keys(response).sort().join(',') !== 'value,versionId'
    || typeof response.versionId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(response.versionId)
    || !Buffer.isBuffer(response.value) || response.value.length < 1 || response.value.length > MAX_SECRET_BYTES) invalid();
  const serialized = Buffer.from(response.value);
  try {
    const keyRing = parseBackupEncryptionKeyRing(exactUtf8(serialized));
    return Object.freeze({ keyRing, versionId: response.versionId });
  } catch {
    invalid();
  } finally {
    serialized.fill(0);
  }
}
