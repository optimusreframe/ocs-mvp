import assert from 'node:assert/strict';
import test from 'node:test';
import { revokeStaleSyntheticPortalChallenge } from './portal-login-challenge-cleanup.js';

test('revokes only an OTP challenge created by the synthetic no-service login', async () => {
  let calls = 0;
  const revoked = await revokeStaleSyntheticPortalChallenge({
    response: { stepUpRequired: true, synthetic: true, externalServices: false },
    revoke: async () => { calls += 1; },
  });
  assert.equal(revoked, true);
  assert.equal(calls, 1);
});

test('does not call logout when a stale first-factor response created no challenge', async () => {
  let calls = 0;
  const revoked = await revokeStaleSyntheticPortalChallenge({
    response: { channelSelectionRequired: true, synthetic: true, externalServices: false },
    revoke: async () => { calls += 1; },
  });
  assert.equal(revoked, false);
  assert.equal(calls, 0);
});

test('does not revoke a non-synthetic or external-service challenge', async () => {
  for (const response of [
    { stepUpRequired: true, synthetic: false, externalServices: false },
    { stepUpRequired: true, synthetic: true, externalServices: true },
  ]) {
    let calls = 0;
    assert.equal(await revokeStaleSyntheticPortalChallenge({ response, revoke: async () => { calls += 1; } }), false);
    assert.equal(calls, 0);
  }
});

test('a failed local cleanup is reported as not revoked without escaping', async () => {
  const revoked = await revokeStaleSyntheticPortalChallenge({
    response: { stepUpRequired: true, synthetic: true, externalServices: false },
    revoke: async () => { throw new Error('synthetic local API failure'); },
  });
  assert.equal(revoked, false);
});
