import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';
import { parseStorageReconciliationArgs, reconcileConfiguredLocalStorage, reconcilePrivateStorage, reconcilePrivateStorageAdapter, reconcileStorageWithPool, summarizeStorageReconciliation } from '../documents/storage-reconcile.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';
import { createPrivateStorageEmulator } from './fixtures/private-storage-emulator.js';

const root=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-reconcile-'));
const outside=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-reconcile-outside-'));
const grace=24*60*60*1000;
const now=Date.now();
const agencyId=randomUUID();
const makeKey=(id,hash='a'.repeat(64),suffix='')=>`${agencyId}/${id}/${hash}.quarantine${suffix}`;
const makeExportKey=(id)=>`${agencyId}/exports/${id}.csv`;
function retentionGuard(allowed=true){return createPostgresRetentionObjectGuard({database:{async connect(){return{async query(){return{rows:[{allowed}]};},release(){}};}}});}
async function makeFile(key,{mtime=now-2*grace,content=key}={}){
  const target=path.join(root,...key.split('/'));
  await mkdir(path.dirname(target),{recursive:true,mode:0o700});
  await writeFile(target,content,{mode:0o600});
  await chmod(target,0o600);
  await utimes(target,mtime/1000,mtime/1000);
  return target;
}

test.after(async()=>{await rm(root,{recursive:true,force:true});await rm(outside,{recursive:true,force:true})});

test('storage reconciliation is dry-run by default, honors references and grace, and removes only stale orphan blobs when applied',async()=>{
  const staleOrphan=makeKey(randomUUID(),'a'.repeat(64));
  const staleTemp=makeKey(randomUUID(),'b'.repeat(64),`.${randomUUID()}.tmp`);
  const referenced=makeKey(randomUUID(),'c'.repeat(64));
  const fresh=makeKey(randomUUID(),'d'.repeat(64));
  const orphanExport=makeExportKey(randomUUID());
  const referencedExport=makeExportKey(randomUUID());
  const stalePath=await makeFile(staleOrphan);
  const tempPath=await makeFile(staleTemp);
  const referencedPath=await makeFile(referenced);
  const freshPath=await makeFile(fresh,{mtime:now-grace/2});
  const orphanExportPath=await makeFile(orphanExport);
  const referencedExportPath=await makeFile(referencedExport);
  const outsideFile=path.join(outside,'do-not-follow.txt');await writeFile(outsideFile,'external file');
  const symlinkKey=makeKey(randomUUID(),'e'.repeat(64));const symlinkPath=path.join(root,...symlinkKey.split('/'));await mkdir(path.dirname(symlinkPath),{recursive:true,mode:0o700});await symlink(outsideFile,symlinkPath);

  const dryRun=await reconcilePrivateStorage({root,referencedKeys:[referenced,referencedExport],gracePeriodMs:grace,now});
  assert.equal(dryRun.mode,'dry-run');
  assert.equal(dryRun.candidateCount,3);
  assert.deepEqual(dryRun.candidates.map(item=>item.key).sort(),[staleOrphan,staleTemp,orphanExport].sort());
  assert.deepEqual(dryRun.deleted,[]);
  assert.ok(dryRun.scannedEntryCount>=dryRun.scannedObjectCount);
  assert.ok(dryRun.scannedObjectCount>=dryRun.candidateCount);
  assert.equal(dryRun.candidateBytes,dryRun.candidates.reduce((total,item)=>total+item.size,0));
  await lstat(stalePath);await lstat(tempPath);await lstat(referencedPath);await lstat(freshPath);await lstat(symlinkPath);

  const applied=await reconcilePrivateStorage({root,referencedKeys:[referenced,referencedExport],guard:retentionGuard(),gracePeriodMs:grace,now,apply:true});
  assert.deepEqual(applied.deleted.sort(),[staleOrphan,staleTemp,orphanExport].sort());
  await assert.rejects(lstat(stalePath),{code:'ENOENT'});
  await assert.rejects(lstat(tempPath),{code:'ENOENT'});
  await assert.rejects(lstat(orphanExportPath),{code:'ENOENT'});
  await lstat(referencedPath);await lstat(freshPath);await lstat(referencedExportPath);await lstat(symlinkPath);
  assert.equal(await readFile(outsideFile,'utf8'),'external file');
});

