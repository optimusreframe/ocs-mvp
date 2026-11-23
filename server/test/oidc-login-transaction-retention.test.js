import assert from 'node:assert/strict';
import test from 'node:test';
import { createOidcLoginTransactionRetentionWorker, oidcLoginTransactionRetentionDatabaseUrl } from '../db/oidc-login-transaction-retention-worker.js';
import { purgeExpiredOidcLoginTransactions } from '../db/purge-expired-oidc-login-transactions.js';

test('OIDC transaction retention is explicit, local-only, and removes only old one-use state hashes', async () => {
  assert.throws(() => oidcLoginTransactionRetentionDatabaseUrl({ env: { ADMIN_DATABASE_URL: 'postgres://ocs_admin:local-only-ocs-admin@db.example:5432/ocs_local' } }), /loopback/);
  const local = `postgres://ocs_admin:local-only-ocs-admin@127.0.0.1:${process.env.OCS_LOCAL_DB_PORT ?? '55432'}/ocs_local`;
  const qaUrl = oidcLoginTransactionRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', ADMIN_DATABASE_URL: local } });
  assert.equal(new URL(qaUrl).pathname, '/ocs_qa');
  const isolatedQaUrl = oidcLoginTransactionRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', OCS_LOCAL_QA_DATABASE: 'ocs_qa_wave1', ADMIN_DATABASE_URL: local } });
  assert.equal(new URL(isolatedQaUrl).pathname, '/ocs_qa_wave1');

  const calls = [];
  const batchResults = [2, 1];
  const database = { query: async (...args) => { calls.push(args); return { rows: [{ removed: batchResults.shift() }] }; } };
  await assert.rejects(purgeExpiredOidcLoginTransactions({ database }), /explicit period/);
  await assert.rejects(purgeExpiredOidcLoginTransactions({ database, retentionMs: 9 * 60 * 1000 }), /at least ten minutes/);
  assert.equal(await purgeExpiredOidcLoginTransactions({ database, retentionMs: 60 * 60 * 1000, batchSize: 2 }), 3);
  assert.equal(calls.length, 2, 'the purger requests one bounded batch at a time until a short batch is returned');
  assert.match(calls[0][0], /app_prune_auth_login_transactions_batch/);
  assert.match(calls[0][0], /clock_timestamp\(\)\s*-\s*\(\$1::double precision \* interval '1 millisecond'\)/);
  assert.equal(calls[0][1][0], 60 * 60 * 1000);
  assert.equal(calls[0][1][1], 2);
  for (const removed of ['private-canary', -1, 3, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      () => purgeExpiredOidcLoginTransactions({ database: { async query() { return { rows: [{ removed }] }; } }, retentionMs: 60 * 60 * 1000, batchSize: 2 }),
      /invalid count/,
    );
  }
  const aborted = new AbortController(); aborted.abort();
  assert.equal(await purgeExpiredOidcLoginTransactions({ database, retentionMs: 60 * 60 * 1000, signal: aborted.signal }), 0);
  assert.equal(calls.length, 2, 'aborted cleanup does not call the database');

  assert.throws(() => createOidcLoginTransactionRetentionWorker({ database }), /explicitly configured/);
  const worker = createOidcLoginTransactionRetentionWorker({ database, retentionMs: 60 * 60 * 1000, intervalMs: 60_000, purge: async ({ retentionMs: period }) => { assert.equal(period, 60 * 60 * 1000); return 3; } });
  assert.deepEqual(await worker.processOne(), { status: 'completed', removed: 3 });
  const controller = new AbortController(); const events = [];
  const stopped = await worker.run({ signal: controller.signal, onResult: event => { events.push(event); controller.abort(); }, onError: error => events.push(error) });
  assert.deepEqual(stopped, { status: 'stopped' });
  assert.equal(events[0].status,'completed');assert.equal(events[0].removed,3);assert.ok(Number.isSafeInteger(events[0].durationMs)&&events[0].durationMs>=0);
  const failure = createOidcLoginTransactionRetentionWorker({ database, retentionMs: 60 * 60 * 1000, purge: async () => { throw new Error('state hash'); } });
  assert.deepEqual(await failure.processOne(), { status: 'failed', code: 'UNSPECIFIED' });
  const malformed = createOidcLoginTransactionRetentionWorker({ database, retentionMs: 60 * 60 * 1000, purge: async () => 'private-canary' });
  assert.deepEqual(await malformed.processOne(), { status: 'failed', code: 'UNSPECIFIED' });
  assert.throws(() => createOidcLoginTransactionRetentionWorker({ database, retentionMs: 60 * 60 * 1000, intervalMs: 1 }), /interval/);
});

test('OIDC retention observer errors do not stop the worker after a completed purge',async()=>{
  const controller=new AbortController();
  const worker=createOidcLoginTransactionRetentionWorker({database:{async query(){return{rows:[]}}},retentionMs:60*60*1000,purge:async()=>2,intervalMs:60_000});
  assert.deepEqual(await worker.run({signal:controller.signal,onResult(){controller.abort();throw new Error('synthetic sink failure');}}),{status:'stopped'});
});
