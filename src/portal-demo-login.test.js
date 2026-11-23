import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDemoPortalStepUpChallenge, demoPortalCredentials, demoPortalVerifiedDeliveryChannels, matchDemoPortalLogin, verifyDemoPortalStepUp } from './portal-demo-login.js';

const demo = demoPortalCredentials();

test('demo client portal accepts claim number and ZIP code together', () => {
  assert.deepEqual(matchDemoPortalLogin({ method: 'claim_zip', claimNumber: ` ${demo.claimNumber.toLowerCase()} `, zipCode: demo.zipCode }), {
    authenticated: true,
    claimId: demo.claimNumber,
  });
});

test('demo client portal accepts either email or phone with ZIP code and last name', () => {
  for (const contact of [demo.email.toUpperCase(), '(555) 555-0136']) {
    assert.deepEqual(matchDemoPortalLogin({ method: 'contact_zip_last_name', contact, zipCode: demo.zipCode, lastName: 'demo' }), {
      authenticated: true,
      claimId: demo.claimNumber,
    });
  }
});

test('demo client portal rejects partial, mismatched, or unknown credentials', () => {
  assert.deepEqual(matchDemoPortalLogin({ method: 'claim_zip', claimNumber: demo.claimNumber, zipCode: '32802' }), { authenticated: false });
  assert.deepEqual(matchDemoPortalLogin({ method: 'contact_zip_last_name', contact: demo.email, zipCode: demo.zipCode }), { authenticated: false });
  assert.deepEqual(matchDemoPortalLogin({ method: 'contact_zip_last_name', contact: 'unknown@example.invalid', zipCode: demo.zipCode, lastName: demo.lastName }), { authenticated: false });
  assert.deepEqual(matchDemoPortalLogin({ method: 'unsupported', claimNumber: demo.claimNumber, zipCode: demo.zipCode }), { authenticated: false });
});

test('demo client portal requires a second synthetic verification step before granting portal access', () => {
  const challenge = createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, deliveryChannel: 'sms', now: 1_000 });
  assert.equal(challenge.deliveryChannel, 'sms');
  assert.ok(Object.isFrozen(challenge));
  assert.match(challenge.demoCode, /^\d{6}$/);
  const wrongCode = challenge.demoCode === '000000' ? '000001' : '000000';
  const verified = verifyDemoPortalStepUp({ challenge, code: challenge.demoCode, now: 1_100 });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.claimId, demo.claimNumber);
  assert.equal(verifyDemoPortalStepUp({ challenge: verified.challenge, code: challenge.demoCode, now: 1_200 }).status, 'consumed');
  assert.equal(verifyDemoPortalStepUp({ challenge, code: wrongCode, now: 1_100 }).status, 'attempt_failed');
  assert.equal(createDemoPortalStepUpChallenge({ claimId: 'OCS-26-OTHER', now: 1_000 }), null);
  assert.equal(createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, now: 1_000 }), null, 'a demo challenge requires an explicit verified-channel choice');
  assert.equal(createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, deliveryChannel: 'whatsapp', now: 1_000 }), null);
  assert.equal(createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, now: 1_000, cryptoApi: null }), null);
});

test('demo step-up options include only verified channels and expose masked destinations', () => {
  const channels = demoPortalVerifiedDeliveryChannels();
  assert.deepEqual(channels.map(item => item.channel), ['email', 'sms']);
  assert.equal(channels[0].maskedAddress, 'c••••••@example.invalid');
  assert.equal(channels[1].maskedAddress, '••• ••• 0136');
  assert.ok(!channels[0].maskedAddress.includes(demo.email));
  assert.ok(!channels[1].maskedAddress.includes('555-0136'));
  assert.deepEqual(demoPortalVerifiedDeliveryChannels({ ...demo, emailVerificationStatus: 'unverified' }).map(item => item.channel), ['sms']);
  assert.deepEqual(demoPortalVerifiedDeliveryChannels({ ...demo, phoneVerificationStatus: 'pending' }).map(item => item.channel), ['email']);
  assert.deepEqual(demoPortalVerifiedDeliveryChannels({ ...demo, emailVerificationStatus: 'unverified', phoneVerificationStatus: 'pending' }), []);
  assert.equal(createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, deliveryChannel: 'whatsapp', now: 1_000 }), null);
});

test('demo step-up includes its email channel in the immutable challenge', () => {
  const challenge = createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, deliveryChannel: 'email', now: 1_000 });
  assert.equal(challenge.deliveryChannel, 'email');
  assert.ok(Object.isFrozen(challenge));
});

test('demo portal step-up expires and locks after five failed attempts', () => {
  const challenge = createDemoPortalStepUpChallenge({ claimId: demo.claimNumber, deliveryChannel: 'email', now: 1_000 });
  assert.equal(verifyDemoPortalStepUp({ challenge, code: challenge.demoCode, now: challenge.expiresAt }).status, 'expired');
  let current = challenge;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = verifyDemoPortalStepUp({ challenge: current, code: challenge.demoCode === '000000' ? '000001' : '000000', now: 1_100 + attempt });
    current = result.challenge;
    if (attempt === 4) assert.equal(result.status, 'locked');
  }
  assert.equal(verifyDemoPortalStepUp({ challenge: current, code: challenge.demoCode, now: 1_200 }).status, 'locked');
});
