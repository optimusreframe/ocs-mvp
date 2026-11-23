import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { assertBackupEncryptionKeyRingTransition, backupDecryptionKey, parseBackupEncryptionKeyRing, selectBackupEncryptionKey } from '../db/backup-keyring.js';
import { decryptBackupArtifact, encryptBackupArtifactWithKeyRing } from '../db/backup-envelope.js';

const key = () => randomBytes(32);
const serialized = (activeKeyId, entries) => JSON.stringify({
  activeKeyId,
  keys: Object.fromEntries(entries.map(([id, material]) => [id, material.toString('base64url')])),
});

test('backup encryption keyring validates canonical 256-bit versions and selects its active key', () => {
  const oldKey = key();
  const activeKey = key();
  const ring = parseBackupEncryptionKeyRing(serialized('backup-v2', [['backup-v1', oldKey], ['backup-v2', activeKey]]));
  assert.equal(ring.activeKeyId, 'backup-v2');
  assert.deepEqual(selectBackupEncryptionKey(ring), { keyId: 'backup-v2', key: activeKey });
  assert.deepEqual(backupDecryptionKey(ring, 'backup-v1'), oldKey);
  assert.equal(backupDecryptionKey(ring, 'unknown'), null);
});

test('backup artifacts remain recoverable across staged rotation and promotion', () => {
  const oldKey = key();
  const nextKey = key();
  const oldRing = parseBackupEncryptionKeyRing(serialized('backup-v1', [['backup-v1', oldKey]]));
  const stagedRing = parseBackupEncryptionKeyRing(serialized('backup-v1', [['backup-v1', oldKey], ['backup-v2', nextKey]]));
  const promotedRing = parseBackupEncryptionKeyRing(serialized('backup-v2', [['backup-v1', oldKey], ['backup-v2', nextKey]]));
  const oldData = Buffer.from('synthetic archive written before rotation');
  const newData = Buffer.from('synthetic archive written after rotation');
  const oldArtifact = encryptBackupArtifactWithKeyRing(oldData, oldRing);
  const stagedArtifact = encryptBackupArtifactWithKeyRing(newData, stagedRing);
  assert.deepEqual(decryptBackupArtifact(oldArtifact, stagedRing), oldData);
  assert.deepEqual(decryptBackupArtifact(stagedArtifact, promotedRing), newData);
  assert.deepEqual(decryptBackupArtifact(oldArtifact, promotedRing), oldData);
  assert.throws(() => decryptBackupArtifact(oldArtifact, parseBackupEncryptionKeyRing(serialized('backup-v2', [['backup-v2', nextKey]]))), /key is unavailable/);
});

test('backup encryption keyring rejects malformed, weak, duplicated, and unbounded key material', () => {
  const valid = key();
  const invalidInputs = [
    '{',
    JSON.stringify({ activeKeyId: 'missing', keys: { 'backup-v1': valid.toString('base64url') } }),
    serialized('backup-v1', [['backup-v1', randomBytes(16)]]),
    serialized('backup-v1', [['backup-v1', valid], ['backup-v1-copy', valid]]),
    serialized('bad id', [['bad id', key()]]),
    JSON.stringify({ activeKeyId: 'backup-v1', keys: { 'backup-v1': 'not*base64url' } }),
    JSON.stringify({ activeKeyId: 'backup-v8', keys: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`backup-v${index}`, key().toString('base64url')])) }),
  ];
  for (const input of invalidInputs) assert.throws(() => parseBackupEncryptionKeyRing(input), /configuration is invalid/);
  assert.throws(() => selectBackupEncryptionKey({ activeKeyId: 'backup-v1', keys: new Map() }), /configuration is invalid/);
});

test('backup key rotations stage, promote, and roll back while refusing removal or rebinding', () => {
  const oldKey = key();
  const nextKey = key();
  const previous = parseBackupEncryptionKeyRing(serialized('backup-v1', [['backup-v1', oldKey]]));
  const staged = parseBackupEncryptionKeyRing(serialized('backup-v1', [['backup-v1', oldKey], ['backup-v2', nextKey]]));
  const promoted = parseBackupEncryptionKeyRing(serialized('backup-v2', [['backup-v1', oldKey], ['backup-v2', nextKey]]));
  const rolledBack = parseBackupEncryptionKeyRing(serialized('backup-v1', [['backup-v1', oldKey], ['backup-v2', nextKey]]));
  assert.deepEqual(assertBackupEncryptionKeyRingTransition(null, previous), { status: 'initial' });
  assert.deepEqual(assertBackupEncryptionKeyRingTransition(previous, staged), { status: 'compatible', activeKeyChanged: false });
  assert.deepEqual(assertBackupEncryptionKeyRingTransition(staged, promoted), { status: 'compatible', activeKeyChanged: true });
  assert.deepEqual(assertBackupEncryptionKeyRingTransition(promoted, rolledBack), { status: 'compatible', activeKeyChanged: true });
  const pruned = parseBackupEncryptionKeyRing(serialized('backup-v2', [['backup-v2', nextKey]]));
  const overwritten = parseBackupEncryptionKeyRing(serialized('backup-v2', [['backup-v1', key()], ['backup-v2', nextKey]]));
  assert.throws(() => assertBackupEncryptionKeyRingTransition(promoted, pruned), /configuration is invalid/);
  assert.throws(() => assertBackupEncryptionKeyRingTransition(promoted, overwritten), /configuration is invalid/);
});
