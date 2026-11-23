import assert from 'node:assert/strict';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { test } from 'node:test';
import { createLocalEnvironmentContactChallengeKeyProvider, loadContactChallengeKeyRing } from './contact-challenge-key-provider.js';
import { contactChallengeKey } from './contact-challenge-keyring.js';

const encoded = (key) => key.toString('base64url');

test('local environment provider loads an explicit ring and returns isolated key material', async () => {
  const original = randomBytes(32);
  const originalCopy = Buffer.from(original);
  const provider = createLocalEnvironmentContactChallengeKeyProvider({
    env: { OCS_RUNTIME: 'local-development', OCS_CONTACT_CHALLENGE_HMAC_KEYRING: JSON.stringify({ activeKeyId: 'v2', keys: { v1: encoded(randomBytes(32)), v2: encoded(original) } }) },
  });
  const ring = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  assert.equal(provider.kind, 'local-environment');
  assert.equal(ring.activeKeyId, 'v2');
  assert.deepEqual(ring.keys.get('v2'), original);
  ring.keys.get('v2').fill(0);
  assert.deepEqual(original, originalCopy);
});

test('local provider preserves previous key material for recovery while the active key rotates', async () => {
  const previous = randomBytes(32);
  const active = randomBytes(32);
  const provider = createLocalEnvironmentContactChallengeKeyProvider({
    env: { OCS_RUNTIME: 'local-development', OCS_CONTACT_CHALLENGE_HMAC_KEYRING: JSON.stringify({ activeKeyId: 'v2', keys: { v1: encoded(previous), v2: encoded(active) } }) },
  });
  const recovered = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  assert.equal(recovered.activeKeyId, 'v2');
  assert.deepEqual(recovered.keys.get('v1'), previous);
  assert.deepEqual(recovered.keys.get('v2'), active);
});

test('staged key distribution lets two instances verify across an active-key rotation', async () => {
  const v1 = randomBytes(32);
  const v2 = randomBytes(32);
  const env = { OCS_RUNTIME: 'local-development', OCS_CONTACT_CHALLENGE_HMAC_KEYRING: JSON.stringify({ activeKeyId: 'v1', keys: { v1: encoded(v1) } }) };
  const provider = createLocalEnvironmentContactChallengeKeyProvider({ env });
  const instanceA = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  const instanceB = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  const legacyPayload = Buffer.from('synthetic-pending-challenge-v1');
  const legacyProof = createHmac('sha256', contactChallengeKey(instanceA, 'v1')).update(legacyPayload).digest();

  env.OCS_CONTACT_CHALLENGE_HMAC_KEYRING = JSON.stringify({ activeKeyId: 'v1', keys: { v1: encoded(v1), v2: encoded(v2) } });
  const stagedA = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  const stagedB = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  assert.equal(stagedA.activeKeyId, 'v1');
  assert.equal(stagedB.activeKeyId, 'v1');
  assert.equal(timingSafeEqual(legacyProof, createHmac('sha256', contactChallengeKey(stagedB, 'v1')).update(legacyPayload).digest()), true);

  env.OCS_CONTACT_CHALLENGE_HMAC_KEYRING = JSON.stringify({ activeKeyId: 'v2', keys: { v1: encoded(v1), v2: encoded(v2) } });
  const promotedA = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  const promotedB = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  assert.equal(promotedA.activeKeyId, 'v2');
  const currentPayload = Buffer.from('synthetic-pending-challenge-v2');
  const currentProof = createHmac('sha256', contactChallengeKey(promotedA, 'v2')).update(currentPayload).digest();
  assert.equal(timingSafeEqual(currentProof, createHmac('sha256', contactChallengeKey(promotedB, 'v2')).update(currentPayload).digest()), true);
  assert.equal(timingSafeEqual(legacyProof, createHmac('sha256', contactChallengeKey(promotedB, 'v1')).update(legacyPayload).digest()), true);
});

test('provider outage fails closed and restored ring recovers previous-key verification without fallback', async () => {
  const previous = randomBytes(32);
  const ringJson = JSON.stringify({ activeKeyId: 'v1', keys: { v1: encoded(previous) } });
  let available = true;
  const provider = {
    kind: 'local-recovery-simulation',
    async loadKeyRing() {
      if (!available) throw new Error('simulated provider outage');
      return (await createLocalEnvironmentContactChallengeKeyProvider({ env: { OCS_RUNTIME: 'local-development', OCS_CONTACT_CHALLENGE_HMAC_KEYRING: ringJson } }).loadKeyRing());
    },
  };
  const beforeOutage = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  const payload = Buffer.from('synthetic-recovery-proof');
  const proof = createHmac('sha256', contactChallengeKey(beforeOutage, 'v1')).update(payload).digest();
  available = false;
  await assert.rejects(loadContactChallengeKeyRing({ provider, runtime: 'local-development' }), /could not load/);
  available = true;
  const afterRecovery = await loadContactChallengeKeyRing({ provider, runtime: 'local-development' });
  const recoveredProof = createHmac('sha256', contactChallengeKey(afterRecovery, 'v1')).update(payload).digest();
  assert.equal(timingSafeEqual(proof, recoveredProof), true);
});

test('provider loading fails closed outside local runtime and on unavailable or malformed providers', async () => {
  const valid = { kind: 'local-test', loadKeyRing: async () => ({ activeKeyId: 'v1', keys: new Map([['v1', randomBytes(32)]]) }) };
  await assert.rejects(loadContactChallengeKeyRing({ provider: valid, runtime: 'production' }), /disabled outside the local demo runtime/);
  await assert.rejects(loadContactChallengeKeyRing({ provider: { kind: 'local-test', loadKeyRing: async () => { throw new Error('secret-bearing provider error'); } }, runtime: 'local-development' }), (error) => {
    assert.match(error.message, /could not load/);
    assert.doesNotMatch(error.message, /secret-bearing/);
    return true;
  });
  await assert.rejects(loadContactChallengeKeyRing({ provider: { kind: 'local-test', loadKeyRing: async () => ({ activeKeyId: 'v1', keys: new Map([['v1', Buffer.alloc(16)]]) }) }, runtime: 'local-development' }), /invalid key ring/);
  await assert.rejects(loadContactChallengeKeyRing({ provider: { kind: 'bad kind', loadKeyRing: async () => ({}) }, runtime: 'local-development' }), /contract is invalid/);
});
