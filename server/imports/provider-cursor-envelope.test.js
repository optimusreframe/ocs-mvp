import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { decryptProviderCursor, encryptProviderCursor } from './provider-cursor-envelope.js';

const AGENCY_A = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const AGENCY_B = '94a2b1d5-68bb-4a63-a2b7-61ffbe987002';
const key = () => randomBytes(32);
const ring = (activeKeyId = 'cursor-v1', keys = new Map([[activeKeyId, key()]])) => ({ activeKeyId, keys });

test('provider cursor envelope encrypts the opaque token and round trips under its agency/source scope', () => {
  const keyRing = ring();
  const cursor = 'opaque-provider-state:page/next?offset=private';
  const envelope = encryptProviderCursor(cursor, { agencyId: AGENCY_A, source: 'Google Sheets', keyRing });
  assert.equal(envelope.subarray(0, 8).toString('ascii'), 'OCSPCUR1');
  assert.equal(envelope.includes(Buffer.from(cursor)), false);
  assert.equal(decryptProviderCursor(envelope, { agencyId: AGENCY_A, source: 'Google Sheets', keyRing }), cursor);
});

test('provider cursor authentication binds agency and source', () => {
  const keyRing = ring();
  const envelope = encryptProviderCursor('provider-cursor-1', { agencyId: AGENCY_A, source: 'ClaimWizard', keyRing });
  assert.throws(() => decryptProviderCursor(envelope, { agencyId: AGENCY_B, source: 'ClaimWizard', keyRing }), /authentication failed/);
  assert.throws(() => decryptProviderCursor(envelope, { agencyId: AGENCY_A, source: 'Airtable', keyRing }), /authentication failed/);
});

test('provider cursor key rotation decrypts retained keys and encrypts with the active key', () => {
  const oldKey = key();
  const oldRing = ring('cursor-v1', new Map([['cursor-v1', oldKey]]));
  const envelope = encryptProviderCursor('provider-cursor-2', { agencyId: AGENCY_A, source: 'Airtable', keyRing: oldRing });
  const rotatedRing = ring('cursor-v2', new Map([['cursor-v1', oldKey], ['cursor-v2', key()]]));
  assert.equal(decryptProviderCursor(envelope, { agencyId: AGENCY_A, source: 'Airtable', keyRing: rotatedRing }), 'provider-cursor-2');
  const rotatedEnvelope = encryptProviderCursor('provider-cursor-3', { agencyId: AGENCY_A, source: 'Airtable', keyRing: rotatedRing });
  assert.equal(decryptProviderCursor(rotatedEnvelope, { agencyId: AGENCY_A, source: 'Airtable', keyRing: rotatedRing }), 'provider-cursor-3');
  assert.notEqual(rotatedEnvelope.subarray(9, 17).toString('ascii'), 'cursor-v1');
});

test('provider cursor rejects tampering, unknown keys, malformed scope, and oversized cursors', () => {
  const keyRing = ring();
  const envelope = encryptProviderCursor('provider-cursor-4', { agencyId: AGENCY_A, source: 'Google Sheets', keyRing });
  const tampered = Buffer.from(envelope);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decryptProviderCursor(tampered, { agencyId: AGENCY_A, source: 'Google Sheets', keyRing }), /authentication failed/);
  const missingKeyRing = ring('cursor-v2', new Map([['cursor-v2', key()]]));
  assert.throws(() => decryptProviderCursor(envelope, { agencyId: AGENCY_A, source: 'Google Sheets', keyRing: missingKeyRing }), /key is unavailable/);
  assert.throws(() => encryptProviderCursor('cursor', { agencyId: 'tenant-a', source: 'Google Sheets', keyRing }), /scope is invalid/);
  assert.throws(() => encryptProviderCursor('x'.repeat(4097), { agencyId: AGENCY_A, source: 'Google Sheets', keyRing }), /supported range/);
  assert.throws(() => decryptProviderCursor(Buffer.from('broken'), { agencyId: AGENCY_A, source: 'Google Sheets', keyRing }), /envelope is invalid/);
});
