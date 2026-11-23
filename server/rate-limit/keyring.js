const KEY_ID = /^[A-Za-z0-9._-]{1,32}$/;
const MAX_KEYS = 8;

export function parseRateLimitHmacKeyRing(serialized) {
  if (typeof serialized !== 'string' || serialized.length > 4096) throw new TypeError('Rate-limit HMAC key ring configuration is invalid.');
  let parsed;
  try { parsed = JSON.parse(serialized); } catch { throw new TypeError('Rate-limit HMAC key ring configuration is invalid.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).sort().join(',') !== 'activeKeyId,keys'
    || typeof parsed.activeKeyId !== 'string' || !KEY_ID.test(parsed.activeKeyId)
    || !parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) {
    throw new TypeError('Rate-limit HMAC key ring configuration is invalid.');
  }
  const entries = Object.entries(parsed.keys);
  if (!entries.length || entries.length > MAX_KEYS || !Object.hasOwn(parsed.keys, parsed.activeKeyId)) {
    throw new TypeError('Rate-limit HMAC key ring configuration is invalid.');
  }
  const keys = new Map();
  const uniqueMaterial = new Set();
  for (const [id, encoded] of entries) {
    if (!KEY_ID.test(id) || typeof encoded !== 'string' || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new TypeError('Rate-limit HMAC key ring configuration is invalid.');
    const key = Buffer.from(encoded, 'base64url');
    if (key.length !== 32 || key.toString('base64url') !== encoded || uniqueMaterial.has(key.toString('hex'))) throw new TypeError('Rate-limit HMAC key ring configuration is invalid.');
    uniqueMaterial.add(key.toString('hex'));
    keys.set(id, key);
  }
  return Object.freeze({ activeKeyId: parsed.activeKeyId, keys });
}
