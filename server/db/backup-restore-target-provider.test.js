import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { createAgencyScopedBackupRestoreTarget } from './backup-restore-worker.js';
import { assertBackupRestoreTargetLease, createBackupRestoreTargetLifecycleSummary, createBackupRestoreTargetProviderAdapter, createControlPlaneBackupRestoreTargetProviderAdapter } from './backup-restore-target-provider.js';
import { createBackupRestoreTargetProviderRegistry, evaluateBackupRestoreTargetProviderCoverage } from './backup-restore-target-provider-registry.js';
import { createBackupRestoreTargetLeaseChallenge } from './backup-restore-target-attestation.js';

const scope = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  deploymentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  databaseResourceId: 'db:agency-a',
});
const otherScope = Object.freeze({
  agencyId: '22222222-2222-4222-8222-222222222222',
  deploymentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  databaseResourceId: 'db:agency-b',
});
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const providerKeyId = 'synthetic-target-provider';
const trustedProviderKeys = new Map([
  [scope.agencyId, new Map([[providerKeyId, publicKey]])],
  [otherScope.agencyId, new Map([[providerKeyId, publicKey]])],
]);

function signedAttestation(targetScope, leaseId, generation, leaseDurationMs) {
  const issuedAt = new Date().toISOString();
  const payload = createBackupRestoreTargetLeaseChallenge({ scope: targetScope, leaseId, generation, leaseDurationMs, issuedAt });
  return { keyId: providerKeyId, payload, signature: sign(null, payload, privateKey) };
}

function createTestProvider({ openDedicatedTarget, monotonicNow, timeoutPolicy = { targetOperationMs: 1_000, providerCallMs: 1_000, closeDrainMs: 1_000 }, onLifecycleEvent } = {}) {
  return createBackupRestoreTargetProviderAdapter({
    openDedicatedTarget, ...(monotonicNow ? { monotonicNow } : {}), trustedProviderKeys,
    attestationPolicy: { maxAgeMs: 300_000 }, timeoutPolicy, ...(onLifecycleEvent ? { onLifecycleEvent } : {}),
  });
}

