import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { decryptBackupArtifact, encryptBackupArtifact } from '../db/backup-envelope.js';

test('backup envelope encrypts bytes with a fresh nonce and authenticates the key identifier', () => {
  const key = randomBytes(32);
  const keyring = new Map([['active-2026', key]]);
  const contents = Buffer.from('synthetic OCS backup fixture');
  const first = encryptBackupArtifact(contents, { keyId: 'active-2026', key });
  const second = encryptBackupArtifact(contents, { keyId: 'active-2026', key });
  assert.deepEqual(decryptBackupArtifact(first, keyring), contents);
  assert.deepEqual(decryptBackupArtifact(first, keyring, { expectedKeyId: 'active-2026' }), contents);
  assert.deepEqual(decryptBackupArtifact(second, keyring), contents);
  assert.notDeepEqual(first, second);
  assert.throws(() => decryptBackupArtifact(first, keyring, { expectedKeyId: 'retiring-2025' }), /does not match its metadata/);
  const changedId = Buffer.from(first);
  changedId[9] = 'x'.charCodeAt(0);
  const keyringWithAlias = new Map([['active-2026', key], ['xctive-2026', key]]);
  assert.throws(() => decryptBackupArtifact(changedId, keyringWithAlias), /authentication failed/);
});

test('backup keyring supports rotation by retaining the old key and selecting the active key for new artifacts', () => {
  const oldKey = randomBytes(32);
  const activeKey = randomBytes(32);
  const contents = Buffer.from('synthetic fixture across key rotation');
  const oldArtifact = encryptBackupArtifact(contents, { keyId: 'retiring-2025', key: oldKey });
  const rotatedKeyring = new Map([['active-2026', activeKey], ['retiring-2025', oldKey]]);
  assert.deepEqual(decryptBackupArtifact(oldArtifact, rotatedKeyring), contents);

  const newArtifact = encryptBackupArtifact(contents, { keyId: 'active-2026', key: activeKey });
  assert.deepEqual(decryptBackupArtifact(newArtifact, rotatedKeyring), contents);
  assert.throws(() => decryptBackupArtifact(oldArtifact, new Map([['active-2026', activeKey]])), /key is unavailable/);
});

test('backup envelope rejects invalid keys, formats, sizes, and authenticated tampering', () => {
  const key = randomBytes(32);
  const otherKey = randomBytes(32);
  const contents = Buffer.from('synthetic fixture');
  const envelope = encryptBackupArtifact(contents, { keyId: 'demo-key', key });
  const keyring = new Map([['demo-key', key]]);
  assert.throws(() => encryptBackupArtifact(contents, { keyId: 'demo-key', key: Buffer.alloc(16) }), /256-bit/);
  assert.throws(() => decryptBackupArtifact(envelope, new Map([['demo-key', Buffer.alloc(16)]])), /256-bit/);
  assert.throws(() => encryptBackupArtifact(Buffer.alloc(0), { keyId: 'demo-key', key }), /size/);
  assert.throws(() => decryptBackupArtifact(Buffer.from('OCSBKUP2'), keyring), /range/);
  assert.throws(() => decryptBackupArtifact(envelope, { 'demo-key': key }), /keyring map/);
  assert.throws(() => encryptBackupArtifact(contents, { keyId: 'bad key id', key }), /identifier/);
  const badMagic = Buffer.from(envelope);
  badMagic[0] ^= 1;
  assert.throws(() => decryptBackupArtifact(badMagic, keyring), /format/);
  assert.throws(() => decryptBackupArtifact(envelope, new Map([['demo-key', otherKey]])), /authentication failed/);
  const nonceStart = 8 + 1 + 'demo-key'.length;
  for (const offset of [nonceStart, nonceStart + 12, nonceStart + 28]) {
    const tampered = Buffer.from(envelope);
    tampered[offset] ^= 1;
    assert.throws(() => decryptBackupArtifact(tampered, keyring), /authentication failed/);
  }
});
