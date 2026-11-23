import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { parseRateLimitHmacKeyRing } from './keyring.js';
import { createPostgresRateLimitStoreAfterLegacyRetirement } from './postgres-store.js';

const encoded = (bytes = randomBytes(32)) => bytes.toString('base64url');

test('rate-limit HMAC keyring parses canonical 32-byte versioned keys', () => {
  const legacy = randomBytes(32);
  const active = randomBytes(32);
  const ring = parseRateLimitHmacKeyRing(JSON.stringify({ activeKeyId: 'v2', keys: { legacy: encoded(legacy), v2: encoded(active) } }));
  assert.equal(ring.activeKeyId, 'v2');
  assert.deepEqual(ring.keys.get('legacy'), legacy);
  assert.deepEqual(ring.keys.get('v2'), active);
});

test('rate-limit HMAC keyring rejects malformed, duplicated, weak, and overlong version sets', () => {
  const key = encoded();
  const invalid = [
    '{',
    JSON.stringify({ activeKeyId: 'missing', keys: { current: key } }),
    JSON.stringify({ activeKeyId: 'current', keys: { current: Buffer.alloc(16).toString('base64url') } }),
    JSON.stringify({ activeKeyId: 'current', keys: { current: key, previous: key } }),
    JSON.stringify({ activeKeyId: 'v8', keys: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`v${index}`, encoded()])) }),
    JSON.stringify({ activeKeyId: 'bad/key', keys: { 'bad/key': key } }),
  ];
  for (const value of invalid) assert.throws(() => parseRateLimitHmacKeyRing(value), /Rate-limit HMAC key ring/);
});

test('legacy HMAC retirement requires a zero-live-window database check before constructing a keyring-only store', async () => {
  let queriedVersion;
  const database = { async query(sql, values) { queriedVersion = values[0]; return { rows: [{ retired: true }] }; } };
  const ring = { activeKeyId: 'v2', keys: new Map([['v2', randomBytes(32)]]) };
  const Store = await createPostgresRateLimitStoreAfterLegacyRetirement({ database, keySecretRing: ring });
  assert.equal(queriedVersion, 'legacy');
  assert.equal(typeof Store, 'function');
});
