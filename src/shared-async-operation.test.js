import assert from 'node:assert/strict';
import test from 'node:test';
import { createSharedAsyncOperation } from './shared-async-operation.js';

test('concurrent callers share one in-flight operation and its outcome', async () => {
  let resolve;
  let calls = 0;
  const run = createSharedAsyncOperation(() => {
    calls++;
    if (calls > 1) return Promise.resolve('retried');
    return new Promise((resolveResult) => { resolve = resolveResult; });
  });

  const first = run('logout');
  const second = run('role-switch');
  assert.equal(first, second);
  assert.equal(calls, 1);
  resolve('revoked');
  assert.deepEqual(await Promise.all([first, second]), ['revoked', 'revoked']);

  assert.equal(await run('retry-after-completion'), 'retried');
  assert.equal(calls, 2);
});

test('a rejected shared operation is delivered to each caller and permits retry', async () => {
  let calls = 0;
  const run = createSharedAsyncOperation(async () => {
    calls++;
    if (calls === 1) throw new Error('revocation unconfirmed');
    return 'revoked';
  });

  const first = run();
  const second = run();
  assert.equal(first, second);
  const outcomes = await Promise.allSettled([first, second]);
  assert.equal(calls, 1);
  assert.deepEqual(outcomes.map((item) => item.status), ['rejected', 'rejected']);
  assert.equal(await run(), 'revoked');
  assert.equal(calls, 2);
});
