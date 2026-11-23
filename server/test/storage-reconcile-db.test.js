import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { createPostgresRetentionObjectGuard } from '../db/retention-object-guard.js';
import { reconcileConfiguredLocalStorage, reconcilePrivateStorage, reconcilePrivateStorageAdapter, reconcileStorageWithPool, summarizeStorageReconciliation } from '../documents/storage-reconcile.js';

const { Pool }=pg;
const root=process.env.OCS_LOCAL_DOCUMENT_ROOT;
if(!root)throw new Error('DB-backed storage test requires the API runner private fixture root.');
const pool=new Pool({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href,max:1,application_name:'ocs-storage-reconcile-db-test'});
const agencyId='11111111-1111-4111-8111-111111111111';
const clientId='21111111-1111-4111-8111-111111111111';
const actorId='81111111-1111-4111-8111-111111111111';

test.after(async()=>pool.end());

test('concurrent DB-guarded filesystem reconcilers count a shared deletion once and converge',async()=>{
  const now=Date.now();const fixtureRoot=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-reconcile-concurrent-'));await chmod(fixtureRoot,0o700);
  const documentId=randomUUID();const digest=createHash('sha256').update('Synthetic concurrent orphan object').digest('hex');
  const key=`${agencyId}/${documentId}/${digest}.quarantine`;const file=path.join(fixtureRoot,...key.split('/'));
  await mkdir(path.dirname(file),{recursive:true,mode:0o700});await writeFile(file,'Synthetic concurrent orphan object',{mode:0o600});await chmod(file,0o600);await utimes(file,(now-48*60*60*1000)/1000,(now-48*60*60*1000)/1000);
  const delayedDatabase={async connect(){const client=await pool.connect();const query=client.query.bind(client);return{async query(sql,...args){if(typeof sql==='string'&&(sql.includes('app_lock_storage_scope_retention')||sql.includes('app_storage_reference_removal_allowed')))await new Promise(resolve=>setTimeout(resolve,100));return query(sql,...args);},release:client.release.bind(client)};}};
  try{
    const guard=createPostgresRetentionObjectGuard({database:delayedDatabase});
    const runs=await Promise.all([0,1].map(()=>reconcilePrivateStorage({root:fixtureRoot,referencedKeys:[],guard,now,apply:true})));
    assert.deepEqual(runs.map(report=>report.candidateCount),[1,1],'both scans observe the same candidate snapshot');
    assert.equal(runs.reduce((sum,report)=>sum+report.deleted.length,0),1,'only one run reports ownership of the deletion');
    assert.equal(runs.reduce((sum,report)=>sum+report.alreadyAbsentCandidateCount,0),1,'the other run records that the same candidate was already removed');
    assert.equal(runs.reduce((sum,report)=>sum+report.deletedBytes,0),Buffer.byteLength('Synthetic concurrent orphan object'));
    assert.equal(runs.map(report=>JSON.stringify(summarizeStorageReconciliation(report))).join('').includes(key),false,'operator summaries expose aggregate outcomes only');
    await assert.rejects(lstat(file),{code:'ENOENT'});
  }finally{await rm(fixtureRoot,{recursive:true,force:true})}
});

