import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRateLimitRetentionWorker, rateLimitRetentionDatabaseUrl } from '../db/rate-limit-retention-worker.js';
import { purgeExpiredPostgresRateLimitWindows } from '../rate-limit/postgres-store.js';

test('rate-limit expiry purge uses bounded, skip-locked batches and observes cancellation', async () => {
  const results = [2, 2, 1];
  const calls = [];
  const database = { async query(sql, values) { calls.push({ sql, values }); return { rowCount: results.shift() }; } };
  assert.equal(await purgeExpiredPostgresRateLimitWindows({ database, batchSize: 2 }), 5);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.match(call.sql, /expires_at <= clock_timestamp\(\)/);
    assert.match(call.sql, /LIMIT \$1 FOR UPDATE SKIP LOCKED/);
    assert.match(call.sql, /DELETE FROM ocs_rate_limit_windows/);
    assert.deepEqual(call.values, [2]);
  }

  const controller = new AbortController();
  let queryCount = 0;
  const cancelDatabase = { async query() { queryCount += 1; controller.abort(); return { rowCount: 1 }; } };
  assert.equal(await purgeExpiredPostgresRateLimitWindows({ database: cancelDatabase, batchSize: 1, signal: controller.signal }), 1);
  assert.equal(queryCount, 1);
});

test('rate-limit cleanup rejects malformed database row counts before returning a CLI count', async () => {
  for (const rowCount of ['private-canary', -1, 501, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      () => purgeExpiredPostgresRateLimitWindows({ database: { async query() { return { rowCount }; } }, batchSize: 500 }),
      /invalid row count/,
    );
  }
});

test('rate-limit retention worker runs one bounded cycle and reports safe failures', async () => {
  const database = { async query() {} };
  const controller = new AbortController();
  const results = [];
  let purgeCount = 0;
  const worker = createRateLimitRetentionWorker({
    database,
    intervalMs: 60_000,
    purge: async ({ database: passed, batchSize }) => {
      assert.equal(passed, database);
      assert.equal(batchSize, 500);
      purgeCount += 1;
      return 3;
    },
  });
  const stopped = await worker.run({ signal: controller.signal, onResult: (result) => { results.push(result); controller.abort(); } });
  assert.deepEqual(stopped, { status: 'stopped' });
  assert.equal(purgeCount, 1);
  assert.equal(results[0].status,'completed');assert.equal(results[0].removed,3);assert.ok(Number.isSafeInteger(results[0].durationMs)&&results[0].durationMs>=0);

  const errors = [];
  const errorWorker = createRateLimitRetentionWorker({ database, purge: async () => { throw Object.assign(new Error('private canary'), { code: '23505' }); } });
  assert.deepEqual(await errorWorker.processOne({ onError: (result) => errors.push(result) }), { status: 'failed', code: '23505' });
  assert.ok(Number.isSafeInteger(errors[0].durationMs)&&errors[0].durationMs>=0);
  assert.equal(JSON.stringify(errors).includes('private canary'), false);
  const malformed=[];
  const malformedWorker=createRateLimitRetentionWorker({database,purge:async()=> 'private-canary'});
  assert.deepEqual(await malformedWorker.processOne({onResult:(value)=>malformed.push(value),onError:(value)=>malformed.push(value)}),{status:'failed',code:'UNSPECIFIED'});
  assert.equal(malformed[0].status,'failed');assert.equal(malformed[0].code,'UNSPECIFIED');assert.ok(Number.isSafeInteger(malformed[0].durationMs)&&malformed[0].durationMs>=0);
  assert.throws(() => createRateLimitRetentionWorker({ database, intervalMs: 100 }), /between one minute and 24 hours/);
  await assert.rejects(() => worker.run(), /AbortSignal/);
});

test('rate-limit retention runtime accepts only the project app database and explicit QA target', () => {
  const local = `postgres://ocs_app:synthetic@127.0.0.1:${process.env.OCS_LOCAL_DB_PORT ?? '55432'}/ocs_local`;
  const qa = `postgres://ocs_app:synthetic@127.0.0.1:${process.env.OCS_LOCAL_DB_PORT ?? '55432'}/ocs_qa`;
  assert.equal(new URL(rateLimitRetentionDatabaseUrl({ env: { DATABASE_URL: local } })).pathname, '/ocs_local');
  assert.equal(new URL(rateLimitRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', DATABASE_URL: local } })).pathname, '/ocs_qa');
  assert.equal(new URL(rateLimitRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', DATABASE_URL: qa } })).pathname, '/ocs_qa');
  assert.equal(new URL(rateLimitRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', OCS_LOCAL_QA_DATABASE: 'ocs_qa_wave1', DATABASE_URL: local } })).pathname, '/ocs_qa_wave1');
  assert.throws(() => rateLimitRetentionDatabaseUrl({ env: { DATABASE_URL: qa } }), /ocs_local/);
  assert.throws(() => rateLimitRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', DATABASE_URL: 'postgres://ocs_app:synthetic@db.example/ocs_qa' } }), /loopback/);
  assert.throws(() => rateLimitRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', DATABASE_URL: qa.replace('ocs_app', 'ocs_admin') } }), /as ocs_app/);
});

test('rate-limit retention observer errors cannot relabel a completed purge',async()=>{
  const worker=createRateLimitRetentionWorker({database:{async query(){}},purge:async()=>3});
  assert.deepEqual(await worker.processOne({onResult(){throw new Error('synthetic sink failure');}}),{status:'completed',removed:3});
});