test('storage reconciliation honors document and claim-export class holds',async()=>{
  const blob=makeKey(randomUUID(),'8'.repeat(64));const exportKey=makeExportKey(randomUUID());
  const blobPath=await makeFile(blob);const exportPath=await makeFile(exportKey);
  const heldBlob=await reconcilePrivateStorage({root,referencedKeys:[],activeHolds:[{agencyId,dataClass:'document_blob'}],guard:retentionGuard(),now,apply:true});
  assert.ok(!heldBlob.deleted.includes(blob),'document blob hold preserves tenant quarantine objects');await lstat(blobPath);
  await makeFile(exportKey);
  const heldExport=await reconcilePrivateStorage({root,referencedKeys:[],activeHolds:[{agencyId,dataClass:'claim_export'}],guard:retentionGuard(),now,apply:true});
  assert.ok(heldExport.deleted.includes(blob),'claim export hold allows unrelated orphan blob cleanup');assert.ok(!heldExport.deleted.includes(exportKey),'claim export hold preserves export bytes');await assert.rejects(lstat(blobPath),{code:'ENOENT'});await lstat(exportPath);
});

test('database-backed reconciliation includes claim export CSV references',async()=>{
  const key=makeExportKey(randomUUID());
  const file=await makeFile(key);
  const statements=[];
  const pool={async query(sql){statements.push(sql);return {rows:sql.includes('agency_retention_holds')?[]:[{key}]}}};
  const report=await reconcileStorageWithPool({pool,root,now});
  assert.match(statements[0],/FROM claim_exports WHERE storage_key IS NOT NULL/);assert.match(statements[1],/FROM agency_retention_holds/);
  assert.equal(report.candidates.some(candidate=>candidate.key===key),false,'an expired or active export still referenced by metadata is preserved for the export retention worker');
  await lstat(file);
});

test('database reference snapshots are capped and overflow stops before object listing',async()=>{
  let queryCount=0,listingCount=0;
  const pool={async query(sql,values){queryCount++;assert.match(sql,/LIMIT \$1/);assert.deepEqual(values,[2]);return{rows:[{key:makeExportKey(randomUUID())},{key:makeExportKey(randomUUID())}]}}};
  const adapter={async list(){listingCount++;return{items:[],nextCursor:null}},async removeIfUnchanged(){return true}};
  await assert.rejects(reconcileStorageWithPool({pool,privateStorageAdapter:adapter,maxReferences:1}),/database reference limit exceeded/);
  assert.equal(queryCount,1);assert.equal(listingCount,0,'an incomplete DB snapshot cannot reach listing or deletion');
});

test('storage reconciliation rejects truthy string apply values and unvalidated database apply calls',async()=>{
  const key=makeKey(randomUUID(),'9'.repeat(64));
  const file=await makeFile(key);
  let queryCount=0;
  const pool={async query(){queryCount++;return {rows:[]}}};
  await assert.rejects(reconcilePrivateStorage({root,referencedKeys:[],now,apply:'false'}),/explicit boolean/);
  await assert.rejects(reconcileStorageWithPool({pool,root,now,apply:'false'}),/explicit boolean/);
  await assert.rejects(reconcileStorageWithPool({pool,root,now,apply:true}),/validated local storage reconciliation entrypoint/);
  assert.equal(queryCount,0,'an unvalidated apply attempt must not query an incomplete or RLS-filtered reference snapshot');
  await lstat(file);
});