test('DB-backed bounded cleanup makes monotonic progress across repeated local runs',async()=>{
  const now=Date.now();const fixtureRoot=await mkdtemp(path.join(os.tmpdir(),'ocs-storage-reconcile-batches-'));await chmod(fixtureRoot,0o700);
  const keys=[randomUUID(),randomUUID()].map(id=>`${agencyId}/${id}/${createHash('sha256').update(id).digest('hex')}.quarantine`);
  const files=[];
  for(const key of keys){const file=path.join(fixtureRoot,...key.split('/'));await mkdir(path.dirname(file),{recursive:true,mode:0o700});await writeFile(file,'Synthetic orphan object',{mode:0o600});await chmod(file,0o600);await utimes(file,(now-48*60*60*1000)/1000,(now-48*60*60*1000)/1000);files.push(file);}
  const saved={root:process.env.OCS_LOCAL_DOCUMENT_ROOT,runtime:process.env.OCS_RUNTIME,test:process.env.OCS_TEST_STORAGE_RECONCILE,quiesced:process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED};
  process.env.OCS_LOCAL_DOCUMENT_ROOT=fixtureRoot;process.env.OCS_RUNTIME='local-development';process.env.OCS_TEST_STORAGE_RECONCILE='1';process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED='1';
  try{
    const first=await reconcileConfiguredLocalStorage({apply:true,maxDeletes:1,now});
    assert.equal(first.candidateCount,2);assert.equal(first.processedCandidateCount,1);assert.equal(first.deleted.length,1);assert.equal(first.deferredCandidateCount,1);
    const firstDeleted=first.deleted[0];const firstIndex=keys.indexOf(firstDeleted);assert.notEqual(firstIndex,-1);await assert.rejects(lstat(files[firstIndex]),{code:'ENOENT'});await lstat(files[1-firstIndex]);
    const second=await reconcileConfiguredLocalStorage({apply:true,maxDeletes:1,now});
    assert.equal(second.candidateCount,1);assert.equal(second.processedCandidateCount,1);assert.equal(second.deleted.length,1);assert.equal(second.deferredCandidateCount,0);
    assert.notEqual(second.deleted[0],firstDeleted,'the next run progresses to the previously deferred candidate');
    const third=await reconcileConfiguredLocalStorage({apply:true,maxDeletes:1,now});
    assert.equal(third.candidateCount,0);assert.deepEqual(third.deleted,[],'completed candidates are not proposed or deleted twice');
    for(const file of files)await assert.rejects(lstat(file),{code:'ENOENT'});
  }finally{
    for(const [key,value] of Object.entries({OCS_LOCAL_DOCUMENT_ROOT:saved.root,OCS_RUNTIME:saved.runtime,OCS_TEST_STORAGE_RECONCILE:saved.test,OCS_LOCAL_STORAGE_RECONCILE_QUIESCED:saved.quiesced}))if(value===undefined)delete process.env[key];else process.env[key]=value;
    await rm(fixtureRoot,{recursive:true,force:true});
  }
});

