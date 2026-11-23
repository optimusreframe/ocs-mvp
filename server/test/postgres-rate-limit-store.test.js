import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { Pool } from 'pg';
import { buildApp } from '../app.js';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { assertProductionDatabaseSchemaCurrent } from '../db/production-schema-readiness.js';
import { localMigrationDirectory } from '../db/schema-check.js';
import { verifyProductionApplicationDatabaseLogin } from '../production-database-login.js';
import { countActivePostgresRateLimitWindowsForKeyVersion, createPostgresRateLimitStore, createPostgresRateLimitStoreAfterKeyRetirement, createPostgresRateLimitStoreAfterLegacyRetirement, purgeExpiredPostgresRateLimitWindows } from '../rate-limit/postgres-store.js';

process.env.OCS_RUNTIME = 'local-development';
const database = new Pool({
  connectionString: assertOcsTestDatabaseUrl(localAppDatabaseUrl(), 'ocs_app').href,
  max: 2,
  application_name: 'ocs-postgres-rate-limit-test',
});
const adminDatabase = new Pool({ connectionString: assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin').href, max: 1, application_name: 'ocs-postgres-rate-limit-admin-test' });
const secret = randomBytes(32);
const namespace = `test-${process.pid}-${randomBytes(12).toString('hex')}`;
const rotatingLoginRole = `ocs_app_v${process.pid}`;
let rotatingLoginPool;
const Store = createPostgresRateLimitStore({ database, keySecret: secret });
const keys = new Set();

function increment(store, key, timeWindow, max) {
  return new Promise((resolve, reject) => store.incr(key, (error, result) => error ? reject(error) : resolve(result), timeWindow, max));
}

async function bucketKey(store, key, keySecret = secret) {
  return createHmac('sha256', keySecret).update(store.routeScope).update('\0').update(key).digest();
}

after(async () => {
  if (keys.size) await database.query('DELETE FROM ocs_rate_limit_windows WHERE bucket_key=ANY($1::bytea[])', [[...keys]]);
  await rotatingLoginPool?.end();
  await adminDatabase.query(`DROP ROLE IF EXISTS ${rotatingLoginRole}`).catch(() => {});
  await Promise.all([database.end(), adminDatabase.end()]);
});

test('versioned PostgreSQL login can set the existing least-privilege app role before any OCS query', async () => {
  const password = randomBytes(24).toString('hex');
  await adminDatabase.query(`CREATE ROLE ${rotatingLoginRole} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
  await adminDatabase.query(`GRANT ocs_app TO ${rotatingLoginRole}`);
  const url = new URL(process.env.DATABASE_URL);
  url.username = rotatingLoginRole;
  url.password = password;
  url.searchParams.set('options', '-c role=ocs_app');
  rotatingLoginPool = new Pool({ connectionString: assertOcsTestDatabaseUrl(url.href, rotatingLoginRole).href, max: 1, application_name: 'ocs-app-login-rotation-contract' });

  const connectionRole = (await rotatingLoginPool.query('SELECT session_user,current_user,current_setting(\'role\') AS configured_role')).rows[0];
  assert.deepEqual(connectionRole, { session_user: rotatingLoginRole, current_user: 'ocs_app', configured_role: 'ocs_app' });
  assert.deepEqual(await verifyProductionApplicationDatabaseLogin({ database: rotatingLoginPool, expectedLoginRole: rotatingLoginRole }), {
    loginRole: rotatingLoginRole,
    effectiveRole: 'ocs_app',
  });
  const schemaStatus = await assertProductionDatabaseSchemaCurrent({ database: rotatingLoginPool, migrationDirectory: localMigrationDirectory() });
  assert.equal(schemaStatus.status, 'current');
  assert.ok(schemaStatus.migrationCount >= 216);
  assert.deepEqual(await verifyProductionApplicationDatabaseLogin({ database, expectedLoginRole: 'ocs_app' }), {
    loginRole: 'ocs_app',
    effectiveRole: 'ocs_app',
  });
  const client = await rotatingLoginPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", ['11111111-1111-4111-8111-111111111111', '81111111-1111-4111-8111-111111111111']);
    const cancelled = await client.query('SELECT * FROM app_cancel_policy_extraction_job($1,$2,$3)', ['11111111-1111-4111-8111-111111111111', randomUUID(), '81111111-1111-4111-8111-111111111111']);
    assert.deepEqual(cancelled.rows, [], 'the app-session identity guard accepts the versioned login only after startup role binding');
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('shared PostgreSQL counters coordinate instances while storing only HMAC keys', async () => {
  const key = `${namespace}-shared-ip-key`;
  const first = new Store({ continueExceeding: false, exponentialBackoff: false }, namespace);
  const second = new Store({ continueExceeding: false, exponentialBackoff: false }, namespace);
  const hashedKey = await bucketKey(first, key);
  keys.add(hashedKey);

  const initial = await increment(first, key, 60_000, 10);
  assert.equal(initial.current, 1);
  assert.ok(initial.ttl > 0 && initial.ttl <= 60_000);
  const shared = await increment(second, key, 60_000, 10);
  assert.equal(shared.current, 2);
  assert.ok(shared.ttl > 0 && shared.ttl <= 60_000);
  const stored = (await database.query('SELECT bucket_key,request_count FROM ocs_rate_limit_windows WHERE bucket_key=$1', [hashedKey])).rows[0];
  assert.equal(Buffer.compare(stored.bucket_key, hashedKey), 0);
  assert.equal(stored.request_count, '2');
  assert.notEqual(hashedKey.toString('hex'), key, 'raw remote keys are not persisted');
});

test('versioned HMAC counters coordinate old and new instances through staged rotation and report key usage', async () => {
  const legacySecret = randomBytes(32);
  const nextSecret = randomBytes(32);
  assert.throws(() => createPostgresRateLimitStore({ database, keySecretRing: { activeKeyId: 'v2', keys: new Map([['v2', nextSecret]]) } }), /legacy rate-limit key/i);
  await assert.rejects(createPostgresRateLimitStoreAfterLegacyRetirement({ database, keySecretRing: { activeKeyId: 'v2', keys: new Map([['v2', nextSecret]]) } }), /has not been retired/i);
  const ring = { activeKeyId: 'v2', keys: new Map([['legacy', legacySecret], ['v2', nextSecret]]) };
  const LegacyStore = createPostgresRateLimitStore({ database, keySecret: legacySecret });
  const RotatingStore = createPostgresRateLimitStore({ database, keySecretRing: ring });
  const key = `${namespace}-key-rotation-ip`;
  const scope = `${namespace}-key-rotation`;
  const oldInstance = new LegacyStore({ continueExceeding: false, exponentialBackoff: false }, scope);
  const newInstance = new RotatingStore({ continueExceeding: false, exponentialBackoff: false }, scope);
  const legacyHash = await bucketKey(oldInstance, key, legacySecret);
  const currentHash = createHmac('sha256', nextSecret).update(scope).update('\0').update(key).digest();
  keys.add(legacyHash);
  keys.add(currentHash);

  assert.equal((await increment(oldInstance, key, 60_000, 100)).current, 1);
  assert.equal((await increment(newInstance, key, 60_000, 100)).current, 2);
  assert.equal((await increment(oldInstance, key, 60_000, 100)).current, 3);
  assert.equal((await increment(newInstance, key, 60_000, 100)).current, 4);
  const rows = (await database.query('SELECT key_version,request_count FROM ocs_rate_limit_windows WHERE bucket_key=ANY($1::bytea[]) ORDER BY key_version', [[legacyHash,currentHash]])).rows;
  assert.deepEqual(rows.map(({key_version,request_count})=>[key_version,Number(request_count)]), [['legacy',4],['v2',2]]);
  const concurrent = await Promise.all(Array.from({ length: 20 }, (_, index) => increment(index % 2 ? oldInstance : newInstance, key, 60_000, 100)));
  assert.ok(concurrent.every(({ current }) => current >= 5 && current <= 24));
  const afterRace = (await database.query('SELECT key_version,request_count FROM ocs_rate_limit_windows WHERE bucket_key=ANY($1::bytea[]) ORDER BY key_version', [[legacyHash,currentHash]])).rows;
  assert.deepEqual(afterRace.map(({key_version,request_count})=>[key_version,Number(request_count)]), [['legacy',24],['v2',12]], 'all old/new requests serialize through the shared legacy digest and preserve a current-key counter');
  assert.ok(await countActivePostgresRateLimitWindowsForKeyVersion({ database, keyVersion: 'legacy' }) >= 1, 'legacy usage is counted across the shared store');
  assert.equal(await countActivePostgresRateLimitWindowsForKeyVersion({ database, keyVersion: 'v2' }), 1);
  assert.ok(rows.every(({ key_version }) => key_version !== legacySecret.toString('hex') && key_version !== nextSecret.toString('hex')));
  await assert.rejects(countActivePostgresRateLimitWindowsForKeyVersion({ database, keyVersion: '../legacy' }), /valid rate-limit key version/i);
});

test('key retirement drains writers, blocks old app instances, and gates a keyring-only store', async () => {
  const retiredKeyId = 'retired_probe';
  const expiredHash = randomBytes(32);
  const postRetirementHash = randomBytes(32);
  await database.query(`INSERT INTO ocs_rate_limit_windows(key_version,bucket_key,request_count,expires_at)
    VALUES($1,$2,1,clock_timestamp()-interval '1 second')`, [retiredKeyId, expiredHash]);
  await assert.rejects(database.query('SELECT app_retire_rate_limit_key($1)', [retiredKeyId]), /permission denied/i);
  const retiredAt = (await adminDatabase.query('SELECT app_retire_rate_limit_key($1) AS retired_at', [retiredKeyId])).rows[0].retired_at;
  assert.ok(retiredAt);
  await assert.rejects(database.query(`INSERT INTO ocs_rate_limit_windows(key_version,bucket_key,request_count,expires_at)
    VALUES($1,$2,1,clock_timestamp()+interval '1 minute')`, [retiredKeyId, postRetirementHash]), /rate-limit key version is retired/i);
  const oldSecret = randomBytes(32);
  const oldVersionStore = createPostgresRateLimitStore({ database, keySecretRing: { activeKeyId: retiredKeyId, keys: new Map([['legacy', randomBytes(32)], [retiredKeyId, oldSecret]]) } });
  await assert.rejects(increment(new oldVersionStore({}, 'retired-scope'), 'synthetic-ip', 60_000, 10), /rate-limit key version is retired/i);
  const nextRing = { activeKeyId: 'next', keys: new Map([['next', randomBytes(32)]]) };
  assert.equal(typeof await createPostgresRateLimitStoreAfterKeyRetirement({ database, keySecretRing: nextRing, retiredKeyId }), 'function');
  await assert.rejects(createPostgresRateLimitStoreAfterLegacyRetirement({ database, keySecretRing: nextRing }), /has not been retired/i);
});

test('child route scopes have independent counters and expired windows restart', async () => {
  const key = `${namespace}-route-ip-key`;
  const root = new Store({ continueExceeding: false, exponentialBackoff: false }, namespace);
  const route = root.child({ routeInfo: { method: 'POST', url: '/v1/auth/oidc/start' }, continueExceeding: false, exponentialBackoff: false });
  const rootHash = await bucketKey(root, key);
  const routeHash = await bucketKey(route, key);
  keys.add(rootHash);
  keys.add(routeHash);
  assert.notEqual(rootHash.toString('hex'), routeHash.toString('hex'));
  assert.equal((await increment(root, key, 60_000, 10)).current, 1);
  assert.equal((await increment(route, key, 60_000, 10)).current, 1);

  const shortKey = `${namespace}-short-window`;
  const shortHash = await bucketKey(root, shortKey);
  keys.add(shortHash);
  assert.equal((await increment(root, shortKey, 2, 10)).current, 1);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await increment(root, shortKey, 2, 10)).current, 1);
});

test('shared store applies continue-exceeding and bounded exponential backoff', async () => {
  const continueStore = new Store({ continueExceeding: true, exponentialBackoff: false }, `${namespace}-continue`);
  const continueKey = `${namespace}-continue-key`;
  keys.add(await bucketKey(continueStore, continueKey));
  await increment(continueStore, continueKey, 60_000, 1);
  const continued = await increment(continueStore, continueKey, 60_000, 1);
  assert.equal(continued.current, 2);
  assert.ok(continued.ttl > 59_000, 'exceeding requests extend the blocking window');

  const backoffStore = new Store({ continueExceeding: false, exponentialBackoff: true }, `${namespace}-backoff`);
  const backoffKey = `${namespace}-backoff-key`;
  keys.add(await bucketKey(backoffStore, backoffKey));
  await increment(backoffStore, backoffKey, 60_000, 1);
  await increment(backoffStore, backoffKey, 60_000, 1);
  const backedOff = await increment(backoffStore, backoffKey, 60_000, 1);
  assert.ok(backedOff.ttl > 60_000 && backedOff.ttl <= 120_000);
});

test('buildApp can enforce one shared counter across separate API instances', async (t) => {
  const appSecret = randomBytes(32);
  const AppStore = createPostgresRateLimitStore({ database, keySecret: appSecret });
  const firstApp = await buildApp({ pool: database, globalRateLimitMax: 1, rateLimitStoreClass: AppStore });
  const secondApp = await buildApp({ pool: database, globalRateLimitMax: 1, rateLimitStoreClass: AppStore });
  const key = `127.0.0.1`;
  const hashedKey = createHmac('sha256', appSecret).update('\0').update(key).digest();
  keys.add(hashedKey);
  t.after(async () => { await Promise.all([firstApp.close(), secondApp.close()]); });

  assert.equal((await firstApp.inject({ method: 'GET', url: '/healthz' })).statusCode, 200);
  const sharedOverLimit = await secondApp.inject({ method: 'GET', url: '/healthz' });
  assert.equal(sharedOverLimit.statusCode, 429);
});

test('expired rate-limit buckets can be purged in bounded batches', async () => {
  const expiredKey = randomBytes(32);
  await database.query('INSERT INTO ocs_rate_limit_windows(bucket_key,request_count,expires_at) VALUES($1,1,clock_timestamp()-interval \'1 second\')', [expiredKey]);
  const removed = await purgeExpiredPostgresRateLimitWindows({ database, batchSize: 5 });
  assert.ok(removed >= 1);
  assert.equal((await database.query('SELECT 1 FROM ocs_rate_limit_windows WHERE bucket_key=$1', [expiredKey])).rowCount, 0);
  await assert.rejects(purgeExpiredPostgresRateLimitWindows({ database, batchSize: 5001 }), /batch size/i);
});