test('adapter reconciliation pages objects and uses conditional version deletes only after an explicit apply',async()=>{
  const stale=makeKey(randomUUID(),'1'.repeat(64));
  const changed=makeKey(randomUUID(),'2'.repeat(64));
  const fresh=makeKey(randomUUID(),'3'.repeat(64));
  const referenced=makeKey(randomUUID(),'4'.repeat(64));
  const pages=new Map([
    [null,{items:[{key:stale,size:10,modifiedAt:now-2*grace,version:'v1'},{key:changed,size:20,modifiedAt:now-2*grace,version:'v2'}],nextCursor:'page-2'}],
    ['page-2',{items:[{key:fresh,size:30,modifiedAt:now-grace/2,version:'v3'},{key:referenced,size:40,modifiedAt:now-2*grace,version:'v4'}],nextCursor:null}],
  ]);
  const deleteAttempts=[];
  const adapter={
    async list({cursor,limit}){assert.equal(limit,2);return pages.get(cursor)},
    async removeIfUnchanged({storageKey,version}){deleteAttempts.push({storageKey,version});return storageKey===stale&&version==='v1'?{status:'deleted'}:{status:'version_changed'}},
  };
  const preview=await reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[referenced],pageSize:2,now});
  assert.equal(preview.mode,'dry-run');
  assert.deepEqual(preview.candidates.map(item=>item.key),[stale,changed]);
  assert.deepEqual(deleteAttempts,[]);
  const applied=await reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[referenced],guard:retentionGuard(),pageSize:2,now,apply:true});
  assert.deepEqual(applied.deleted,[stale],'the changed object version is retained when the conditional delete reports a race');
  assert.deepEqual(deleteAttempts,[{storageKey:stale,version:'v1'},{storageKey:changed,version:'v2'}]);
});

test('storage apply rechecks a hold under the scoped tenant lock after the candidate snapshot',async()=>{
  const key=makeExportKey(randomUUID());let deleteCalls=0;
  const adapter={async list(){return{items:[{key,size:8,modifiedAt:now-2*grace,version:'v1'}],nextCursor:null};},async removeIfUnchanged(){deleteCalls++;return true;}};
  const report=await reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[],guard:retentionGuard(false),now,apply:true});
  assert.deepEqual(report.deleted,[],'a hold committed after candidate enumeration suppresses the destructive action');
  assert.equal(deleteCalls,0);
});

test('storage apply cannot run without the opaque database retention guard',async()=>{
  const key=makeExportKey(randomUUID());let deleteCalls=0;
  const adapter={async list(){return{items:[{key,size:8,modifiedAt:now-2*grace,version:'v1'}],nextCursor:null};},async removeIfUnchanged(){deleteCalls++;return true;}};
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[],now,apply:true}),/database-backed retention object guard/);
  assert.equal(deleteCalls,0);
});

test('adapter reconciliation rejects repeated cursors, duplicate keys, unsafe pages, and missing conditional-delete support',async()=>{
  const key=makeKey(randomUUID());
  const item={key,size:1,modifiedAt:now-2*grace,version:'v1'};
  const repeated={async list({cursor}){return {items:cursor?[]:[item],nextCursor:'again'}},async removeIfUnchanged(){return true}};
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:repeated,referencedKeys:[],now}),/repeated reconciliation cursor/);
  const duplicatePages={async list({cursor}){return cursor?{items:[item],nextCursor:null}:{items:[item],nextCursor:'next'}},async removeIfUnchanged(){return true}};
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:duplicatePages,referencedKeys:[],now}),/duplicate object/);
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:{async list(){return {items:[{...item,key:'../escape'}],nextCursor:null}}},referencedKeys:[],now}),/conditional removal operations/);
  const oversized={async list(){return {items:[item],nextCursor:null}},async removeIfUnchanged(){return true}};
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:oversized,referencedKeys:[],now,pageSize:0}),/page size/);
});

