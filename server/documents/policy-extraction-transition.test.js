import assert from 'node:assert/strict';
import test from 'node:test';
import { finishLeasedPolicyExtractionJob } from './policy-extraction-transition.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const jobId='21111111-1111-4111-8111-111111111111';
const token='31111111-1111-4111-8111-111111111111';
const actor='41111111-1111-4111-8111-111111111111';
const lease={agency_id:agencyId,id:jobId,lease_token:token,lease_actor_id:actor};

test('policy extraction transition destroys a pooled client when rollback cannot be confirmed',async()=>{
  const calls=[];
  const client={async query(sql){calls.push(sql);if(sql.includes('app_finish_policy_extraction_job_fenced'))throw new Error('synthetic SQL failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){calls.push(destroy?'DESTROY':'RELEASE')}};
  const pool={async connect(){return client}};

  await assert.rejects(finishLeasedPolicyExtractionJob({pool,lease,outcome:{status:'failed',failureCode:'provider_unavailable'}}),error=>error.code==='POLICY_JOB_FINISH_FAILED');

  assert.deepEqual(calls.slice(-2),['ROLLBACK','DESTROY']);
});

test('policy extraction transition rolls back a completed SQL result when runtime aborts before commit',async()=>{
  const controller=new AbortController();const calls=[];
  const client={async query(sql){calls.push(sql);if(sql.includes('app_finish_policy_extraction_job_fenced')){controller.abort();return{rows:[{id:jobId,status:'succeeded'}]};}return{rows:[]}},release(){calls.push('release')}};
  const pool={async connect(){return client}};
  await assert.rejects(finishLeasedPolicyExtractionJob({pool,lease,outcome:{status:'failed',failureCode:'provider_unavailable'},signal:controller.signal}),error=>error.code==='POLICY_JOB_INTERRUPTED');
  assert.ok(calls.includes('ROLLBACK'));assert.equal(calls.includes('COMMIT'),false,'the extraction result and draft stay unpublished after cancellation');
});
