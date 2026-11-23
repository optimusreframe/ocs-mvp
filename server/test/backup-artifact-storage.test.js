import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createBackupArtifactStorageAdapter } from '../db/backup-artifact-storage.js';

const artifactId = '00000000-0000-4000-8000-000000000001';
const body = Buffer.from('synthetic encrypted object');
const sha256 = createHash('sha256').update(body).digest('hex');
const metadata = {
  artifactId, keyId: 'backup-v1', createdAt: '2026-10-29T12:00:00.000Z',
  retentionUntil: '2026-10-30T12:00:00.000Z', byteSize: body.length, sha256,
};

function provider(overrides = {}) {
  const values = new Map();
  values.set(artifactId, { body: Buffer.from(body), metadata, version: 'object-v1' });
  return {
    values,
    adapter: createBackupArtifactStorageAdapter({
      async read({ artifactId: id }) { return values.get(id) ?? null; },
      async putIfAbsent({ artifactId: id, body: bytes, metadata: item }) {
        if (values.has(id)) return false;
        values.set(id, { body: Buffer.from(bytes), metadata: item, version: 'object-v2' });
        return true;
      },
      async removeIfUnchanged({ artifactId: id, objectVersion, sha256: hash }) {
        const current = values.get(id);
        if (!current || current.version !== objectVersion || current.metadata.sha256 !== hash) {
          return { deleted: false, objectVersion: current?.version ?? objectVersion, sha256: current?.metadata.sha256 ?? hash };
        }
        values.delete(id);
        return { deleted: true, objectVersion, sha256: hash };
      },
      async inspectVersion({ artifactId: id, objectVersion }) {
        const current = values.get(id);
        if (!current || current.version !== objectVersion) return { status: 'absent' };
        return { status: 'present', objectVersion: current.version, sha256: current.metadata.sha256 };
      },
      ...overrides,
    }),
  };
}

test('storage adapter verifies read bytes and metadata before exposing an object', async () => {
  const { adapter } = provider();
  const result = await adapter.read({ artifactId });
  assert.equal(result.version, 'object-v1');
  assert.deepEqual(result.body, body);
  assert.equal(result.metadata.sha256, sha256);
  assert.notEqual(result.body, body, 'the adapter returns a defensive byte copy');
});

test('storage adapter issues a bound deletion receipt only after exact conditional deletion', async () => {
  const { adapter, values } = provider();
  const changed = await adapter.removeIfUnchanged({ artifactId, objectVersion: 'object-v0', sha256 });
  assert.deepEqual(changed, { artifactId, objectVersion: 'object-v0', sha256 }, 'the exact old version is proven absent while a replacement remains');
  assert.equal(values.has(artifactId), true);
  const receipt = await adapter.removeIfUnchanged({ artifactId, objectVersion: 'object-v1', sha256 });
  assert.deepEqual(receipt, { artifactId, objectVersion: 'object-v1', sha256 });
  assert.equal(values.has(artifactId), false);
  const recoveredReceipt = await adapter.removeIfUnchanged({ artifactId, objectVersion: 'object-v1', sha256 });
  assert.deepEqual(recoveredReceipt, receipt, 'an inspection proving the exact object version absent recovers a lost delete response');
});

test('storage adapter rejects forged reads, corrupt bytes, and mismatched provider deletion acknowledgements', async () => {
  const corrupt = provider();
  corrupt.values.set(artifactId, { body: Buffer.from('tampered'), metadata, version: 'object-v1' });
  await assert.rejects(corrupt.adapter.read({ artifactId }), /storage contract is invalid/);
  const forged = provider({
    async removeIfUnchanged() { return { deleted: true, objectVersion: 'other-version', sha256 }; },
  });
  await assert.rejects(forged.adapter.removeIfUnchanged({ artifactId, objectVersion: 'object-v1', sha256 }), /storage contract is invalid/);
});

test('storage adapter resolves delete timeout only when exact version inspection proves absence', async () => {
  const { values } = provider();
  assert.ok(values.has(artifactId));
  const ambiguous = createBackupArtifactStorageAdapter({
    async read({ artifactId: id }) { return values.get(id) ?? null; },
    async putIfAbsent() { return false; },
    async removeIfUnchanged({ artifactId: id }) { values.delete(id); throw new Error('response lost'); },
    async inspectVersion({ artifactId: id }) { return values.has(id) ? { status: 'present', objectVersion: 'object-v1', sha256 } : { status: 'absent' }; },
  });
  const receipt = await ambiguous.removeIfUnchanged({ artifactId, objectVersion: 'object-v1', sha256 });
  assert.deepEqual(receipt, { artifactId, objectVersion: 'object-v1', sha256 });
  assert.equal(values.has(artifactId), false);
});

test('object returned by an unbranded lookalike adapter cannot pass worker verification', async () => {
  const plain = { kind: 'backup-object-store', async read() { return { body: Buffer.from(body), metadata, version: 'object-v1' }; } };
  const { assertVerifiedBackupArtifactObject } = await import('../db/backup-artifact-storage.js');
  assert.throws(() => assertVerifiedBackupArtifactObject({ body: Buffer.from(body), metadata, version: 'object-v1' }, artifactId), /storage contract is invalid/);
  assert.equal(typeof plain.read, 'function');
});