test('database-backed reconciliation accepts a paginated object adapter and preserves referenced exports',async()=>{
  const referenced=makeExportKey(randomUUID());
  const orphan=makeExportKey(randomUUID());
  const calls=[];
  const pool={async query(sql){if(sql.includes('agency_retention_holds'))return {rows:[]};assert.match(sql,/FROM claim_exports WHERE storage_key IS NOT NULL/);return {rows:[{key:referenced}]}}};
  const adapter={
    async list(){return {items:[
      {key:referenced,size:10,modifiedAt:now-2*grace,version:'referenced-v1'},
      {key:orphan,size:20,modifiedAt:now-2*grace,version:'orphan-v1'},
    ],nextCursor:null}},
    async removeIfUnchanged(input){calls.push(input);return {status:'deleted'}},
  };
  const report=await reconcileStorageWithPool({pool,privateStorageAdapter:adapter,now});
  assert.deepEqual(report.candidates.map(item=>item.key),[orphan]);
  assert.deepEqual(calls,[]);
});

test('database-backed reconciliation suppresses orphan bytes covered by active holds',async()=>{
  const held=makeExportKey(randomUUID());const unrelated=makeKey(randomUUID(),'7'.repeat(64));
  const heldPath=await makeFile(held);const unrelatedPath=await makeFile(unrelated);let referenceQuery=0;
  const pool={async query(sql){if(sql.includes('agency_retention_holds'))return {rows:[{agencyId,dataClass:'claim_export'}]};referenceQuery++;return {rows:[]}}};
  const report=await reconcileStorageWithPool({pool,root,now});
  assert.equal(referenceQuery,1);assert.ok(!report.candidates.some(item=>item.key===held),'active hold removes the export orphan from the cleanup proposal');assert.ok(report.candidates.some(item=>item.key===unrelated),'unrelated orphan remains reviewable');await lstat(heldPath);await lstat(unrelatedPath);
});

test('in-memory object-store emulator snapshots pages and refuses a stale version delete after concurrent replacement',async()=>{
  const emulator=createPrivateStorageEmulator({now:()=>now});
  const stale=makeKey(randomUUID(),'5'.repeat(64));
  const replaced=makeKey(randomUUID(),'6'.repeat(64));
  const referenced=makeExportKey(randomUUID());
  emulator.seed({storageKey:stale,bytes:Buffer.from('stale synthetic blob'),modifiedAt:now-2*grace});
  const firstVersion=emulator.seed({storageKey:replaced,bytes:Buffer.from('before race'),modifiedAt:now-2*grace});
  emulator.seed({storageKey:referenced,bytes:Buffer.from('referenced synthetic export'),modifiedAt:now-2*grace});
  const firstPage=await emulator.adapter.list({limit:2});
  assert.ok(firstPage.nextCursor,'the emulator exposes another page when the listing exceeds the requested size');
  emulator.seed({storageKey:replaced,bytes:Buffer.from('replacement survives'),modifiedAt:now-2*grace});
  assert.deepEqual(await emulator.adapter.removeIfUnchanged({storageKey:replaced,version:firstVersion}),{status:'version_changed'},'a stale ETag/version cannot remove the concurrent replacement');
  const listed=[];let cursor=firstPage.nextCursor;
  listed.push(...firstPage.items);
  while(cursor){const page=await emulator.adapter.list({cursor,limit:2});listed.push(...page.items);cursor=page.nextCursor}
  assert.equal(listed.length,3,'pagination continues over the original stable snapshot even after a concurrent replacement');
  assert.equal(emulator.has(replaced),true);
  const report=await reconcilePrivateStorageAdapter({privateStorageAdapter:emulator.adapter,referencedKeys:[referenced],guard:retentionGuard(),now,pageSize:2,apply:true});
  assert.ok(report.deleted.includes(stale));
  assert.ok(report.deleted.includes(replaced),'the current version can be removed in a later reconciliation pass');
  assert.equal(emulator.has(referenced),true);
  assert.equal(emulator.size,1);
});

