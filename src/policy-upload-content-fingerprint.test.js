import assert from 'node:assert/strict';
import test from 'node:test';
import { policyUploadContentFingerprint } from './policy-upload-content-fingerprint.js';

test('policy upload content fingerprint is SHA-256 of the exact selected bytes', async () => {
  assert.equal(await policyUploadContentFingerprint(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(await policyUploadContentFingerprint(new TextEncoder().encode('abc')), await policyUploadContentFingerprint(new TextEncoder().encode('abd')));
});

test('policy upload fingerprint respects a typed array view offset and length', async () => {
  const backing = new Uint8Array([120, 97, 98, 99, 121]);
  assert.equal(await policyUploadContentFingerprint(backing.subarray(1, 4)), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('policy upload fingerprint fails closed when hashing is unavailable or input is invalid', async () => {
  await assert.rejects(policyUploadContentFingerprint(new Uint8Array([1]), null), /hashing is unavailable/);
  await assert.rejects(policyUploadContentFingerprint('not bytes'), /must be an ArrayBuffer or view/);
});

test('policy upload fingerprint accepts a real ArrayBuffer and returns only a 64-character digest', async () => {
  const fingerprint = await policyUploadContentFingerprint(new TextEncoder().encode('ocs demo').buffer);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
});
