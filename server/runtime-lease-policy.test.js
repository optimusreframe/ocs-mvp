import assert from 'node:assert/strict';
import test from 'node:test';
import { parseProductionRuntimeLeasePolicy, PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from './runtime-lease-policy.js';
import { PRODUCTION_LEASED_PROCESS_KINDS } from './production-process-catalog.js';

const selectors = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS['document-scanner'];

test('runtime lease policy requires bounded per-worker TTL and a heartbeat no slower than one third of TTL', () => {
  assert.deepEqual(parseProductionRuntimeLeasePolicy({
    workerKind: 'document-scanner', env: { [selectors.ttlMs]: '900', [selectors.heartbeatMs]: '300' },
  }), { workerKind: 'document-scanner', ttlMs: 900, heartbeatMs: 300 });
  for (const [ttlMs, heartbeatMs] of [['', '100'], ['299', '100'], ['300001', '100'], ['900', '301'], ['900', '99'], ['0900', '100']]) {
    assert.throws(() => parseProductionRuntimeLeasePolicy({
      workerKind: 'document-scanner', env: { [selectors.ttlMs]: ttlMs, [selectors.heartbeatMs]: heartbeatMs },
    }), /missing or invalid/);
  }
});

test('runtime lease policy rejects unknown worker kinds and never supplies default timing', () => {
  assert.throws(() => parseProductionRuntimeLeasePolicy({ workerKind: 'unknown', env: {} }), /missing or invalid/);
  assert.throws(() => parseProductionRuntimeLeasePolicy({ workerKind: 'document-scanner', env: {} }), /missing or invalid/);
});

test('all 15 leased production process kinds use explicit bounded TTL and heartbeat selectors', () => {
  assert.deepEqual(Object.keys(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS), [...PRODUCTION_LEASED_PROCESS_KINDS]);
  assert.equal(PRODUCTION_LEASED_PROCESS_KINDS.length, 15);

  for (const workerKind of PRODUCTION_LEASED_PROCESS_KINDS) {
    const selectors = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[workerKind];
    const env = { [selectors.ttlMs]: '900', [selectors.heartbeatMs]: '300' };
    assert.deepEqual(parseProductionRuntimeLeasePolicy({ workerKind, env }), { workerKind, ttlMs: 900, heartbeatMs: 300 }, `${workerKind} accepts its own explicit lease policy`);

    for (const [ttlMs, heartbeatMs] of [['', '300'], ['299', '99'], ['300001', '100'], ['900', '301'], ['900', '99']]) {
      assert.throws(() => parseProductionRuntimeLeasePolicy({
        workerKind,
        env: { [selectors.ttlMs]: ttlMs, [selectors.heartbeatMs]: heartbeatMs },
      }), /missing or invalid/, `${workerKind} rejects TTL ${ttlMs || '(missing)'} / heartbeat ${heartbeatMs}`);
    }
    assert.throws(() => parseProductionRuntimeLeasePolicy({ workerKind, env: {} }), /missing or invalid/, `${workerKind} has no implicit timing default`);
  }
});