test('adapter reconciliation counts deleted, already-absent, and version-changed CAS outcomes separately',async()=>{
  const emulator=createPrivateStorageEmulator({now:()=>now});
  const deletedKey=makeKey(randomUUID(),'8'.repeat(64));const changedKey=makeKey(randomUUID(),'9'.repeat(64));const absentKey=makeKey(randomUUID(),'a'.repeat(64));
  emulator.seed({storageKey:deletedKey,bytes:Buffer.from('synthetic delete me'),modifiedAt:now-2*grace});
  emulator.seed({storageKey:changedKey,bytes:Buffer.from('synthetic old version'),modifiedAt:now-2*grace});
  emulator.seed({storageKey:absentKey,bytes:Buffer.from('synthetic absent version'),modifiedAt:now-2*grace});
  let changedAfterSnapshot=false;
  const adapter={...emulator.adapter,async list(input){const page=await emulator.adapter.list(input);if(!changedAfterSnapshot){changedAfterSnapshot=true;emulator.seed({storageKey:changedKey,bytes:Buffer.from('replacement bytes survive'),modifiedAt:now-2*grace});await emulator.adapter.remove({storageKey:absentKey});}return page;},async removeIfUnchanged(input){return emulator.adapter.removeIfUnchanged(input);}};
  const report=await reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[],guard:retentionGuard(),now,apply:true});
  assert.deepEqual(report.deleted,[deletedKey]);assert.equal(report.deletedBytes,Buffer.byteLength('synthetic delete me'));
  assert.equal(report.alreadyAbsentCandidateCount,1);assert.equal(report.versionChangedCandidateCount,1);
  assert.deepEqual(await emulator.adapter.read({storageKey:changedKey}),Buffer.from('replacement bytes survive'),'CAS mismatch preserves the replacement bytes');
  await assert.rejects(emulator.adapter.read({storageKey:deletedKey}),{code:'ENOENT'});
  await assert.rejects(emulator.adapter.read({storageKey:absentKey}),{code:'ENOENT'});
  const summary=summarizeStorageReconciliation(report);
  assert.equal(summary.deletedCount,1);assert.equal(summary.alreadyAbsentCandidateCount,1);assert.equal(summary.versionChangedCandidateCount,1);
  for(const key of [deletedKey,changedKey,absentKey])assert.equal(JSON.stringify(summary).includes(key),false);
  const malformed={async list(){return{items:[{key:makeKey(randomUUID(),'b'.repeat(64)),size:1,modifiedAt:now-2*grace,version:'v1'}],nextCursor:null}},async removeIfUnchanged(){return{status:'unknown'}}};
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:malformed,referencedKeys:[],guard:retentionGuard(),now,apply:true}),/invalid outcome/);
});

test('in-memory storage emulator injects write/read/list/delete timeouts and preserves retryable objects',async()=>{
  const emulator=createPrivateStorageEmulator({now:()=>now});
  const key=makeKey(randomUUID(),'7'.repeat(64));
  const bytes=Buffer.from('synthetic retryable object');
  emulator.failNext('write');
  await assert.rejects(emulator.adapter.write({storageKey:key,bytes}),{code:'ETIMEDOUT'});
  assert.equal(emulator.has(key),false,'a timed-out write did not partially publish bytes');
  await emulator.adapter.write({storageKey:key,bytes});
  emulator.failNext('read');
  await assert.rejects(emulator.adapter.read({storageKey:key}),{code:'ETIMEDOUT'});
  assert.deepEqual(await emulator.adapter.read({storageKey:key}),bytes,'read retry returns the original complete object');
  emulator.seed({storageKey:key,bytes,modifiedAt:now-2*grace});

  emulator.failNext('list');
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:emulator.adapter,referencedKeys:[],guard:retentionGuard(),now,apply:true}),{code:'ETIMEDOUT'});
  assert.equal(emulator.has(key),true,'a list timeout never starts cleanup');
  emulator.failNext('removeIfUnchanged');
  await assert.rejects(reconcilePrivateStorageAdapter({privateStorageAdapter:emulator.adapter,referencedKeys:[],guard:retentionGuard(),now,apply:true}),{code:'ETIMEDOUT'});
  assert.equal(emulator.has(key),true,'a conditional-delete timeout retains the object for retry');
  const retry=await reconcilePrivateStorageAdapter({privateStorageAdapter:emulator.adapter,referencedKeys:[],guard:retentionGuard(),now,apply:true});
  assert.deepEqual(retry.deleted,[key],'a later pass completes cleanup after the transient timeout');

  const removeKey=makeKey(randomUUID(),'8'.repeat(64));
  emulator.seed({storageKey:removeKey,bytes});
  emulator.failNext('remove');
  await assert.rejects(emulator.adapter.remove({storageKey:removeKey}),{code:'ETIMEDOUT'});
  assert.equal(emulator.has(removeKey),true,'a direct remove timeout leaves its object available to retry');
  assert.equal(await emulator.adapter.remove({storageKey:removeKey}),true);
});

