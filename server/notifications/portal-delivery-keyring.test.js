import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { parsePortalDeliveryEncryptionKeyRing } from './portal-delivery-keyring.js';

const key = () => randomBytes(32).toString('base64url');

test('portal delivery encryption keyring parses copied 256-bit keys and an explicit active version', () => {
  const active = key();
  const previous = key();
  const ring = parsePortalDeliveryEncryptionKeyRing(JSON.stringify({ activeKeyId: 'enc-v2', keys: { 'enc-v1': previous, 'enc-v2': active } }));
  assert.equal(ring.activeKeyId, 'enc-v2');
  assert.deepEqual(ring.keys.get('enc-v2'), Buffer.from(active, 'base64url'));
  assert.deepEqual(ring.keys.get('enc-v1'), Buffer.from(previous, 'base64url'));
});

test('portal delivery encryption keyring rejects missing, malformed, weak, and unbounded material', () => {
  const valid = key();
  const invalid = [
    undefined,
    '{',
    JSON.stringify({ activeKeyId: 'missing', keys: { v1: valid } }),
    JSON.stringify({ activeKeyId: 'bad key', keys: { 'bad key': valid } }),
    JSON.stringify({ activeKeyId: 'v1', keys: { v1: 'not-base64url!' } }),
    JSON.stringify({ activeKeyId: 'v1', keys: { v1: Buffer.alloc(16).toString('base64url') } }),
    JSON.stringify({ activeKeyId: 'v1', keys: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`v${index}`, valid])) }),
    JSON.stringify({ activeKeyId: 'v1', keys: { v1: valid }, extra: true }),
  ];
  for (const value of invalid) assert.throws(() => parsePortalDeliveryEncryptionKeyRing(value), /configuration is invalid/);
});
