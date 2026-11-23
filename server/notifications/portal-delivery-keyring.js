const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const KEY_BYTES = 32;
const MAX_KEYS = 8;

/** Parse a provider-supplied keyring; this module never reads environment or network state. */
export function parsePortalDeliveryEncryptionKeyRing(serialized) {
  if (typeof serialized !== 'string' || serialized.length > 4096) throw new TypeError('Portal delivery encryption key ring configuration is invalid.');
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { throw new TypeError('Portal delivery encryption key ring configuration is invalid.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).sort().join(',') !== 'activeKeyId,keys'
    || !KEY_ID.test(parsed.activeKeyId ?? '')
    || !parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) {
    throw new TypeError('Portal delivery encryption key ring configuration is invalid.');
  }
  const entries = Object.entries(parsed.keys);
  if (!entries.length || entries.length > MAX_KEYS || !Object.hasOwn(parsed.keys, parsed.activeKeyId)) {
    throw new TypeError('Portal delivery encryption key ring configuration is invalid.');
  }
  const keys = new Map();
  for (const [id, encoded] of entries) {
    if (!KEY_ID.test(id) || typeof encoded !== 'string' || !BASE64URL.test(encoded)) throw new TypeError('Portal delivery encryption key ring configuration is invalid.');
    const key = Buffer.from(encoded, 'base64url');
    if (key.length !== KEY_BYTES || key.toString('base64url') !== encoded) throw new TypeError('Portal delivery encryption key ring configuration is invalid.');
    keys.set(id, key);
  }
  return Object.freeze({ activeKeyId: parsed.activeKeyId, keys });
}
