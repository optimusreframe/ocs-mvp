import test from 'node:test';
import assert from 'node:assert/strict';
import { createPolicyExtractionRetentionWorker, policyExtractionRetentionDatabaseUrl } from '../db/policy-extraction-job-retention-worker.js';
import { purgeExpiredPolicyExtractionJobs } from '../db/purge-expired-policy-extraction-jobs.js';

test('policy job cleanup rolls back when a database row count is malformed', async () => {
  const statements=[];
  const database={async connect(){return{async query(sql){
    statements.push(sql);
    if(sql.startsWith('SELECT agency_id'))return{rows:[{agency_id:'synthetic-agency',id:'synthetic-job'}]};
    if(sql.startsWith('DELETE FROM policy_extraction_jobs'))return{rowCount:'private-canary'};
    return{rows:[]};
  },release(){}};}};
  await assert.rejects(
    () => purgeExpiredPolicyExtractionJobs({database,retentionMs:24*60*60*1000}),
    /invalid row count/,
  );
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.includes('COMMIT'));
});

test('policy job cleanup rolls back the delete when its audit append fails', async () => {
  const statements=[];
  const database={async connect(){return{async query(sql){
    statements.push(sql);
    if(sql.startsWith('SELECT agency_id'))return{rows:[{agency_id:'synthetic-agency',id:'synthetic-job'}]};
    if(sql.startsWith('DELETE FROM policy_extraction_jobs'))return{rowCount:1};
    if(sql.startsWith('INSERT INTO audit_events'))throw new Error('synthetic audit failure');
    return{rows:[]};
  },release(){}};}};
  await assert.rejects(
    () => purgeExpiredPolicyExtractionJobs({database,retentionMs:24*60*60*1000}),
    /synthetic audit failure/,
  );
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.includes('COMMIT'),'job metadata cannot be removed without its audit event');
});

