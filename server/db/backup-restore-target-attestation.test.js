import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { assertBackupRestoreTargetLeaseAttestation, createBackupRestoreTargetLeaseChallenge } from './backup-restore-target-attestation.js';

const scope = Object.freeze({
  agencyId: '11111111-1111-4111-8111-111111111111',
  deploymentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  databaseResourceId: 'db:agency-a',
});
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyId = 'synthetic-target-provider';
const nowMs = Date.parse('2026-11-04T12:00:00.000Z');

function signedAttestation({ issuedAt = new Date(nowMs - 10_000).toISOString(), leaseId = randomUUID(), generation = 3, leaseDurationMs = 30_000 } = {}) {
  const payload = createBackupRestoreTargetLeaseChallenge({ scope, leaseId, generation, leaseDurationMs, issuedAt });
  return {
    leaseId, generation, leaseDurationMs,
    attestation: { keyId, payload, signature: sign(null, payload, privateKey) },
  };
}

test('signed target lease evidence binds agency, deployment, database, lease generation and freshness', () => {
  const lease = signedAttestation();
  const trustedProviderKeys = new Map([[scope.agencyId, new Map([[keyId, publicKey]])]]);
  const verified = assertBackupRestoreTargetLeaseAttestation({
    ...lease, scope, trustedProviderKeys, maxAgeMs: 60_000, now: () => nowMs,
  });
  assert.deepEqual(verified, {
    leaseId: lease.leaseId, generation: lease.generation, leaseDurationMs: lease.leaseDurationMs,
    issuedAt: new Date(nowMs - 10_000).toISOString(), providerKeyId: keyId,
  });
});

test('target lease evidence rejects altered bindings, stale/future timestamps, and untrusted signatures', () => {
  const lease = signedAttestation();
  const trustedProviderKeys = new Map([[scope.agencyId, new Map([[keyId, publicKey]])]]);
  const verify = (overrides = {}) => assertBackupRestoreTargetLeaseAttestation({
    ...lease, scope, trustedProviderKeys, maxAgeMs: 60_000, now: () => nowMs, ...overrides,
  });
  assert.throws(() => verify({ scope: { ...scope, databaseResourceId: 'db:another-agency' } }), /attestation is invalid/);
  assert.throws(() => verify({ generation: lease.generation + 1 }), /attestation is invalid/);
  assert.throws(() => verify({ maxAgeMs: 1_000 }), /attestation is invalid/);
  assert.throws(() => verify({ attestation: signedAttestation({
    issuedAt: new Date(nowMs + 1).toISOString(), leaseId: lease.leaseId,
    generation: lease.generation, leaseDurationMs: lease.leaseDurationMs,
  }).attestation }), /attestation is invalid/);
  assert.throws(() => verify({ trustedProviderKeys: new Map() }), /attestation is invalid/);
  const altered = { ...lease.attestation, signature: Buffer.alloc(64) };
  assert.throws(() => verify({ attestation: altered }), /attestation is invalid/);
});
