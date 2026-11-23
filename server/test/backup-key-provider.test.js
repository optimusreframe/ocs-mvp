import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { loadProductionBackupKeyRing } from '../db/backup-key-provider.js';
import { decryptBackupArtifact, encryptBackupArtifactWithKeyRing } from '../db/backup-envelope.js';

const reference = 'vault/ocs/backups/encryption-key-ring/current';
const encoded = (activeKeyId, entries) => Buffer.from(JSON.stringify({
  activeKeyId,
  keys: Object.fromEntries(entries.map(([id, key]) => [id, key.toString('base64url')])),
}));

test('backup worker resolves the versioned keyring through an injected production provider', async () => {
  const oldKey = randomBytes(32);
  const activeKey = randomBytes(32);
  const calls = [];
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret(request) {
      calls.push(request);
      return { versionId: 'backup-ring-rotation-02', value: encoded('backup-v2', [['backup-v1', oldKey], ['backup-v2', activeKey]]) };
    },
  };
  const loaded = await loadProductionBackupKeyRing({ provider, secretReference: reference, runtime: 'production' });
  assert.deepEqual(calls, [{ reference, purpose: 'backup-encryption-key-ring' }]);
  assert.equal(loaded.versionId, 'backup-ring-rotation-02');
  const artifact = encryptBackupArtifactWithKeyRing(Buffer.from('synthetic external recovery fixture'), loaded.keyRing);
  assert.deepEqual(decryptBackupArtifact(artifact, loaded.keyRing), Buffer.from('synthetic external recovery fixture'));
});

test('backup key loading refuses local provider/runtime and malformed references before reading', async () => {
  let reads = 0;
  const provider = { kind: 'secret-manager-adapter', async readSecret() { reads += 1; } };
  for (const options of [
    { runtime: 'local-development' },
    { provider: { ...provider, kind: 'local-file' } },
    { secretReference: 'vault/../other' },
    { secretReference: 'vault/ocs/backups/' },
  ]) {
    await assert.rejects(loadProductionBackupKeyRing({ provider, secretReference: reference, runtime: 'production', ...options }), /provider contract is invalid or unavailable/);
  }
  assert.equal(reads, 0);
});

test('backup key loading rejects malformed provider responses without echoing secret material', async () => {
  const secretMarker = 'never-echo-backup-key-material';
  const invalidResponses = [
    async () => { throw new Error(secretMarker); },
    async () => ({ versionId: 'bad version id', value: Buffer.from('{}') }),
    async () => ({ versionId: 'v1', value: Buffer.from(secretMarker) }),
    async () => ({ versionId: 'v1', value: Buffer.from([0xff]) }),
    async () => ({ versionId: 'v1', value: Buffer.alloc(4097) }),
  ];
  for (const readSecret of invalidResponses) {
    await assert.rejects(loadProductionBackupKeyRing({
      provider: { kind: 'secret-manager-adapter', readSecret }, secretReference: reference, runtime: 'production',
    }), (error) => {
      assert.match(error.message, /provider contract is invalid or unavailable/);
      assert.doesNotMatch(error.message, new RegExp(secretMarker));
      return true;
    });
  }
});
