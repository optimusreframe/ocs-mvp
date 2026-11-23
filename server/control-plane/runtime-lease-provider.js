import { randomUUID } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid() {
  throw new Error('Tenant runtime lease provider is invalid or unavailable.');
}

function assertLeaseIdentity(lease) {
  if (!lease || typeof lease !== 'object' || Array.isArray(lease)
    || !uuid.test(lease.agencyId ?? '') || !uuid.test(lease.deploymentId ?? '')
    || !uuid.test(lease.workerRuntimeId ?? '') || !uuid.test(lease.leaseId ?? '')
    || typeof lease.workerKind !== 'string' || !lease.workerKind
    || !Number.isSafeInteger(lease.deploymentGeneration) || lease.deploymentGeneration < 1
    || !Number.isSafeInteger(lease.generation) || lease.generation < 1
    || !Number.isSafeInteger(lease.leaseDurationMs) || lease.leaseDurationMs < 300) invalid();
}

function assertLeaseMatches(lease, expected, { priorGeneration, maxDurationMs } = {}) {
  assertLeaseIdentity(lease);
  if (lease.agencyId.toLowerCase() !== expected.agencyId.toLowerCase()
    || lease.deploymentId.toLowerCase() !== expected.deploymentId.toLowerCase()
    || lease.workerKind !== expected.workerKind
    || lease.workerRuntimeId.toLowerCase() !== expected.workerRuntimeId.toLowerCase()
    || lease.deploymentGeneration !== expected.deploymentGeneration
    || (expected.leaseId && lease.leaseId.toLowerCase() !== expected.leaseId.toLowerCase())
    || (priorGeneration !== undefined && lease.generation !== priorGeneration + 1)
    || (maxDurationMs !== undefined && lease.leaseDurationMs > maxDurationMs)) invalid();
  return lease;
}

/** Binds a worker process to the durable lease operations of its dedicated control plane. */
export function createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs } = {}) {
  if (!repository || typeof repository.acquireRuntimeLease !== 'function'
    || typeof repository.assertRuntimeLeaseCurrent !== 'function'
    || typeof repository.renewRuntimeLease !== 'function' || typeof repository.releaseRuntimeLease !== 'function'
    || !Number.isSafeInteger(maxLeaseDurationMs) || maxLeaseDurationMs < 300 || maxLeaseDurationMs > 300_000) invalid();
  return Object.freeze({
    kind: 'ocs-runtime-lease-provider',
    async acquire({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseDurationMs } = {}) {
      if (!uuid.test(agencyId ?? '') || !uuid.test(deploymentId ?? '') || !uuid.test(workerRuntimeId ?? '')
        || typeof workerKind !== 'string' || !workerKind
        || !Number.isSafeInteger(deploymentGeneration) || deploymentGeneration < 1
        || !Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 300 || leaseDurationMs > maxLeaseDurationMs) invalid();
      const leaseId = randomUUID();
      const expected = { agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseId };
      return assertLeaseMatches(await repository.acquireRuntimeLease({ ...expected, leaseDurationMs }), expected, { maxDurationMs: leaseDurationMs });
    },
    async renew(lease) {
      assertLeaseIdentity(lease);
      if (lease.leaseDurationMs > maxLeaseDurationMs) invalid();
      const renewed = await repository.renewRuntimeLease(lease);
      return assertLeaseMatches(renewed, lease, { priorGeneration: lease.generation, maxDurationMs: maxLeaseDurationMs });
    },
    async assertCurrent(lease) {
      assertLeaseIdentity(lease);
      const current = await repository.assertRuntimeLeaseCurrent(lease);
      if (typeof current !== 'boolean') invalid();
      return current;
    },
    async release(lease) {
      assertLeaseIdentity(lease);
      const result = await repository.releaseRuntimeLease(lease);
      if (!result || typeof result !== 'object' || typeof result.released !== 'boolean') invalid();
      return result;
    },
  });
}
