import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createPostgresRateLimitStore } from './postgres-store.js';

function increment(store, key, timeWindow = 60_000, max = 10) {
  return new Promise((resolve, reject) => store.incr(key, (error, result) => error ? reject(error) : resolve(result), timeWindow, max));
}

test('rate-limit store hashes raw keys and binds route-scoped digest values as query parameters', async () => {
  const secret = randomBytes(32);
  const calls = [];
  const now = '2026-11-03T12:00:00.000Z';
  const expiresAt = '2026-11-03T12:01:00.000Z';
  const database = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: [{ request_count: '3', expires_at: expiresAt, now }] };
  } };
  const RootStore = createPostgresRateLimitStore({ database, keySecret: secret });
  const root = new RootStore({}, 'tenant-route\0');
  const child = root.child({ routeInfo: { method: 'post', url: '/v1/session' } });
  const rawKey = 'synthetic-remote-key';

  assert.deepEqual(await increment(child, rawKey), { current: 3, ttl: 60_000 });
  assert.equal(calls.length, 1);
  const [{ sql, values }] = calls;
  const expected = createHmac('sha256', secret).update('tenant-route\0POST /v1/session\0').update('\0').update(rawKey).digest();
  assert.match(sql, /INSERT INTO ocs_rate_limit_windows/);
  assert.match(sql, /ON CONFLICT\(bucket_key\) DO UPDATE/);
  assert.deepEqual(values, [['legacy'], [expected], 60_000, 10, false, false, 30 * 24 * 60 * 60 * 1000]);
  assert.equal(JSON.stringify(values).includes(rawKey), false);
  assert.equal(sql.includes(rawKey), false);
});

test('rate-limit store validates windows and key types before querying PostgreSQL', async () => {
  let queryCount = 0;
  const Store = createPostgresRateLimitStore({ database: { async query() { queryCount += 1; } }, keySecret: randomBytes(32) });
  const store = new Store();
  await assert.rejects(increment(store, 'key', 0), /between 1 ms and 7 days/);
  await assert.rejects(increment(store, 'key', 60_000, 0), /between 1 and 100000/);
  await assert.rejects(increment(store, { private: true }), /text or a number/);
  assert.equal(queryCount, 0);
});

test('versioned HMAC keyrings bind sorted key versions and one digest per retained key', async () => {
  const legacy = randomBytes(32);
  const current = randomBytes(32);
  let captured;
  const Store = createPostgresRateLimitStore({
    database: { async query(sql, values) { captured = { sql, values }; return { rows: [{ request_count: '7', expires_at: '2026-11-03T12:00:10.000Z', now: '2026-11-03T12:00:00.000Z' }] }; } },
    keySecretRing: { activeKeyId: 'v2', keys: new Map([['v2', current], ['legacy', legacy]]) },
  });
  const store = new Store({}, 'GET /v1/search\0');
  const rawKey = 'synthetic-ip-key';
  await assert.doesNotReject(increment(store, rawKey, 10_000, 50));

  const [versions, digests] = captured.values;
  assert.deepEqual(versions, ['legacy', 'v2']);
  assert.deepEqual(digests, [legacy, current].map((secret) => createHmac('sha256', secret).update('GET /v1/search\0').update('\0').update(rawKey).digest()));
  assert.match(captured.sql, /unnest\(\$1::text\[\],\$2::bytea\[\]\)/);
  assert.equal(JSON.stringify(captured.values).includes(rawKey), false);
});

test('rate-limit store surfaces adapter and malformed result failures through callback', async () => {
  const adapterError = new Error('synthetic adapter failure');
  const rejectedStore = new (createPostgresRateLimitStore({ database: { async query() { throw adapterError; } }, keySecret: randomBytes(32) }))();
  await assert.rejects(increment(rejectedStore, 'synthetic-key'), (error) => error === adapterError);

  const malformedStore = new (createPostgresRateLimitStore({ database: { async query() { return { rows: [] }; } }, keySecret: randomBytes(32) }))();
  await assert.rejects(increment(malformedStore, 'synthetic-key'), /returned no counter/);
});
