import assert from 'node:assert/strict';
import test from 'node:test';
import { withPooledTransaction, pooledTransactionAllowsRollbackCleanup } from './pooled-transaction.js';

function fixture({ failAt = [] } = {}) {
  const calls = [];
  const failures = new Set(failAt);
  const client = {
    async query(sql) {
      calls.push(sql);
      if (failures.has(sql)) throw new Error(`synthetic ${sql} failure`);
      return { rows: [] };
    },
    release(destroy = false) { calls.push(destroy ? 'DESTROY' : 'RELEASE'); },
  };
  return { calls, pool: { async connect() { calls.push('CONNECT'); return client; } } };
}

test('pooled transaction commits and returns a clean client', async () => {
  const { calls, pool } = fixture();
  assert.equal(await withPooledTransaction(pool, async (client) => { await client.query('WORK'); return 'done'; }), 'done');
  assert.deepEqual(calls, ['CONNECT', 'BEGIN', 'WORK', 'COMMIT', 'RELEASE']);
});

test('pooled transaction rolls back callback failures and returns a clean client', async () => {
  const { calls, pool } = fixture();
  await assert.rejects(withPooledTransaction(pool, async () => { throw new Error('synthetic callback failure'); }), /callback failure/);
  assert.deepEqual(calls, ['CONNECT', 'BEGIN', 'ROLLBACK', 'RELEASE']);
});

test('pooled transaction destroys the client when rollback cannot be confirmed', async () => {
  const { calls, pool } = fixture({ failAt: ['ROLLBACK'] });
  await assert.rejects(withPooledTransaction(pool, async () => { throw new Error('synthetic callback failure'); }), /callback failure/);
  assert.deepEqual(calls, ['CONNECT', 'BEGIN', 'ROLLBACK', 'DESTROY']);
});

test('pooled transaction preserves the original error and discards a connection after commit uncertainty', async () => {
  const { calls, pool } = fixture({ failAt: ['COMMIT', 'ROLLBACK'] });
  await assert.rejects(withPooledTransaction(pool, async () => 'done'), /synthetic COMMIT failure/);
  assert.deepEqual(calls, ['CONNECT', 'BEGIN', 'COMMIT', 'ROLLBACK', 'DESTROY']);
});

test('confirmed rollback before COMMIT permits cleanup without mutating a frozen original error', async () => {
  const { pool } = fixture(), error = Object.freeze(new Error('synthetic callback failure'));
  await assert.rejects(withPooledTransaction(pool, async () => { throw error; }), e => e === error);
  assert.equal(pooledTransactionAllowsRollbackCleanup(error), true);
  assert.deepEqual(Object.keys(error), []);
});

test('successful ROLLBACK after a COMMIT error cannot prove that COMMIT did not happen', async () => {
  const { pool, calls } = fixture({ failAt: ['COMMIT'] });let failure;
  try { await withPooledTransaction(pool, async () => 'done'); } catch (error) { failure = error; }
  assert.deepEqual(calls, ['CONNECT','BEGIN','COMMIT','ROLLBACK','RELEASE']);
  assert.equal(pooledTransactionAllowsRollbackCleanup(failure), false);
});

test('failed rollback and untrusted error properties never permit cleanup', async () => {
  const { pool } = fixture({ failAt: ['ROLLBACK'] }), failure = new Error('synthetic');
  await assert.rejects(withPooledTransaction(pool, async () => { throw failure; }));
  assert.equal(pooledTransactionAllowsRollbackCleanup(failure), false);
  for (const value of [new Error('unknown'), { rollbackConfirmed: true, commitAttempted: false }, null, 'primitive']) assert.equal(pooledTransactionAllowsRollbackCleanup(value), false);
});

test('an outer confirmed rollback cannot upgrade an inner uncertain COMMIT', async () => {
  const inner = fixture({ failAt: ['COMMIT'] }), outer = fixture();let failure;
  try { await withPooledTransaction(outer.pool, () => withPooledTransaction(inner.pool, async () => 'done')); } catch (error) { failure = error; }
  assert.equal(pooledTransactionAllowsRollbackCleanup(failure), false);
});

test('postcommit release error cannot authorize cleanup', async () => {
  const failure = new Error('synthetic release failure'), pool = { async connect() { return { async query() { return { rows: [] }; }, release() { throw failure; } }; } };
  await assert.rejects(withPooledTransaction(pool, async () => 'done'), error => error === failure);
  assert.equal(pooledTransactionAllowsRollbackCleanup(failure), false);
});

test('a reused error from an earlier rollback cannot authorize cleanup after a committed release failure', async () => {
  const failure = new Error('reused synthetic error'), first = fixture();
  await assert.rejects(withPooledTransaction(first.pool, async () => { throw failure; }));
  assert.equal(pooledTransactionAllowsRollbackCleanup(failure), true);
  const pool = { async connect() { return { async query() { return { rows: [] }; }, release() { throw failure; } }; } };
  await assert.rejects(withPooledTransaction(pool, async () => 'committed'), e => e === failure);
  assert.equal(pooledTransactionAllowsRollbackCleanup(failure), false);
});
