import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptPortalDeliveryPayload, encryptPortalDeliveryPayload } from './portal-delivery-envelope.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const intentId = '22222222-2222-4222-8222-222222222222';
const channel = 'sms';
const kind = 'portal_step_up';
const payload = { destination: '+15555550123', body: 'Demo code: 123456' };
const key = Buffer.alloc(32, 7);
const keyring = new Map([['demo-2026', key]]);
const encrypt = (body = payload) => encryptPortalDeliveryPayload(body, { agencyId, intentId, keyId: 'demo-2026', key, channel, kind });
const decrypt = (envelope, context = {}) => decryptPortalDeliveryPayload(envelope, { agencyId, intentId, keyring, channel, kind, ...context });

test('portal delivery content is encrypted and bound to tenant, intent, and key version', () => {
  const envelope = encrypt();
  assert.equal(envelope.keyId, 'demo-2026');
  assert.equal(envelope.nonce.length, 12);
  assert.equal(envelope.tag.length, 16);
  assert.notEqual(envelope.ciphertext.toString('utf8').includes(payload.destination), true);
  assert.notEqual(envelope.ciphertext.toString('utf8').includes(payload.body), true);
  assert.deepEqual(decrypt(envelope), payload);
  assert.deepEqual(decrypt(envelope, { expectedKeyId: 'demo-2026' }), payload);
  assert.throws(() => decrypt(envelope, { expectedKeyId: 'other-2026' }), /does not match its metadata/);
  assert.deepEqual(decrypt(encrypt()), payload, 'fresh nonce preserves decryption');
  assert.throws(() => decryptPortalDeliveryPayload(envelope, { agencyId: '33333333-3333-4333-8333-333333333333', intentId, keyring, channel, kind }), /authentication failed/);
  assert.throws(() => decryptPortalDeliveryPayload(envelope, { agencyId, intentId: '44444444-4444-4444-8444-444444444444', keyring, channel, kind }), /authentication failed/);
  assert.throws(() => decrypt(envelope, { channel: 'email' }), /authentication failed/);
});

test('portal delivery envelope rejects absent or rotated-out keys and authenticated tampering', () => {
  const envelope = encrypt();
  assert.throws(() => decryptPortalDeliveryPayload(envelope, { agencyId, intentId, keyring: new Map(), channel, kind }), /key is unavailable/);
  for (const part of ['nonce', 'tag', 'ciphertext']) {
    const tampered = { ...envelope, [part]: Buffer.from(envelope[part]) };
    tampered[part][0] ^= 1;
    assert.throws(() => decrypt(tampered), /authentication failed|invalid/);
  }
});

test('portal delivery payload schema, context, and envelope sizes fail closed', () => {
  for (const invalid of [null, {}, { ...payload, extra: true }, { ...payload, destination: 'bad\nnumber' }, { destination: 'x', body: '' }, { destination: 'x', body: 'y'.repeat(4001) }]) {
    assert.throws(() => encrypt(invalid));
  }
  assert.throws(() => encrypt({ ...payload, destination: ' +15555550123 ' }));
  assert.throws(() => encryptPortalDeliveryPayload(payload, { agencyId, intentId, keyId: 'bad key id', key, channel, kind }));
  assert.throws(() => encryptPortalDeliveryPayload(payload, { agencyId, intentId, keyId: 'demo-2026', key: Buffer.alloc(16), channel, kind }));
  assert.throws(() => decryptPortalDeliveryPayload({ ...encrypt(), unexpected: true }, { agencyId, intentId, keyring, channel, kind }));
});