test('reconciliation refuses an unsafe grace period, workspace path, and permissive storage directory',async()=>{
  await assert.rejects(reconcilePrivateStorage({root,referencedKeys:[],gracePeriodMs:grace-1}),/at least 24 hours/);
  await assert.rejects(reconcilePrivateStorage({root:process.cwd(),referencedKeys:[]}),/outside the application workspace/);
  const permissive=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-permissive-'));
  try{
    await chmod(permissive,0o755);
    await assert.rejects(reconcilePrivateStorage({root:permissive,referencedKeys:[]}),/permissions must exclude group and other users/);
  }finally{await rm(permissive,{recursive:true,force:true})}
});

test('reconciliation bounds object discovery, proposal size, and deletion work per run',async()=>{
  const limitedRoot=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-bounded-'));await chmod(limitedRoot,0o700);
  const keys=[makeKey(randomUUID(),'a'.repeat(64)),makeKey(randomUUID(),'b'.repeat(64))];
  const files=[];
  try{
    for(const key of keys){const target=path.join(limitedRoot,...key.split('/'));await mkdir(path.dirname(target),{recursive:true,mode:0o700});await writeFile(target,Buffer.from('synthetic bounded orphan'),{mode:0o600});await chmod(target,0o600);await utimes(target,(now-2*grace)/1000,(now-2*grace)/1000);files.push(target)}
    await assert.rejects(reconcilePrivateStorage({root:limitedRoot,referencedKeys:[],now,maxCandidates:1,apply:true,guard:retentionGuard()}),/candidate limit exceeded/);
    for(const file of files)await lstat(file);
    await assert.rejects(reconcilePrivateStorage({root:limitedRoot,referencedKeys:[],now,maxCandidateBytes:Buffer.byteLength('synthetic bounded orphan'),apply:true,guard:retentionGuard()}),/candidate byte limit exceeded/);
    for(const file of files)await lstat(file);
    await assert.rejects(reconcilePrivateStorage({root:limitedRoot,referencedKeys:[],now,maxEntries:1}),/entry limit exceeded/);
    for(const file of files)await lstat(file);
    await assert.rejects(reconcilePrivateStorage({root:limitedRoot,referencedKeys:[],now,maxObjects:1}),/object limit exceeded/);
    for(const file of files)await lstat(file);
    const bounded=await reconcilePrivateStorage({root:limitedRoot,referencedKeys:[],now,maxDeletes:1,apply:true,guard:retentionGuard()});
    assert.equal(bounded.candidateCount,2);assert.equal(bounded.processedCandidateCount,1);assert.equal(bounded.deferredCandidateCount,1);
    assert.equal(bounded.deleted.length,1);assert.equal(bounded.deletedBytes,Buffer.byteLength('synthetic bounded orphan'));
    assert.equal(bounded.candidateBytes,2*Buffer.byteLength('synthetic bounded orphan'));
    assert.equal((await Promise.all(files.map(file=>lstat(file).then(()=>true,()=>false)))).filter(Boolean).length,1);
  }finally{await rm(limitedRoot,{recursive:true,force:true})}
});

