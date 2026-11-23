import test from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintPortalContact } from './portal-contact-fingerprint.js';

const key = Buffer.alloc(32, 11);

test('contact fingerprints are keyed, channel-bound, and canonical for email addresses', () => {
  const first = fingerprintPortalContact('email', '  DEMO.USER@example.invalid ', { keyId: 'fingerprint-2026', key });
  const same = fingerprintPortalContact('email', 'demo.user@example.invalid', { keyId: 'fingerprint-2026', key });
  const sms = fingerprintPortalContact('sms', '+15555550123', { keyId: 'fingerprint-2026', key });
  assert.deepEqual(first, same);
  assert.equal(first.fingerprint.length, 64);
  assert.notEqual(first.fingerprint, 'demo.user@example.invalid');
  assert.notEqual(first.fingerprint, sms.fingerprint);
  assert.notEqual(first.fingerprint, fingerprintPortalContact('email', 'demo.user@example.invalid', { keyId: 'fingerprint-2026', key: Buffer.alloc(32, 12) }).fingerprint);
});

test('SMS fingerprint accepts only canonical E.164 and rejects ambiguous phone values', () => {
  assert.equal(fingerprintPortalContact('sms', '+15555550123', { keyId: 'fp-v1', key }).fingerprint.length, 64);
  for (const value of ['555-555-0123', '15555550123', '+1 (555) 555-0123', '+0123456789', '+123']) {
    assert.throws(() => fingerprintPortalContact('sms', value, { keyId: 'fp-v1', key }));
  }
});

test('fingerprint rejects malformed contacts and key configuration', () => {
  for (const [channel, value] of [['email', 'invalid'], ['email', 'a\nb@example.invalid'], ['fax', '+15555550123']]) {
    assert.throws(() => fingerprintPortalContact(channel, value, { keyId: 'fp-v1', key }));
  }
  assert.throws(() => fingerprintPortalContact('email', 'x@example.invalid', { keyId: 'bad id', key }));
  assert.throws(() => fingerprintPortalContact('email', 'x@example.invalid', { keyId: 'fp-v1', key: Buffer.alloc(16) }));
});
