import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createBackupRestoreTargetLeaseChallenge } from '../db/backup-restore-target-attestation.js';
import { createBackupRestoreTargetProviderAdapter } from '../db/backup-restore-target-provider.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyId = 'synthetic-provider';

function attestation(scope, leaseId, generation, leaseDurationMs) {
  const issuedAt = new Date().toISOString();
  const payload = createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt });
  return Object.freeze({ keyId, payload, signature: sign(null, payload, privateKey) });
}

export function signedTargetLeaseFields(scope, { generation = 1, leaseDurationMs = 30_000, leaseId = randomUUID(), onRenew = () => {} } = {}) {
  return Object.freeze({
    leaseId, leaseGeneration: generation, leaseDurationMs,
    attestation: attestation(scope, leaseId, generation, leaseDurationMs),
    async renew({ generation: priorGeneration }) {
      onRenew();
      const nextGeneration = priorGeneration + 1;
      return Object.freeze({ generation: nextGeneration, leaseDurationMs,
        attestation: attestation(scope, leaseId, nextGeneration, leaseDurationMs) });
    },
  });
}

export function createSyntheticTargetProvider({ scope, openDedicatedTarget, monotonicNow } = {}) {
  return createBackupRestoreTargetProviderAdapter({
    openDedicatedTarget,
    ...(monotonicNow ? { monotonicNow } : {}),
    trustedProviderKeys: new Map([[scope.agencyId, new Map([[keyId, publicKey]])]]),
    attestationPolicy: { maxAgeMs: 300_000 },
    timeoutPolicy: { targetOperationMs: 30_000, providerCallMs: 5_000, closeDrainMs: 5_000 },
  });
}
