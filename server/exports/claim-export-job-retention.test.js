import test from 'node:test';
import assert from 'node:assert/strict';
import { purgeExpiredClaimExportJobs } from './purge-expired-claim-export-jobs.js';

const agencyId='6c5f3187-1d3e-4c76-a267-8c4826d47a11';
const jobId='dcd83ec0-513d-4db7-9c51-6f77af617b58';
const day=24*60*60*1000;

test('claim export job retention requires an explicit period',async()=>{
  const database={async connect(){throw new Error('must not connect')}};
  await assert.rejects(()=>purgeExpiredClaimExportJobs({database}),/explicitly configured/);
  await assert.rejects(()=>purgeExpiredClaimExportJobs({database,retentionMs:day-1}),/at least 24 hours/);
});

test('claim export job retention is bounded, hold-aware, replay-safe, and keeps artifacts separate',async()=>{
  const calls=[];const values=[];
  const database={async connect(){return{async query(sql,args){
    calls.push(sql);values.push(args);
    if(sql.startsWith('SELECT job.agency_id'))return{rows:[{agency_id:agencyId,id:jobId}]};
    if(sql.startsWith('DELETE FROM claim_export_jobs'))return{rowCount:1};
    return{rows:[]};
  },release(){}};}};
  const removed=await purgeExpiredClaimExportJobs({database,retentionMs:90*day,batchSize:2,now:100*day});
  assert.equal(removed,1);
  const select=calls.find(sql=>sql.startsWith('SELECT job.agency_id'));
  assert.match(select,/status IN \('ready','failed','cancelled'\)[\s\S]*updated_at <= \$1/);
  assert.match(select,/data_class='claim_export_job'[\s\S]*status='active'/);
  assert.match(select,/idempotency_records[\s\S]*operation IN \('claim-export-job\.create','claim-export-job\.cancel'\)[\s\S]*response_body->>'id'=job\.id::text[\s\S]*expires_at>clock_timestamp\(\)/);
  assert.match(select,/LIMIT \$2 FOR UPDATE OF job SKIP LOCKED/);
  const deletion=calls.find(sql=>sql.startsWith('DELETE FROM claim_export_jobs'));
  assert.match(deletion,/agency_retention_holds[\s\S]*data_class='claim_export_job'[\s\S]*idempotency_records/);
  assert.ok(calls.some((sql,index)=>sql.includes('pg_advisory_xact_lock')&&String(values[index]?.[0]).endsWith(':claim_export_job')));
  const auditIndex=calls.findIndex(sql=>sql.startsWith('INSERT INTO audit_events'));
  assert.notEqual(auditIndex,-1);
  assert.match(calls[auditIndex],/claim_export_job\.purged/);
  assert.equal(values[auditIndex][2],'00000000-0000-4000-8000-000000000020');
  assert.equal(values[auditIndex][4],'{"status":"purged"}');
  assert.match(values[auditIndex][5],/^ocs-export-job-retention:/);
  assert.ok(!calls.some(sql=>/\b(?:DELETE|UPDATE)\s+claim_exports\b/i.test(sql)),'the queue metadata purger never mutates export artifacts');
  assert.equal(calls.at(-1),'COMMIT');
});

test('claim export job purge rolls back if audit append fails',async()=>{
  const calls=[];
  const database={async connect(){return{async query(sql){
    calls.push(sql);
    if(sql.startsWith('SELECT job.agency_id'))return{rows:[{agency_id:agencyId,id:jobId}]};
    if(sql.startsWith('DELETE FROM claim_export_jobs'))return{rowCount:1};
    if(sql.startsWith('INSERT INTO audit_events'))throw new Error('synthetic audit failure');
    return{rows:[]};
  },release(){}};}};
  await assert.rejects(()=>purgeExpiredClaimExportJobs({database,retentionMs:day}),/synthetic audit failure/);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.includes('COMMIT'));
});

test('claim export job purge destroys its pooled client when rollback fails',async()=>{
  const calls=[];
  const database={async connect(){return{async query(sql){calls.push(sql);if(sql.startsWith('SELECT job.agency_id'))throw new Error('synthetic selection failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){calls.push(destroy?'DESTROY':'RELEASE')}}}};
  await assert.rejects(()=>purgeExpiredClaimExportJobs({database,retentionMs:day}),/synthetic selection failure/);
  assert.equal(calls.at(-1),'DESTROY');
});
