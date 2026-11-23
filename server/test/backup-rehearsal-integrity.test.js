import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertPrivateStorageTreesMatch, fingerprintPrivateStorageTree, fingerprintRows } from '../db/backup-rehearsal-integrity.js';
import { decryptBackupArtifact, encryptBackupArtifact } from '../db/backup-envelope.js';
import { runBackupCommand } from '../db/backup-command.js';
import { createPrivateStorageEmulator } from './fixtures/private-storage-emulator.js';

test('backup fingerprints are stable when table row order changes', () => {
  assert.deepEqual(fingerprintRows(['{"id":2}', '{"id":1}']), fingerprintRows(['{"id":1}', '{"id":2}']));
});

test('backup fingerprints detect changed contents even when row counts match', () => {
  const before = fingerprintRows(['{"id":1,"status":"open"}', '{"id":2,"status":"closed"}']);
  const changed = fingerprintRows(['{"id":1,"status":"open"}', '{"id":2,"status":"open"}']);
  assert.equal(before.rowCount, changed.rowCount);
  assert.notEqual(before.sha256, changed.sha256);
});

test('backup fingerprints distinguish ambiguous row boundaries and empty tables', () => {
  assert.notEqual(fingerprintRows(['ab', 'c']).sha256, fingerprintRows(['a', 'bc']).sha256);
  assert.deepEqual(fingerprintRows([]), { rowCount: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' });
});

test('backup fingerprints reject values that are not canonical row strings', () => {
  assert.throws(() => fingerprintRows([{ id: 1 }]), /canonical JSON rows/);
});

test('private-storage manifests match restored files and detect same-size content changes', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-backup-storage-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const restored = path.join(root, 'restored');
  await mkdir(path.join(source, 'agency', 'claim'), { recursive: true, mode: 0o700 });
  await mkdir(path.join(restored, 'agency', 'claim'), { recursive: true, mode: 0o700 });
  await writeFile(path.join(source, 'agency', 'claim', 'document.quarantine'), 'synthetic pdf bytes', { mode: 0o600 });
  await writeFile(path.join(restored, 'agency', 'claim', 'document.quarantine'), 'synthetic pdf bytes', { mode: 0o600 });

  const manifest = await assertPrivateStorageTreesMatch(source, restored);
  assert.equal(manifest.entryCount, 3);
  await writeFile(path.join(restored, 'agency', 'claim', 'document.quarantine'), 'synthetic pdf other', { mode: 0o600 });
  assert.notEqual((await fingerprintPrivateStorageTree(source)).sha256, (await fingerprintPrivateStorageTree(restored)).sha256);
  await assert.rejects(assertPrivateStorageTreesMatch(source, restored), /does not match/i);
});

test('private-storage manifests reject symlinks and permissive entries', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-backup-storage-boundary-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outside = path.join(root, 'outside');
  const linked = path.join(root, 'linked');
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, linked, 'dir');
  await assert.rejects(fingerprintPrivateStorageTree(linked), /private directory/i);

  const permissive = path.join(root, 'permissive');
  await mkdir(permissive, { mode: 0o700 });
  await writeFile(path.join(permissive, 'public.txt'), 'synthetic', { mode: 0o600 });
  await chmod(path.join(permissive, 'public.txt'), 0o644);
  await assert.rejects(fingerprintPrivateStorageTree(permissive), /non-private/i);
});

test('synthetic private objects survive encrypted archive, restore, and byte-manifest verification',async(t)=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'ocs-backup-emulator-roundtrip-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const source=path.join(root,'source');const restored=path.join(root,'restored');
  await mkdir(source,{mode:0o700});await mkdir(restored,{mode:0o700});
  const emulator=createPrivateStorageEmulator();
  const agencyId='11111111-1111-4111-8111-111111111111';
  const contents=[Buffer.from('%PDF-1.7 synthetic policy backup fixture\n'),Buffer.from('synthetic CSV export backup fixture\n')];
  const keys=contents.map((bytes)=>`${agencyId}/${randomUUID()}/${createHash('sha256').update(bytes).digest('hex')}.quarantine`);
  for(let index=0;index<keys.length;index++)emulator.seed({storageKey:keys[index],bytes:contents[index]});

  let cursor=null;
  do{
    const page=await emulator.adapter.list({cursor,limit:1});
    for(const item of page.items){
      const relativePath=path.join(source,...item.key.split('/'));
      await mkdir(path.dirname(relativePath),{recursive:true,mode:0o700});
      const bytes=await emulator.adapter.read({storageKey:item.key});
      assert.equal(bytes.length,item.size);
      await writeFile(relativePath,bytes,{flag:'wx',mode:0o600});
    }
    cursor=page.nextCursor;
  }while(cursor);

  const plainArchive=(await runBackupCommand('tar',['--create','--file=-','--directory',source,'.'],{cwd:process.cwd()})).stdout;
  const key=randomBytes(32);const keyId='synthetic-roundtrip';const encrypted=encryptBackupArtifact(plainArchive,{keyId,key});
  const restoredArchive=decryptBackupArtifact(encrypted,new Map([[keyId,key]]));
  await runBackupCommand('tar',['--extract','--file=-','--directory',restored,'--no-same-owner'],{cwd:process.cwd(),input:restoredArchive,maxStdoutBytes:1024*1024,timeoutMs:30_000});
  const manifest=await assertPrivateStorageTreesMatch(source,restored);
  assert.equal(manifest.entries.filter(entry=>entry.type==='file').length,contents.length);
  for(const key of keys){
    const file=path.join(restored,...key.split('/'));
    assert.ok(manifest.entries.some(entry=>entry.path===key&&entry.type==='file'));
    const expected=contents[keys.indexOf(key)];
    assert.deepEqual(await readFile(file),expected);
  }
});