test('filesystem reconciliation treats an already-absent candidate as a concurrent completion',async()=>{
  const failureRoot=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-failure-'));await chmod(failureRoot,0o700);
  const key=makeKey(randomUUID(),'c'.repeat(64));const file=path.join(failureRoot,...key.split('/'));
  await mkdir(path.dirname(file),{recursive:true,mode:0o700});await writeFile(file,'synthetic disappearing orphan',{mode:0o600});await chmod(file,0o600);await utimes(file,(now-2*grace)/1000,(now-2*grace)/1000);
  const database={async connect(){return{async query(sql){if((sql.includes('app_storage_scope_retention_unheld')||sql.includes('app_storage_reference_removal_allowed')))await rm(file,{force:true});return{rows:[{allowed:true}]};},release(){}}}};
  try{
    const report=await reconcilePrivateStorage({root:failureRoot,referencedKeys:[],guard:createPostgresRetentionObjectGuard({database}),now,apply:true});
    assert.equal(report.candidateCount,1);assert.deepEqual(report.deleted,[]);assert.equal(report.alreadyAbsentCandidateCount,1);
    assert.equal(JSON.stringify(summarizeStorageReconciliation(report)).includes(key),false);
  }finally{await rm(failureRoot,{recursive:true,force:true})}
});

test('an abort signal cancels paginated storage discovery before any deletion',async()=>{
  const key=makeKey(randomUUID(),'d'.repeat(64));const controller=new AbortController();let markStarted;const started=new Promise(resolve=>{markStarted=resolve});let removeCalled=false;
  const adapter={async list({signal}){markStarted();return await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(new Error(`cancelled ${key}`),{code:'ECANCELED'})),{once:true}))},async removeIfUnchanged(){removeCalled=true;return true}};
  const reconciliation=reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[],guard:retentionGuard(),now,apply:true,signal:controller.signal});
  await started;controller.abort();
  await assert.rejects(reconciliation,error=>error.code==='ABORT_ERR'&&error.message==='Storage reconciliation was cancelled.');
  assert.equal(removeCalled,false,'cancellation during listing never starts destructive work');
});

test('an abort signal stops apply at the next object boundary after a completed removal',async()=>{
  const keys=[makeKey(randomUUID(),'e'.repeat(64)),makeKey(randomUUID(),'f'.repeat(64))];const controller=new AbortController();const removed=[];
  const adapter={async list(){return{items:keys.map((key,index)=>({key,size:index+1,modifiedAt:now-2*grace,version:`v${index+1}`})),nextCursor:null}},async removeIfUnchanged({storageKey}){removed.push(storageKey);controller.abort();return {status:'deleted'}}};
  const reconciliation=reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[],guard:retentionGuard(),now,apply:true,signal:controller.signal});
  await assert.rejects(reconciliation,error=>error.code==='ABORT_ERR');
  assert.deepEqual(removed,[keys[0]],'the abort is checked before any second destructive request');
});

test('operator summary omits private tenant/document storage keys',()=>{
  const privateKey=makeKey(randomUUID(),'f'.repeat(64));
  const summary=summarizeStorageReconciliation({mode:'dry-run',referencedKeyCount:0,scannedEntryCount:4,scannedObjectCount:1,candidateCount:1,candidateBytes:10,processedCandidateCount:0,deferredCandidateCount:0,alreadyAbsentCandidateCount:0,versionChangedCandidateCount:0,deleted:[],deletedBytes:0,candidates:[{key:privateKey,size:10,modifiedAt:now}]});
  assert.deepEqual(summary,{mode:'dry-run',referencedKeyCount:0,scannedEntryCount:4,scannedObjectCount:1,candidateCount:1,candidateBytes:10,processedCandidateCount:0,deferredCandidateCount:0,alreadyAbsentCandidateCount:0,versionChangedCandidateCount:0,deletedCount:0,deletedBytes:0});
  assert.equal(JSON.stringify(summary).includes(privateKey),false);
  assert.throws(()=>summarizeStorageReconciliation({mode:'unknown',candidateCount:1,deleted:[]}),/report is invalid/);
});

