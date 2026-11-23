import { randomBytes } from 'node:crypto';

const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const KEY_BYTES = 32;
const MAX_KEYS = 8;

export function parseContactChallengeKeyRing(serialized) {
  if (typeof serialized !== 'string' || serialized.length > 4096) throw new TypeError('Contact challenge key ring configuration is invalid.');
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { throw new TypeError('Contact challenge key ring configuration is invalid.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).sort().join(',') !== 'activeKeyId,keys'
    || !KEY_ID.test(parsed.activeKeyId ?? '')
    || !parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) {
    throw new TypeError('Contact challenge key ring configuration is invalid.');
  }
  const entries = Object.entries(parsed.keys);
  if (!entries.length || entries.length > MAX_KEYS || !Object.hasOwn(parsed.keys, parsed.activeKeyId)) {
    throw new TypeError('Contact challenge key ring configuration is invalid.');
  }
  const keys = new Map();
  for (const [id, encoded] of entries) {
    if (!KEY_ID.test(id) || typeof encoded !== 'string' || !BASE64URL.test(encoded)) throw new TypeError('Contact challenge key ring configuration is invalid.');
    const key = Buffer.from(encoded, 'base64url');
    if (key.length !== KEY_BYTES || key.toString('base64url') !== encoded) throw new TypeError('Contact challenge key ring configuration is invalid.');
    keys.set(id, key);
  }
  return Object.freeze({ activeKeyId: parsed.activeKeyId, keys });
}

/** Production-like modes must inject stable keys; only local demo may generate an ephemeral key. */
export function createContactChallengeKeyRing({ serialized = process.env.OCS_CONTACT_CHALLENGE_HMAC_KEYRING, runtime = process.env.OCS_RUNTIME, random = randomBytes } = {}) {
  if (serialized !== undefined && serialized !== '') return parseContactChallengeKeyRing(serialized);
  if (runtime !== 'local-development') throw new Error('Contact challenge key ring must be configured outside the local demo runtime.');
  const key = random(KEY_BYTES);
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new TypeError('Local contact challenge key generation failed.');
  return Object.freeze({ activeKeyId: 'local-process', keys: new Map([['local-process', Buffer.from(key)]]) });
}

export function contactChallengeKey(ring, keyId) {
  if (!ring || !(ring.keys instanceof Map) || !KEY_ID.test(keyId ?? '')) return null;
  return ring.keys.get(keyId) ?? null;
}
