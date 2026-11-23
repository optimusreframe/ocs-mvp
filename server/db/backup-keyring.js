import { consumeBackupKeyRetirementEvidence } from './backup-catalog.js';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const KEY_BYTES = 32;
const MAX_KEYS = 8;
const MAX_SERIALIZED_BYTES = 4096;

function invalid() {
  throw new TypeError('Backup encryption key ring configuration is invalid.');
}

/** Parse an injected versioned key ring; this module never generates or stores keys. */
export function parseBackupEncryptionKeyRing(serialized) {
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_SERIALIZED_BYTES) invalid();
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { invalid(); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).sort().join(',') !== 'activeKeyId,keys'
    || typeof parsed.activeKeyId !== 'string' || !KEY_ID.test(parsed.activeKeyId)
    || !parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) invalid();
  const entries = Object.entries(parsed.keys);
  if (!entries.length || entries.length > MAX_KEYS || !Object.hasOwn(parsed.keys, parsed.activeKeyId)) invalid();
  const keys = new Map();
  const fingerprints = new Set();
  for (const [id, encoded] of entries) {
    if (!KEY_ID.test(id) || typeof encoded !== 'string' || !BASE64URL.test(encoded)) invalid();
    const key = Buffer.from(encoded, 'base64url');
    const fingerprint = key.toString('hex');
    if (key.length !== KEY_BYTES || key.toString('base64url') !== encoded || fingerprints.has(fingerprint)) invalid();
    fingerprints.add(fingerprint);
    keys.set(id, key);
  }
  return Object.freeze({ activeKeyId: parsed.activeKeyId, keys });
}

export function selectBackupEncryptionKey(keyRing) {
  ringEntries(keyRing);
  if (!keyRing || !(keyRing.keys instanceof Map) || !KEY_ID.test(keyRing.activeKeyId ?? '')) invalid();
  const key = keyRing.keys.get(keyRing.activeKeyId);
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) invalid();
  return Object.freeze({ keyId: keyRing.activeKeyId, key });
}

export function backupDecryptionKey(keyRing, keyId) {
  if (!keyRing || !(keyRing.keys instanceof Map) || !KEY_ID.test(keyId ?? '')) return null;
  const key = keyRing.keys.get(keyId);
  return Buffer.isBuffer(key) && key.length === KEY_BYTES ? key : null;
}

/** Rotation may add/promote/roll back versions; pruning requires fresh catalog evidence. */
export function assertBackupEncryptionKeyRingTransition(previous, next, { retirementEvidence, now } = {}) {
  const nextEntries = ringEntries(next);
  if (!previous) return Object.freeze({ status: 'initial' });
  const previousEntries = ringEntries(previous);
  const nextById = new Map(nextEntries);
  const retiredKeyIds = [];
  for (const [keyId, previousKey] of previousEntries) {
    const retainedKey = nextById.get(keyId);
    if (!retainedKey) retiredKeyIds.push(keyId);
    else if (!retainedKey.equals(previousKey)) invalid();
  }
  if (retiredKeyIds.length) {
    try { consumeBackupKeyRetirementEvidence(retirementEvidence, retiredKeyIds, now); } catch { invalid(); }
  }
  return Object.freeze({
    status: 'compatible',
    activeKeyChanged: previous.activeKeyId !== next.activeKeyId,
    ...(retiredKeyIds.length ? { retiredKeyIds: Object.freeze(retiredKeyIds.sort()) } : {}),
  });
}

function ringEntries(keyRing) {
  if (!keyRing || !(keyRing.keys instanceof Map) || !KEY_ID.test(keyRing.activeKeyId ?? '')
    || keyRing.keys.size < 1 || keyRing.keys.size > MAX_KEYS || !keyRing.keys.has(keyRing.activeKeyId)) invalid();
  const entries = [...keyRing.keys.entries()];
  const fingerprints = new Set();
  for (const [keyId, material] of entries) {
    if (!KEY_ID.test(keyId) || !Buffer.isBuffer(material) || material.length !== KEY_BYTES) invalid();
    const fingerprint = material.toString('hex');
    if (fingerprints.has(fingerprint)) invalid();
    fingerprints.add(fingerprint);
  }
  return entries;
}
