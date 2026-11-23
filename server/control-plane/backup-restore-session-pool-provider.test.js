import assert from 'node:assert/strict';
import test from 'node:test';
import { assertBackupRestoreSessionPoolLease, createBackupRestoreSessionPoolProviderAdapter } from './backup-restore-session-pool-provider.js';

const scope = Object.freeze({ agencyId: '11111111-1111-4111-8111-111111111111', deploymentId: '41111111-1111-4111-8111-111111111111' });

test('session pool provider binds a branded lease to agency deployment and closes idempotently', async () => {
  let openedScope;
  let closes = 0;
  const pool = { async query() { return { rows: [], rowCount: 0 }; } };
  const provider = createBackupRestoreSessionPoolProviderAdapter({
    async openControlPlanePool({ scope: requested }) { openedScope = requested; return { pool, async close() { closes += 1; } }; },
  });
  const lease = await provider.open({ scope });
  assert.deepEqual(openedScope, scope);
  assert.equal(assertBackupRestoreSessionPoolLease(lease, scope), lease);
  assert.equal(lease.pool, pool);
  await lease.close();
  await lease.close();
  assert.equal(closes, 1);
  assert.throws(() => assertBackupRestoreSessionPoolLease(lease, scope), /invalid or unavailable/);
});

test('session pool provider rejects a different deployment scope and sanitizes provider errors', async () => {
  let calls = 0;
  const provider = createBackupRestoreSessionPoolProviderAdapter({
    async openControlPlanePool() { calls += 1; throw new Error('secret pool details'); },
  });
  await assert.rejects(provider.open({ scope: { ...scope, deploymentId: '51111111-1111-4111-8111-111111111111' } }), /invalid or unavailable/);
  await assert.rejects(provider.open({ scope }), (error) => error.message.includes('invalid or unavailable') && !error.message.includes('secret'));
  assert.equal(calls, 2, 'only the valid deployment scope reaches the injected provider');
  assert.throws(() => createBackupRestoreSessionPoolProviderAdapter(), /invalid or unavailable/);
});

test('session pool lease retries a failed close and shares concurrent close attempts', async () => {
  let attempts = 0;
  let releaseClose;
  const provider = createBackupRestoreSessionPoolProviderAdapter({
    async openControlPlanePool() {
      return {
        pool: { async query() { return { rows: [], rowCount: 0 }; } },
        async close() {
          attempts += 1;
          if (attempts === 1) throw new Error('sensitive close details');
          await new Promise((resolve) => { releaseClose = resolve; });
        },
      };
    },
  });
  const lease = await provider.open({ scope });
  await assert.rejects(lease.close(), (error) => error.message.includes('invalid or unavailable') && !error.message.includes('sensitive'));
  assert.equal(assertBackupRestoreSessionPoolLease(lease, scope), lease, 'failed close leaves the lease open for retry');
  const first = lease.close();
  await new Promise((resolve) => setImmediate(resolve));
  const second = lease.close();
  assert.equal(attempts, 2, 'concurrent close calls share one provider call');
  releaseClose();
  await Promise.all([first, second]);
  await lease.close();
  assert.equal(attempts, 2);
});

