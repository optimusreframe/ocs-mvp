import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { assertPrivateStorageAdapter, createLocalPrivateStorageAdapter, normalizePrivateStorageSize, readPrivateStorageObjectVerified, readVerifiedPrivateStorageObject, writePrivateStorageObject } from '../documents/private-storage.js';

const agencyId = '00000000-0000-4000-8000-000000000001';
const documentId = '00000000-0000-4000-8000-000000000002';
const content = Buffer.from('%PDF-1.7 synthetic private-storage fixture');
const digest = createHash('sha256').update(content).digest('hex');
const key = `${agencyId}/${documentId}/${digest}.quarantine`;

async function createRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-private-storage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('private storage writes restrictive files and verifies exact bytes on read', async (t) => {
  const root = await createRoot(t);
  const filePath = await writePrivateStorageObject({ root, storageKey: key, bytes: content });
  const fileInfo = await lstat(filePath);

  assert.equal(fileInfo.mode & 0o777, 0o600);
  assert.equal(await readVerifiedPrivateStorageObject({
    root,
    storageKey: key,
    expectedSha256: digest,
    expectedSize: content.length,
  }).then((bytes) => bytes.equals(content)), true);
  await assert.rejects(readVerifiedPrivateStorageObject({
    root,
    storageKey: key,
    expectedSha256: digest,
    expectedSize: content.length + 1,
  }), /integrity/i);
});

test('private storage adapter preserves integrity and deletion semantics and local filesystem cannot enter production', async (t) => {
  const root = await createRoot(t);
  const adapter = createLocalPrivateStorageAdapter({ root });
  assert.equal(assertPrivateStorageAdapter(adapter), adapter);
  await adapter.write({ storageKey: key, bytes: content });
  assert.deepEqual(await adapter.read({ storageKey: key, expectedSha256: digest, expectedSize: content.length }), content);
  await assert.rejects(adapter.read({ storageKey: key, expectedSha256: digest, expectedSize: content.length + 1 }), /integrity/i);
  assert.equal(await adapter.remove({ storageKey: key }), true);
  assert.equal(await adapter.remove({ storageKey: key }), false);
  assert.throws(() => assertPrivateStorageAdapter(adapter, { runtime: 'production' }), /private document storage adapter/i);
  assert.throws(() => assertPrivateStorageAdapter({ kind: 'invalid' }, { runtime: 'production' }), /private document storage adapter/i);
});

test('private storage normalizes PostgreSQL int8 byte sizes before adapter reads',async()=>{
  const calls=[];
  const adapter={kind:'synthetic-private-object-store',async write(){},async read(options){calls.push(options);return Buffer.from(content)},async remove(){}};
  assert.equal(normalizePrivateStorageSize(String(content.length)),content.length);
  assert.throws(()=>normalizePrivateStorageSize('01'),/integrity metadata/);
  assert.throws(()=>normalizePrivateStorageSize('9007199254740992'),/integrity metadata/);
  assert.deepEqual(await readPrivateStorageObjectVerified({adapter,storageKey:key,expectedSha256:digest,expectedSize:String(content.length)}),content);
  assert.equal(calls[0].expectedSize,content.length,'object adapters receive a number, never the PostgreSQL int8 string');
});

test('private storage zeroes adapter bytes when integrity verification rejects them', async () => {
  const corrupted = Buffer.from('synthetic but incorrect policy bytes');
  const adapter = { kind: 'synthetic-private-object-store', async write() {}, async read() { return corrupted; }, async remove() {} };
  await assert.rejects(readPrivateStorageObjectVerified({ adapter, storageKey: key, expectedSha256: digest, expectedSize: content.length }), /integrity check failed/);
  assert.ok(corrupted.every(byte => byte === 0));
});

test('private storage rejects a symlinked root before writing', async (t) => {
  const base = await createRoot(t);
  const realRoot = path.join(base, 'real');
  const linkedRoot = path.join(base, 'linked');
  await mkdir(realRoot, { mode: 0o700 });
  await symlink(realRoot, linkedRoot, 'dir');

  await assert.rejects(writePrivateStorageObject({ root: linkedRoot, storageKey: key, bytes: content }), /symlink/i);
  await assert.rejects(readFile(path.join(realRoot, agencyId, documentId, `${digest}.quarantine`)));
});

test('private storage rejects tenant and document directory symlinks before writing', async (t) => {
  const base = await createRoot(t);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  await mkdir(root, { mode: 0o700 });
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, path.join(root, agencyId), 'dir');

  await assert.rejects(writePrivateStorageObject({ root, storageKey: key, bytes: content }), /symlink/i);
  await assert.rejects(readFile(path.join(outside, documentId, `${digest}.quarantine`)));
});

test('private storage rejects symlinked path components and symlinked files on read', async (t) => {
  const base = await createRoot(t);
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  await mkdir(root, { mode: 0o700 });
  await mkdir(outside, { mode: 0o700 });
  await writeFile(path.join(outside, `${digest}.quarantine`), content, { mode: 0o600 });
  await symlink(outside, path.join(root, agencyId), 'dir');

  await assert.rejects(readVerifiedPrivateStorageObject({
    root,
    storageKey: key,
    expectedSha256: digest,
    expectedSize: content.length,
  }), /symlink/i);

  await rm(path.join(root, agencyId));
  await mkdir(path.join(root, agencyId, documentId), { recursive: true, mode: 0o700 });
  await symlink(path.join(outside, `${digest}.quarantine`), path.join(root, key), 'file');
  await assert.rejects(readVerifiedPrivateStorageObject({
    root,
    storageKey: key,
    expectedSha256: digest,
    expectedSize: content.length,
  }));
});

test('private storage refuses group or world accessible roots and path components', async (t) => {
  const base = await createRoot(t);
  const root = path.join(base, 'root');
  await mkdir(root, { mode: 0o700 });
  await chmod(root, 0o755);

  await assert.rejects(writePrivateStorageObject({ root, storageKey: key, bytes: content }), /private directory/i);
});