test('DB-backed reconciliation recovers a process crash after private write and retains referenced, recent, and held objects',async()=>{
  const now=Date.now();
  const referencedId=randomUUID();
  const orphanId=randomUUID();
  const crashWindowId=randomUUID();
  const freshOrphanId=randomUUID();
  const heldExportId=randomUUID();const holdId=randomUUID();
  const referencedBytes=Buffer.from('%PDF-1.7\nSynthetic referenced storage object.\n','ascii');
  const orphanBytes=Buffer.from('%PDF-1.7\nSynthetic orphan storage object.\n','ascii');
  const crashWindowBytes=Buffer.from('%PDF-1.7\nSynthetic process-crash window storage object.\n','ascii');
  const freshOrphanBytes=Buffer.from('%PDF-1.7\nSynthetic fresh orphan storage object.\n','ascii');
  const referencedHash=createHash('sha256').update(referencedBytes).digest('hex');
  const orphanHash=createHash('sha256').update(orphanBytes).digest('hex');
  const crashWindowHash=createHash('sha256').update(crashWindowBytes).digest('hex');
  const freshOrphanHash=createHash('sha256').update(freshOrphanBytes).digest('hex');
  const referencedKey=`${agencyId}/${referencedId}/${referencedHash}.quarantine`;
  const orphanKey=`${agencyId}/${orphanId}/${orphanHash}.quarantine`;
  const crashWindowKey=`${agencyId}/${crashWindowId}/${crashWindowHash}.quarantine`;
  const freshOrphanKey=`${agencyId}/${freshOrphanId}/${freshOrphanHash}.quarantine`;
  const heldExportKey=`${agencyId}/exports/${heldExportId}.csv`;
  const referencedPath=path.join(root,...referencedKey.split('/'));
  const orphanPath=path.join(root,...orphanKey.split('/'));
  const crashWindowPath=path.join(root,...crashWindowKey.split('/'));
  const freshOrphanPath=path.join(root,...freshOrphanKey.split('/'));
  const heldExportPath=path.join(root,...heldExportKey.split('/'));
  for(const [filePath,bytes] of [[referencedPath,referencedBytes],[orphanPath,orphanBytes],[heldExportPath,Buffer.from('Synthetic held export bytes')]]){
    await mkdir(path.dirname(filePath),{recursive:true,mode:0o700});
    await writeFile(filePath,bytes,{mode:0o600});
    await chmod(filePath,0o600);
    await utimes(filePath,(now-48*60*60*1000)/1000,(now-48*60*60*1000)/1000);
  }
  const crashedUpload=spawn(process.execPath,[fileURLToPath(new URL('./storage-crash-window-child.js',import.meta.url)),root,crashWindowId,crashWindowKey,crashWindowBytes.toString('base64')],{stdio:['ignore','pipe','pipe'],env:process.env});
  let childOutput='';let childError='';
  crashedUpload.stdout.setEncoding('utf8');crashedUpload.stderr.setEncoding('utf8');
  crashedUpload.stdout.on('data',chunk=>{childOutput+=chunk;});crashedUpload.stderr.on('data',chunk=>{childError+=chunk;});
  const writeCompleted=await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{crashedUpload.kill('SIGKILL');reject(new Error(`Crash-window child did not reach its post-write gate. ${childError}`));},10_000);
    const inspectOutput=()=>{if(childOutput.includes('PRIVATE_WRITE_COMPLETE\n')){clearTimeout(timeout);resolve(true);}};
    crashedUpload.stdout.on('data',inspectOutput);
    crashedUpload.once('error',error=>{clearTimeout(timeout);reject(error);});
    crashedUpload.once('exit',(code,signal)=>{if(!childOutput.includes('PRIVATE_WRITE_COMPLETE\n')){clearTimeout(timeout);reject(new Error(`Crash-window child exited before its post-write gate (${code ?? signal}). ${childError}`));}});
    inspectOutput();
  });
  assert.equal(writeCompleted,true);
  await lstat(crashWindowPath);
  const childClosed=new Promise(resolve=>crashedUpload.once('close',(code,signal)=>resolve({code,signal})));
  assert.equal(crashedUpload.kill('SIGKILL'),true,'terminate the child after its private write and uncommitted document insert');
  const childExit=await childClosed;
  assert.deepEqual(childExit,{code:null,signal:'SIGKILL'});
  const rolledBack=(await pool.query('SELECT count(*)::integer AS count FROM documents WHERE agency_id=$1 AND id=$2',[agencyId,crashWindowId])).rows[0].count;
  assert.equal(rolledBack,0,'the killed process leaves no committed database reference for its completed private write');
  await lstat(crashWindowPath);
  // Backdate the synthetic crashed write to exercise the normal 24-hour
  // grace-period recovery without waiting a day in the test suite.
  await utimes(crashWindowPath,(now-48*60*60*1000)/1000,(now-48*60*60*1000)/1000);
  // A recent process-crash orphan still receives the grace period.
  await mkdir(path.dirname(freshOrphanPath),{recursive:true,mode:0o700});
  await writeFile(freshOrphanPath,freshOrphanBytes,{mode:0o600});
  await chmod(freshOrphanPath,0o600);
  await utimes(freshOrphanPath,(now-12*60*60*1000)/1000,(now-12*60*60*1000)/1000);
  await pool.query(`INSERT INTO documents(id,agency_id,claim_id,client_id,document_type,file_name,media_type,byte_size,storage_key,content_sha256,classification,scan_status,status,visibility,created_by)
    VALUES($1,$2,NULL,$3,'policy_source','synthetic-storage-reference.pdf','application/pdf',$4,$5,$6,'internal','pending','quarantined','internal',$7)`,[referencedId,agencyId,clientId,referencedBytes.length,referencedKey,referencedHash,actorId]);
  await pool.query(`INSERT INTO agency_retention_holds(id,agency_id,data_class,reference,created_by) VALUES($1,$2,'claim_export',$3,$4)`,[holdId,agencyId,`synthetic-storage-reconcile-${holdId}`,actorId]);

  const retentionGuard=createPostgresRetentionObjectGuard({database:pool});let heldObjectDeleted=false;
  const scopedGuard=await retentionGuard.runIfScopeUnheld({agencyId,dataClass:'claim_export'},async()=>{heldObjectDeleted=true;return true;});
  assert.deepEqual(scopedGuard,{status:'held'});
  assert.equal(heldObjectDeleted,false,'the database guard detects a scoped hold even when reconciliation has a stale candidate snapshot');

  const dryRun=await reconcileStorageWithPool({pool,root,now});
  assert.equal(dryRun.mode,'dry-run');
  assert.ok(dryRun.candidates.some(item=>item.key===orphanKey));
  assert.ok(dryRun.candidates.some(item=>item.key===crashWindowKey),'the orphan left by a killed transaction is discovered after its grace period');
  assert.ok(!dryRun.candidates.some(item=>item.key===freshOrphanKey),'the minimum 24-hour grace keeps a fresh crash-window orphan out of the cleanup proposal');
  assert.ok(!dryRun.candidates.some(item=>item.key===heldExportKey),'an active export-class hold removes orphan export bytes from the cleanup proposal');
  assert.ok(!dryRun.candidates.some(item=>item.key===referencedKey));
  await lstat(orphanPath);await lstat(referencedPath);

  const previousRuntime=process.env.OCS_RUNTIME,previousTestReconcile=process.env.OCS_TEST_STORAGE_RECONCILE,previousQuiesced=process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED;
  process.env.OCS_RUNTIME='local-development';
  process.env.OCS_TEST_STORAGE_RECONCILE='1';
  process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED='1';
  let applied;
  try { applied=await reconcileConfiguredLocalStorage({apply:true}); }
  finally {
    if(previousRuntime===undefined)delete process.env.OCS_RUNTIME;else process.env.OCS_RUNTIME=previousRuntime;
    if(previousTestReconcile===undefined)delete process.env.OCS_TEST_STORAGE_RECONCILE;else process.env.OCS_TEST_STORAGE_RECONCILE=previousTestReconcile;
    if(previousQuiesced===undefined)delete process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED;else process.env.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED=previousQuiesced;
  }
  assert.ok(applied.deleted.includes(orphanKey));
  assert.ok(applied.deleted.includes(crashWindowKey),'apply removes the stale object left by the killed upload process');
  assert.ok(!applied.deleted.includes(heldExportKey),'apply preserves orphan export bytes covered by an active hold');
  assert.ok(!applied.deleted.includes(referencedKey));
  assert.ok(!applied.deleted.includes(freshOrphanKey),'apply preserves the fresh orphan until its grace period expires');
  await assert.rejects(lstat(orphanPath),{code:'ENOENT'});
  await assert.rejects(lstat(crashWindowPath),{code:'ENOENT'});
  await lstat(freshOrphanPath);
  await lstat(referencedPath);await lstat(heldExportPath);
  const persisted=await pool.query('SELECT storage_key FROM documents WHERE agency_id=$1 AND id=$2',[agencyId,referencedId]);
  assert.equal(persisted.rows[0]?.storage_key,referencedKey);
});