test('policy extraction job purge destroys its pooled client when rollback fails',async()=>{
  const statements=[];
  const database={async connect(){return{async query(sql){statements.push(sql);if(sql.startsWith('SELECT agency_id'))throw new Error('synthetic selection failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){statements.push(destroy?'DESTROY':'RELEASE')}}}};
  await assert.rejects(()=>purgeExpiredPolicyExtractionJobs({database,retentionMs:24*60*60*1000}),/synthetic selection failure/);
  assert.equal(statements.at(-1),'DESTROY');
});

test('policy job retention serializes with class holds and excludes held metadata', async () => {
  const statements=[];const parameters=[];
  const database={async connect(){return{async query(sql,values){
    statements.push(sql);parameters.push(values);
    if(sql.startsWith('SELECT agency_id'))return{rows:[{agency_id:'agency-b',id:'job-b'},{agency_id:'agency-a',id:'job-a'}]};
    if(sql.startsWith('DELETE FROM policy_extraction_jobs'))return{rowCount:1};
    return{rows:[]};
  },release(){}};}};
  const removed=await purgeExpiredPolicyExtractionJobs({database,retentionMs:24*60*60*1000,batchSize:3});
  assert.equal(removed,2);
  const locks=parameters.filter(values=>Array.isArray(values)&&String(values[0]).endsWith(':policy_extraction_job')).map(values=>values[0]);
  assert.deepEqual(locks,['agency-a:policy_extraction_job','agency-b:policy_extraction_job'],'class locks are acquired once per tenant in deterministic order');
  const selection=statements.find(sql=>sql.startsWith('SELECT agency_id'));
  assert.match(selection,/agency_retention_holds[\s\S]*data_class='policy_extraction_job'[\s\S]*status='active'/,'already-held jobs do not block eligible cleanup batches');
  const deletion=statements.find(sql=>sql.startsWith('DELETE FROM policy_extraction_jobs'));
  assert.match(deletion,/agency_retention_holds[\s\S]*data_class='policy_extraction_job'[\s\S]*status='active'/,'delete rechecks the active class hold while holding the transaction lock');
  const auditWrites=statements.filter(sql=>sql.startsWith('INSERT INTO audit_events'));
  assert.equal(auditWrites.length,2,'each committed purge carries one audit event');
  assert.ok(auditWrites.every(sql=>sql.includes("'policy.extraction_job.purged'")&&sql.includes("'policy_extraction_job'")&&sql.includes("'success'")));
  assert.ok(parameters.filter(values=>Array.isArray(values)&&values.length===6).every(values=>
    values[2]==='00000000-0000-4000-8000-000000000020'
      &&values[4]==='{"status":"purged"}'
      &&String(values[5]).startsWith('ocs-policy-job-retention:')),
  'the worker records only a minimized status and a non-human system actor');
});

test('policy job retention worker is loopback-only, bounded, abortable, and emits only safe failure codes', async () => {
  assert.throws(() => policyExtractionRetentionDatabaseUrl({env:{ADMIN_DATABASE_URL:'postgres://ocs_admin:local-only-ocs-admin@db.example:5432/ocs_local'}}),/loopback/);
  const local=`postgres://ocs_admin:local-only-ocs-admin@127.0.0.1:${process.env.OCS_LOCAL_DB_PORT ?? '55432'}/ocs_local`;
  const qaUrl=policyExtractionRetentionDatabaseUrl({env:{OCS_LOCAL_QA:'1',ADMIN_DATABASE_URL:local}});
  assert.equal(new URL(qaUrl).pathname,'/ocs_qa','QA mode rewrites the known local target to the isolated QA database');
  const isolatedQaUrl=policyExtractionRetentionDatabaseUrl({env:{OCS_LOCAL_QA:'1',OCS_LOCAL_QA_DATABASE:'ocs_qa_wave1',ADMIN_DATABASE_URL:local}});
  assert.equal(new URL(isolatedQaUrl).pathname,'/ocs_qa_wave1');
  const events=[];let count=0;const database={connect:async()=>({query:async()=>{},release(){}})};
  assert.throws(()=>createPolicyExtractionRetentionWorker({database}),/explicitly configured period/);
  const retentionMs=120*24*60*60*1000;
  const worker=createPolicyExtractionRetentionWorker({database,retentionMs,purge:async options=>{assert.equal(options.retentionMs,retentionMs);return ++count;},intervalMs:60_000});
  assert.deepEqual(await worker.processOne(),{status:'completed',removed:1});
  const controller=new AbortController();
  const stopped=await worker.run({signal:controller.signal,onResult:event=>{events.push(event);controller.abort()},onError:error=>events.push(error)});
  assert.deepEqual(stopped,{status:'stopped'});assert.equal(events[0].status,'completed');assert.equal(events[0].removed,2);assert.ok(Number.isSafeInteger(events[0].durationMs)&&events[0].durationMs>=0);
  const broken=createPolicyExtractionRetentionWorker({database,retentionMs,purge:async()=>{throw new Error('private storage/customer detail');},intervalMs:60_000});
  assert.deepEqual(await broken.processOne(),{status:'failed',code:'UNSPECIFIED'});
  const malformed=createPolicyExtractionRetentionWorker({database,retentionMs,purge:async()=> 'private-canary',intervalMs:60_000});
  assert.deepEqual(await malformed.processOne(),{status:'failed',code:'UNSPECIFIED'});
  assert.throws(()=>createPolicyExtractionRetentionWorker({database,retentionMs,intervalMs:1}),/interval/);
});

test('policy job retention observer errors do not stop the worker after a completed purge',async()=>{
  const controller=new AbortController();
  const worker=createPolicyExtractionRetentionWorker({database:{async connect(){return{async query(){},release(){}}}},retentionMs:120*24*60*60*1000,purge:async()=>1,intervalMs:60_000});
  assert.deepEqual(await worker.run({signal:controller.signal,onResult(){controller.abort();throw new Error('synthetic sink failure');}}),{status:'stopped'});
});