function targetFor(targetScope) {
  return createAgencyScopedBackupRestoreTarget({
    ...targetScope,
    async prepare() { return 'synthetic-scratch'; },
    async restore() { return 'synthetic-restore'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup() { return { removed: true }; },
  });
}

function providerLeaseFields(targetScope, leaseGeneration = 1, leaseDurationMs = 30_000, leaseId = randomUUID()) {
  return {
    leaseId, leaseDurationMs,
    leaseGeneration,
    attestation: signedAttestation(targetScope, leaseId, leaseGeneration, leaseDurationMs),
    async renew({ generation }) {
      const nextGeneration = generation + 1;
      const nextDuration = 30_000;
      return { generation: nextGeneration, leaseDurationMs: nextDuration,
        attestation: signedAttestation(targetScope, leaseId, nextGeneration, nextDuration) };
    },
  };
}

test('target provider leases an exact agency binding and closes the provider resource once', async () => {
  let closes = 0;
  let requestedScope;
  const provider = createTestProvider({
    async openDedicatedTarget(request) {
      requestedScope = request.scope;
      return { databaseResourceId: scope.databaseResourceId, target: targetFor(scope), ...providerLeaseFields(scope), async close() { closes += 1; } };
    },
  });
  const lease = await provider.open({ scope });
  assert.deepEqual(requestedScope, scope);
  assert.equal(assertBackupRestoreTargetLease(lease, scope), lease);
  await lease.close();
  await lease.close();
  assert.equal(closes, 1);
  assert.throws(() => assertBackupRestoreTargetLease(lease, scope), /provider is invalid/);
});

test('control-plane provider adapter revalidates agency key authority on open and every renewal', async () => {
  const generations = [];
  const controlPlaneRepository = {
    async verifyBackupRestoreTargetLeaseAttestation(input) {
      generations.push(input.generation);
      return {
        leaseId: input.leaseId, generation: input.generation,
        leaseDurationMs: input.leaseDurationMs, issuedAt: new Date().toISOString(), providerKeyId,
      };
    },
  };
  const provider = createControlPlaneBackupRestoreTargetProviderAdapter({
    controlPlaneRepository,
    agencyId: scope.agencyId,
    timeoutPolicy: { targetOperationMs: 1_000, providerCallMs: 1_000, closeDrainMs: 1_000 },
    onLifecycleEvent() {},
    async openDedicatedTarget() {
      return { databaseResourceId: scope.databaseResourceId, target: targetFor(scope), ...providerLeaseFields(scope), async close() {} };
    },
  });
  const lease = await provider.open({ scope });
  assert.deepEqual(generations, [1]);
  await lease.renew();
  assert.deepEqual(generations, [1, 2]);
  await lease.close();
});

test('provider closes an opened resource and refuses database or agency scope mismatch', async () => {
  let closes = 0;
  const wrongDatabaseProvider = createTestProvider({
    async openDedicatedTarget() {
      return { databaseResourceId: 'db:agency-b', target: targetFor(scope), ...providerLeaseFields(scope), async close() { closes += 1; } };
    },
  });
  await assert.rejects(wrongDatabaseProvider.open({ scope }), /provider is invalid/);
  assert.equal(closes, 1);

  const wrongAgencyProvider = createTestProvider({
    async openDedicatedTarget() {
      return { databaseResourceId: scope.databaseResourceId, target: targetFor(otherScope), ...providerLeaseFields(scope), async close() { closes += 1; } };
    },
  });
  await assert.rejects(wrongAgencyProvider.open({ scope }), /provider is invalid/);
  assert.equal(closes, 2);
});

test('provider rejects forged open evidence, closes its resource, and permits a clean reopen', async () => {
  let opens = 0;
  let closes = 0;
  const provider = createTestProvider({
    async openDedicatedTarget() {
      opens += 1;
      const lease = providerLeaseFields(scope);
      return {
        databaseResourceId: scope.databaseResourceId, target: targetFor(scope), ...lease,
        ...(opens === 1 ? { attestation: { ...lease.attestation, signature: Buffer.alloc(64) } } : {}),
        async close() { closes += 1; },
      };
    },
  });
  await assert.rejects(provider.open({ scope }), /provider is invalid/);
  assert.equal(closes, 1);
  const lease = await provider.open({ scope });
  assert.equal(assertBackupRestoreTargetLease(lease, scope), lease);
  await lease.close();
});

test('provider errors are sanitized and malformed scopes fail before the provider is invoked', async () => {
  let opens = 0;
  const brokenProvider = createTestProvider({
    async openDedicatedTarget() { opens += 1; throw new Error('private endpoint and credential'); },
  });
  await assert.rejects(brokenProvider.open({ scope: { ...scope, secret: 'must-not-enter-scope' } }), /provider is invalid/);
  assert.equal(opens, 0);
  await assert.rejects(brokenProvider.open({ scope }), (error) => {
    assert.equal(error.message.includes('private endpoint'), false);
    assert.equal(error.message.includes('credential'), false);
    return true;
  });
  assert.equal(opens, 1);
});

test('target provider reserves a scope during open and releases it only after successful close', async () => {
  let opens = 0;
  let closeAttempts = 0;
  let finishOpen;
  const provider = createTestProvider({
    async openDedicatedTarget() {
      opens += 1;
      if (opens === 1) await new Promise((resolve) => { finishOpen = resolve; });
      return {
        databaseResourceId: scope.databaseResourceId, target: targetFor(scope),
        ...providerLeaseFields(scope),
        async close() { closeAttempts += 1; if (closeAttempts === 1) throw new Error('private close failure'); },
      };
    },
  });
  const firstOpen = provider.open({ scope });
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(provider.open({ scope }), /provider is invalid/);
  assert.equal(opens, 1, 'duplicate scope is rejected while the first open is pending');
  finishOpen();
  const lease = await firstOpen;
  await assert.rejects(lease.close(), /provider is invalid/);
  assert.equal(assertBackupRestoreTargetLease(lease, scope), lease, 'failed close preserves lease authority for retry');
  await lease.close();
  assert.equal(closeAttempts, 2, 'failed close remains retryable');
  const replacement = await provider.open({ scope });
  assert.equal(opens, 2, 'scope becomes available after close succeeds');
  await replacement.close();
});

test('provider open deadline retains the scope until a late resource is closed', async () => {
  let finishOpen;
  let closes = 0;
  let lateClosed;
  const lateClosedPromise = new Promise((resolve) => { lateClosed = resolve; });
  let opens = 0;
  const provider = createTestProvider({
    timeoutPolicy: { targetOperationMs: 1_000, providerCallMs: 20, closeDrainMs: 100 },
    onLifecycleEvent({ event }) { if (event === 'target.open.late_resource_closed') lateClosed(); },
    async openDedicatedTarget() {
      opens += 1;
      if (opens === 1) await new Promise((resolve) => { finishOpen = resolve; });
      return { databaseResourceId: scope.databaseResourceId, target: targetFor(scope), ...providerLeaseFields(scope), async close() { closes += 1; } };
    },
  });
  await assert.rejects(provider.open({ scope }), /provider is invalid/);
  await assert.rejects(provider.open({ scope }), /provider is invalid/, 'a timed-out open retains its reservation');
  finishOpen();
  await lateClosedPromise;
  assert.equal(closes, 1);
  const replacement = await provider.open({ scope });
  await replacement.close();
});

test('dedicated target scopes for separate agencies can open concurrently without cross-tenant binding', async () => {
  const openedScopes = [];
  const provider = createTestProvider({
    async openDedicatedTarget({ scope: requestedScope }) {
      openedScopes.push(requestedScope);
      return {
        databaseResourceId: requestedScope.databaseResourceId,
        target: targetFor(requestedScope),
        ...providerLeaseFields(requestedScope),
        async close() {},
      };
    },
  });
  const [agencyA, agencyB] = await Promise.all([
    provider.open({ scope }), provider.open({ scope: otherScope }),
  ]);
  assert.deepEqual(openedScopes.map(({ agencyId }) => agencyId).sort(), [scope.agencyId, otherScope.agencyId].sort());
  assert.equal(assertBackupRestoreTargetLease(agencyA, scope), agencyA);
  assert.equal(assertBackupRestoreTargetLease(agencyB, otherScope), agencyB);
  await Promise.all([agencyA.close(), agencyB.close()]);
});

test('provider coverage requires exact dedicated-environment coverage and returns aggregate counts only', () => {
  const registry = createBackupRestoreTargetProviderRegistry({
    [scope.agencyId]: () => {},
    [otherScope.agencyId]: () => {},
  });
  const exact = evaluateBackupRestoreTargetProviderCoverage({
    activeAgencyIds: [scope.agencyId.toUpperCase(), otherScope.agencyId], registry,
  });
  assert.deepEqual(exact, {
    status: 'passed', code: 'dedicated_provider_coverage_complete',
    activeAgencyCount: 2, registeredProviderCount: 2, coveredAgencyCount: 2,
    missingProviderCount: 0, unexpectedProviderCount: 0,
  });
  const partial = evaluateBackupRestoreTargetProviderCoverage({ activeAgencyIds: [scope.agencyId], registry });
  assert.deepEqual(partial, {
    status: 'blocked', code: 'dedicated_provider_coverage_incomplete',
    activeAgencyCount: 1, registeredProviderCount: 2, coveredAgencyCount: 1,
    missingProviderCount: 0, unexpectedProviderCount: 1,
  });
  const missing = evaluateBackupRestoreTargetProviderCoverage({
    activeAgencyIds: [scope.agencyId, otherScope.agencyId], registry: createBackupRestoreTargetProviderRegistry({ [scope.agencyId]: () => {} }),
  });
  assert.equal(missing.status, 'blocked');
  assert.equal(missing.missingProviderCount, 1);
  assert.equal(missing.unexpectedProviderCount, 0);
  assert.doesNotMatch(JSON.stringify(exact), /11111111|22222222/);
});

test('provider coverage fails closed for absent, invalid, duplicate, or empty active agency inventory', () => {
  const registry = createBackupRestoreTargetProviderRegistry({});
  const absent = evaluateBackupRestoreTargetProviderCoverage({ registry });
  assert.equal(absent.status, 'blocked');
  assert.equal(absent.code, 'active_agency_inventory_unavailable');
  assert.equal(absent.activeAgencyCount, null);
  assert.equal(absent.registeredProviderCount, 0);
  assert.equal(evaluateBackupRestoreTargetProviderCoverage({ activeAgencyIds: ['private-marker'], registry }).code, 'active_agency_inventory_invalid');
  assert.equal(evaluateBackupRestoreTargetProviderCoverage({ activeAgencyIds: [scope.agencyId, scope.agencyId.toUpperCase()], registry }).code, 'active_agency_inventory_invalid');
  const empty = evaluateBackupRestoreTargetProviderCoverage({ activeAgencyIds: [], registry });
  assert.equal(empty.status, 'blocked');
  assert.equal(empty.activeAgencyCount, 0);
});

test('local lifecycle summary accepts only allowlisted event shapes and exports aggregates without identifiers', async () => {
  const summary = createBackupRestoreTargetLifecycleSummary();
  assert.equal(summary.record({ event: 'target.operation.started', generation: 1, sessionId: 'must-not-be-kept' }), false);
  const provider = createTestProvider({
    onLifecycleEvent: (event) => summary.record(event),
    async openDedicatedTarget() {
      return { databaseResourceId: scope.databaseResourceId, target: targetFor(scope), ...providerLeaseFields(scope), async close() {} };
    },
  });
  const lease = await provider.open({ scope });
  await lease.target.prepare({});
  await lease.close();
  assert.deepEqual(summary.snapshot(), {
    total: 4,
    events: {
      'target.lease.closed': 1,
      'target.lease.renewed': 1,
      'target.operation.completed': 1,
      'target.operation.started': 1,
    },
  });
  assert.deepEqual(Object.keys(summary.snapshot()).sort(), ['events', 'total']);
});

test('target lease renewals are monotonic, expire closed to work, and recover through a fresh lease', async () => {
  let clock = 1_000;
  let renewalCalls = 0;
  const provider = createTestProvider({
    monotonicNow: () => clock,
    async openDedicatedTarget() {
      const leaseId = randomUUID();
      return {
        databaseResourceId: scope.databaseResourceId, target: targetFor(scope),
        ...providerLeaseFields(scope, 1, 1_000, leaseId),
        async renew({ generation }) {
          renewalCalls += 1;
          const nextGeneration = generation + 1;
          return { generation: nextGeneration, leaseDurationMs: 1_000,
            attestation: signedAttestation(scope, leaseId, nextGeneration, 1_000) };
        },
        async close() {},
      };
    },
  });
  const first = await provider.open({ scope });
  clock = 1_500;
  await first.renew();
  assert.equal(first.generation, 2);
  assert.equal(assertBackupRestoreTargetLease(first, scope), first);
  clock = 2_500;
  assert.throws(() => assertBackupRestoreTargetLease(first, scope), (error) => error.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST');
  await assert.rejects(first.renew(), (error) => error.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST');
  assert.equal(renewalCalls, 1, 'an expired lease cannot be resurrected');
  await first.close();
  const replacement = await provider.open({ scope });
  assert.equal(assertBackupRestoreTargetLease(replacement, scope), replacement);
  await replacement.close();
});

test('target provider rejects stale renewal generations and invalid lease durations', async () => {
  const provider = createTestProvider({
    async openDedicatedTarget() {
      const leaseId = randomUUID();
      return {
        databaseResourceId: scope.databaseResourceId, target: targetFor(scope),
        ...providerLeaseFields(scope, 4, 5_000, leaseId),
        async renew() { return { generation: 4, leaseDurationMs: 5_000,
          attestation: signedAttestation(scope, leaseId, 4, 5_000) }; }, async close() {},
      };
    },
  });
  const lease = await provider.open({ scope });
  await assert.rejects(lease.renew(), (error) => error.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST');
  await lease.close();
  const invalidDuration = createTestProvider({
    async openDedicatedTarget() {
      const leaseId = randomUUID();
      return {
        databaseResourceId: scope.databaseResourceId, target: targetFor(scope),
        ...providerLeaseFields(scope, 1, 30_000, leaseId), leaseDurationMs: 300_001,
        async renew({ generation }) {
          const nextGeneration = generation + 1;
          return { generation: nextGeneration, leaseDurationMs: 1_000,
            attestation: signedAttestation(scope, leaseId, nextGeneration, 1_000) };
        }, async close() {},
      };
    },
  });
  await assert.rejects(invalidDuration.open({ scope }), /provider is invalid/);
});

test('provider renewal deadline fences the lease and waits for ambiguous renewal before closing', async () => {
  let beginRenew;
  let finishRenew;
  let closes = 0;
  let renewalCalls = 0;
  const provider = createTestProvider({
    timeoutPolicy: { targetOperationMs: 1_000, providerCallMs: 20, closeDrainMs: 20 },
    async openDedicatedTarget() {
      const leaseId = randomUUID();
      return {
        databaseResourceId: scope.databaseResourceId, target: targetFor(scope),
        ...providerLeaseFields(scope, 1, 30_000, leaseId),
        async renew({ generation }) {
          renewalCalls += 1;
          beginRenew();
          const nextGeneration = generation + 1;
          return await new Promise((resolve) => {
            finishRenew = () => resolve({ generation: nextGeneration, leaseDurationMs: 30_000,
              attestation: signedAttestation(scope, leaseId, nextGeneration, 30_000) });
          });
        },
        async close() { closes += 1; },
      };
    },
  });
  const lease = await provider.open({ scope });
  const started = new Promise((resolve) => { beginRenew = resolve; });
  const renewing = lease.renew();
  await started;
  await assert.rejects(renewing, (error) => error.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST');
  assert.equal(renewalCalls, 1);
  await assert.rejects(lease.close(), /provider is invalid/);
  assert.equal(closes, 0, 'close waits while provider renewal outcome is uncertain');
  finishRenew();
  await new Promise((resolve) => setImmediate(resolve));
  await lease.close();
  assert.equal(closes, 1);
  await assert.rejects(lease.target.prepare({}), (error) => error.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST');
});

test('closing a target lease waits for an in-flight cleanup operation', async () => {
  let beginCleanup;
  let finishCleanup;
  let providerCloses = 0;
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare() { return 'scratch'; }, async restore() { return 'restore'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup() {
      beginCleanup();
      await new Promise((resolve) => { finishCleanup = resolve; });
      return { removed: true };
    },
  });
  const provider = createTestProvider({
    async openDedicatedTarget() {
      const leaseId = randomUUID();
      return {
        databaseResourceId: scope.databaseResourceId, target,
        ...providerLeaseFields(scope, 1, 30_000, leaseId),
        async renew({ generation }) {
          const nextGeneration = generation + 1;
          return { generation: nextGeneration, leaseDurationMs: 30_000,
            attestation: signedAttestation(scope, leaseId, nextGeneration, 30_000) };
        },
        async close() { providerCloses += 1; },
      };
    },
  });
  const lease = await provider.open({ scope });
  const started = new Promise((resolve) => { beginCleanup = resolve; });
  const operation = lease.target.cleanup({ artifactId: '44444444-4444-4444-8444-444444444444', sessionId: '33333333-3333-4333-8333-333333333333' });
  await started;
  let closeFinished = false;
  const closing = lease.close().then(() => { closeFinished = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(providerCloses, 0, 'provider resource remains open for the in-flight operation');
  assert.equal(closeFinished, false);
  finishCleanup();
  const receipt = await operation;
  assert.equal(receipt.removed, true);
  await closing;
  assert.equal(providerCloses, 1);
});

test('target operation deadline aborts cooperative cleanup and preserves close safety', async () => {
  let closeCalls = 0;
  let sawAbort = false;
  const events = [];
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare() { return 'scratch'; }, async restore() { return 'restore'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup({ signal }) {
      await new Promise((resolve, reject) => {
        if (signal.aborted) { sawAbort = true; reject(new Error('cancelled')); return; }
        signal.addEventListener('abort', () => { sawAbort = true; reject(new Error('cancelled')); }, { once: true });
      });
      return { removed: true };
    },
  });
  const provider = createTestProvider({
    timeoutPolicy: { targetOperationMs: 20, providerCallMs: 100, closeDrainMs: 100 },
    onLifecycleEvent(event) { events.push(event); },
    async openDedicatedTarget() {
      return { databaseResourceId: scope.databaseResourceId, target, ...providerLeaseFields(scope), async close() { closeCalls += 1; } };
    },
  });
  const lease = await provider.open({ scope });
  await assert.rejects(lease.target.cleanup({ artifactId: '44444444-4444-4444-8444-444444444444', sessionId: '33333333-3333-4333-8333-333333333333' }),
    (error) => error.code === 'BACKUP_RESTORE_TARGET_OPERATION_TIMEOUT');
  assert.equal(sawAbort, true);
  await lease.close();
  assert.equal(closeCalls, 1);
  assert.deepEqual(events.map(({ event }) => event), [
    'target.lease.renewed', 'target.operation.started', 'target.operation.timed_out', 'target.lease.closed',
  ]);
  assert.deepEqual(Object.keys(events[0]).sort(), ['event', 'generation', 'leaseDurationMs']);
  assert.deepEqual(Object.keys(events[2]).sort(), ['event', 'generation', 'timeoutMs']);
});

test('uncooperative timed-out target stays reserved until the operation settles and close is retried', async () => {
  let beginOperation;
  let finishOperation;
  let closeCalls = 0;
  const target = createAgencyScopedBackupRestoreTarget({
    ...scope,
    async prepare() {
      beginOperation();
      await new Promise((resolve) => { finishOperation = resolve; });
      return 'scratch';
    }, async restore() { return 'restore'; },
    async verify() { return { schemaFingerprint: 'a'.repeat(64), recordFingerprint: 'b'.repeat(64), tableCount: 1, rowCount: 0 }; },
    async cleanup() { return { removed: true }; },
  });
  const provider = createTestProvider({
    timeoutPolicy: { targetOperationMs: 20, providerCallMs: 100, closeDrainMs: 20 },
    async openDedicatedTarget() {
      return { databaseResourceId: scope.databaseResourceId, target, ...providerLeaseFields(scope), async close() { closeCalls += 1; } };
    },
  });
  const lease = await provider.open({ scope });
  const started = new Promise((resolve) => { beginOperation = resolve; });
  const operation = lease.target.prepare({});
  await started;
  await assert.rejects(operation, (error) => error.code === 'BACKUP_RESTORE_TARGET_OPERATION_TIMEOUT');
  await assert.rejects(lease.close(), /provider is invalid/);
  assert.equal(closeCalls, 0, 'a provider resource cannot close while a timed-out operation is still running');
  await assert.rejects(provider.open({ scope }), /provider is invalid/, 'the uncertain scope remains reserved');
  finishOperation();
  await new Promise((resolve) => setImmediate(resolve));
  await lease.close();
  assert.equal(closeCalls, 1);
  const replacement = await provider.open({ scope });
  await replacement.close();
});