test('storage reconciliation CLI accepts only unique bounded local limits and one mode',()=>{
  assert.deepEqual(parseStorageReconciliationArgs(['--dry-run','--max-entries=300000','--max-deletes=12','--max-candidate-bytes=2000000000']),{apply:false,maxEntries:300000,maxDeletes:12,maxCandidateBytes:2000000000});
  assert.deepEqual(parseStorageReconciliationArgs(['--apply','--max-references=1500000']),{apply:true,maxReferences:1500000});
  for(const args of [
    ['--apply','--dry-run'],['--max-deletes=1','--max-deletes=2'],['--max-deletes=0'],['--max-deletes=10001'],['--max-entries=1e3'],['--unknown'],
  ])assert.throws(()=>parseStorageReconciliationArgs(args));
});

test('CLI failures expose only an allowlisted operational code, never the raw error message',()=>{
  const privateMessage='password=synthetic-secret database=private.example';
  assert.equal(formatSafeOperationalFailure('Storage reconciliation',Object.assign(new Error(privateMessage),{code:'ECONNREFUSED'})),'Storage reconciliation failed [code=ECONNREFUSED].\n');
  assert.equal(formatSafeOperationalFailure('Storage reconciliation',new Error(privateMessage)),'Storage reconciliation failed [code=UNSPECIFIED].\n');
  assert.equal(formatSafeOperationalFailure('Storage reconciliation',Object.assign(new Error(privateMessage),{code:'OTHER_SECRET'})),'Storage reconciliation failed [code=UNSPECIFIED].\n');
});

test('reconciliation rejects an external-looking path whose parent symlink resolves inside the workspace',async()=>{
  const workspaceTarget=await mkdtemp(path.join(process.cwd(),'.ocs-storage-reconcile-workspace-'));
  const outsideParent=path.join(outside,randomUUID());
  const aliasedRoot=path.join(outsideParent,'storage');
  try{
    await chmod(workspaceTarget,0o700);
    await mkdir(path.join(workspaceTarget,'storage'),{mode:0o700});
    await symlink(workspaceTarget,outsideParent);
    await assert.rejects(
      reconcilePrivateStorage({root:aliasedRoot,referencedKeys:[]}),
      /resolve outside the application workspace/,
    );
  }finally{
    await rm(outsideParent,{recursive:true,force:true});
    await rm(workspaceTarget,{recursive:true,force:true});
  }
});

test('configured reconciliation refuses nonlocal runtime, active writers, QA database, and invalid test targets before connecting',async()=>{
  const names=['OCS_RUNTIME','OCS_LOCAL_DOCUMENT_ROOT','ADMIN_DATABASE_URL','OCS_TEST_STORAGE_RECONCILE','OCS_LOCAL_STORAGE_RECONCILE_QUIESCED'];
  const previous=Object.fromEntries(names.map(name=>[name,process.env[name]]));
  try{
    process.env.OCS_RUNTIME='production';
    process.env.OCS_LOCAL_DOCUMENT_ROOT=root;
    process.env.ADMIN_DATABASE_URL='postgres://synthetic:synthetic@127.0.0.1:55432/ocs_local';
    await assert.rejects(reconcileConfiguredLocalStorage(),/restricted to the local development runtime/);
    process.env.OCS_RUNTIME='local-development';
    process.env.ADMIN_DATABASE_URL='postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local';
    delete process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED;
    await assert.rejects(reconcileConfiguredLocalStorage({apply:true}),/only after stopping every API and worker/);
    process.env.ADMIN_DATABASE_URL='postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa';
    await assert.rejects(reconcileConfiguredLocalStorage(),/accepts only its loopback ocs_local database/);
    process.env.OCS_TEST_STORAGE_RECONCILE='1';
    process.env.ADMIN_DATABASE_URL='postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local';
    await assert.rejects(reconcileConfiguredLocalStorage(),/ocs_test_\* database/);
  }finally{
    for(const name of names){if(previous[name]===undefined)delete process.env[name];else process.env[name]=previous[name]}
  }
});