test('DB-backed object reconciliation rechecks a hold committed after its candidate snapshot',async()=>{
  const now=Date.now();
  const documentId=randomUUID();const holdId=randomUUID();
  const bytes=Buffer.from('Synthetic orphan document bytes protected by a concurrent hold.');
  const digest=createHash('sha256').update(bytes).digest('hex');
  const key=`${agencyId}/${documentId}/${digest}.quarantine`;
  let holdCreated=false;let removeCalled=false;
  const adapter={
    async list({cursor}){
      assert.equal(cursor,null);
      assert.equal(holdCreated,false);
      await pool.query(`INSERT INTO agency_retention_holds(id,agency_id,data_class,reference,created_by)
        VALUES($1,$2,'document_blob',$3,$4)`,[holdId,agencyId,`synthetic-storage-race-${holdId}`,actorId]);
      holdCreated=true;
      return {items:[{key,size:bytes.length,modifiedAt:now-48*60*60*1000,version:'object-version-1'}],nextCursor:null};
    },
    async removeIfUnchanged(){removeCalled=true;return true;},
  };
  try{
    const report=await reconcilePrivateStorageAdapter({privateStorageAdapter:adapter,referencedKeys:[],activeHolds:[],guard:createPostgresRetentionObjectGuard({database:pool}),now,apply:true});
    assert.equal(report.candidateCount,1,'the hold was absent from the snapshot used to form the candidate list');
    assert.deepEqual(report.deleted,[],'a hold committed after candidate selection blocks deletion');
    assert.equal(removeCalled,false,'the adapter never receives a destructive request for the held object');
  }finally{
    await pool.query(`DELETE FROM agency_retention_holds WHERE id=$1`,[holdId]);
  }
});
