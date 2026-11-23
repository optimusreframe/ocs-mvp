import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantRuntimeLeaseProvider } from './runtime-lease-provider.js';

const identity = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  deploymentId: '22222222-2222-4222-8222-222222222222',
  workerKind: 'document-scanner',
  workerRuntimeId: '33333333-3333-4333-8333-333333333333',
  deploymentGeneration: 4,
});

test('runtime lease adapter forwards only explicitly requested per-worker TTL within its bound', async () => {
  const requests = [];
  const repository = {
    async acquireRuntimeLease(input) { requests.push(input); return { ...input, generation: 1 }; },
    async assertRuntimeLeaseCurrent(input) { return input.leaseDurationMs === 900; },
    async renewRuntimeLease(input) { return { ...input, generation: input.generation + 1 }; },
    async releaseRuntimeLease(input) { return { released: true, leaseId: input.leaseId }; },
  };
  const provider = createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 3000 });
  const acquired = await provider.acquire({
    ...identity,
    leaseDurationMs: 900,
  });
  assert.equal(acquired.leaseDurationMs, 900);
  assert.equal(requests[0].leaseDurationMs, 900);
  assert.equal(requests[0].leaseId, acquired.leaseId);
  assert.equal(await provider.assertCurrent(acquired), true);
  const renewed = await provider.renew(acquired);
  assert.equal(renewed.generation, acquired.generation + 1);
  assert.equal((await provider.release(renewed)).released, true);
  await assert.rejects(provider.acquire({ ...identity, leaseDurationMs: 3001 }), /invalid or unavailable/);
  assert.equal(requests.length, 1);
});

test('runtime lease adapter fails closed on a mismatched acquisition response', async () => {
  for (const alter of [
    (lease) => ({ ...lease, agencyId: '44444444-4444-4444-8444-444444444444' }),
    (lease) => ({ ...lease, deploymentGeneration: 5 }),
    (lease) => ({ ...lease, leaseDurationMs: 901 }),
    (lease) => ({ ...lease, generation: 0 }),
    (lease) => ({ ...lease, leaseId: 'not-a-uuid' }),
  ]) {
    const repository = {
      async acquireRuntimeLease(input) { return alter({ ...input, generation: 1 }); },
      async assertRuntimeLeaseCurrent() { return true; },
      async renewRuntimeLease(input) { return input; },
      async releaseRuntimeLease() { return { released: true }; },
    };
    const provider = createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 3000 });
    await assert.rejects(provider.acquire({ ...identity, leaseDurationMs: 900 }), /invalid or unavailable/);
  }
});

test('runtime lease adapter validates renewals, current checks, and release responses', async () => {
  const lease = { ...identity, leaseId: '55555555-5555-4555-8555-555555555555', generation: 2, leaseDurationMs: 900 };
  const repository = {
    async acquireRuntimeLease(input) { return { ...input, generation: 1 }; },
    async assertRuntimeLeaseCurrent() { return 'true'; },
    async renewRuntimeLease(input) { return { ...input, generation: input.generation }; },
    async releaseRuntimeLease() { return { released: 'yes' }; },
  };
  const provider = createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 3000 });
  await assert.rejects(provider.renew(lease), /invalid or unavailable/);
  await assert.rejects(provider.assertCurrent(lease), /invalid or unavailable/);
  await assert.rejects(provider.release(lease), /invalid or unavailable/);
});

test('runtime lease adapter refuses implicit timing policy and undersized maximum', () => {
  const repository = { acquireRuntimeLease() {}, assertRuntimeLeaseCurrent() {}, renewRuntimeLease() {}, releaseRuntimeLease() {} };
  assert.throws(() => createTenantRuntimeLeaseProvider({ repository }), /invalid or unavailable/);
  assert.throws(() => createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 299 }), /invalid or unavailable/);
});
