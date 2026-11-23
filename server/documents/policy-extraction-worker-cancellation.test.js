import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createPolicyExtractionProvider } from './policy-extraction-provider.js';
import { createPolicyExtractionWorker } from './policy-extraction-worker-core.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const jobId = '21111111-1111-4111-8111-111111111111';
const token = '31111111-1111-4111-8111-111111111111';
const actorId = '41111111-1111-4111-8111-111111111111';
const documentId = '51111111-1111-4111-8111-111111111111';
const bytes = Buffer.from('synthetic policy source');
const digest = createHash('sha256').update(bytes).digest('hex');

test('policy extraction shutdown rolls back an acquired lease before source or provider work',async()=>{
  const statements=[];const controller=new AbortController();
  const client={async query(sql){statements.push(sql);if(sql.includes('app_lease_policy_extraction_job')){controller.abort();return{rows:[{agency_id:agencyId,id:jobId,attempts:1,lease_token:token,lease_actor_id:actorId}]};}if(sql.includes('app_read_leased_policy_extraction_source'))throw new Error('source read must not start');return{rows:[]};},release(){}};
  const usageLedger={reapUnstarted:async()=>({}),reserve:async()=>{throw new Error('reservation must not start');},markStarted:async()=>({}),settle:async()=>({}),release:async()=>({}),};
  const provider={enabled:true,timeoutMs:1000};
  const worker=createPolicyExtractionWorker({pool:{async connect(){return client}},privateStorageAdapter:{kind:'synthetic-private-store',async read(){return Buffer.from(bytes)},async write(){},async remove(){}},agencyId,workerActorId:actorId,provider,usageLedger});
  assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});
  assert.equal(statements.includes('COMMIT'),false);assert.equal(statements.includes('ROLLBACK'),true);assert.equal(statements.some(sql=>sql.includes('app_read_leased_policy_extraction_source')),false);
});

test('policy extraction shutdown preserves a started reservation for reconciliation when the provider result races cancellation', async () => {
  const statements = [];
  const ledgerEvents = [];
  let reservationStatus='reserved';
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('app_lease_policy_extraction_job')) return { rows: [{ agency_id: agencyId, id: jobId, attempts:1, lease_token: token, lease_actor_id: actorId }] };
      if (sql.includes('app_read_leased_policy_extraction_source')) return { rows: [{
        agency_id: agencyId, job_id: jobId, client_id: '61111111-1111-4111-8111-111111111111', document_id: documentId,
        document_type: 'policy_source', classification: 'internal', visibility: 'internal', document_status: 'available_internal',
        scan_status: 'clean', media_type: 'application/pdf', byte_size: bytes.length, source_content_sha256: digest,
        storage_key: 'synthetic/policy.quarantine',
      }] };
      if (sql.includes('app_finish_policy_extraction_job_fenced')) throw new Error('shutdown must leave the lease unfinished');
      return { rows: [] };
    },
    release() {},
  };
  const pool = { async connect() { return client; } };
  const storage = { kind: 'synthetic-private-store', async write() {}, async read() { return Buffer.from(bytes); }, async remove() {} };
  const controller = new AbortController();
  const provider = createPolicyExtractionProvider({
    provider: 'openai', model: 'synthetic-model', version: 'synthetic-v1',
    extract: async () => {
      ledgerEvents.push('provider');
      controller.abort();
      return {
        candidates: { policy: { carrierName: { value: 'Synthetic Carrier', confidence: 0.9, sourcePage: 1 } } },
        usage: { inputTokens: 100, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 20 },
      };
    },
  });
  const usageLedger={
    reapUnstarted:async()=>({releasedCount:0,startedReconciliationCount:0}),
    reserve:async()=>{ledgerEvents.push('reserve');return{allowed:true,reservationId:'61111111-1111-4111-8111-111111111111'};},
    markStarted:async()=>{ledgerEvents.push('mark-started');return{providerStartedAt:new Date().toISOString()};},
    settle:async({usage})=>{ledgerEvents.push('settle');assert.deepEqual(usage,{inputTokens:100,cachedInputTokens:0,cacheWriteTokens:0,outputTokens:20});reservationStatus='settled';return{status:'settled'};},
    release:async()=>{ledgerEvents.push('release');reservationStatus='released';return{status:'released'};},
  };
  const worker = createPolicyExtractionWorker({ pool, privateStorageAdapter: storage, agencyId, workerActorId: actorId, provider, usageLedger });

  assert.deepEqual(await worker.processOne({ signal: controller.signal }), { status: 'interrupted' });
  assert.deepEqual(ledgerEvents,['reserve','mark-started','provider'],'the interrupted provider result is ambiguous, so the started reservation is neither settled nor released');
  assert.equal(reservationStatus,'reserved','the provider-started amount remains committed for the Admin reconciliation queue');
  assert.equal(statements.some((sql) => sql.includes('app_finish_policy_extraction_job_fenced')), false);
  assert.equal(bytes.toString(), 'synthetic policy source');
});

test('policy extraction lease worker destroys a pooled client when rollback cannot be confirmed',async()=>{
  const statements=[];const client={async query(sql){statements.push(sql);if(sql==='SELECT * FROM app_lease_policy_extraction_job($1,$2,$3)')throw new Error('synthetic lease failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){statements.push(destroy?'DESTROY':'RELEASE')}};
  const usageLedger={reapUnstarted:async()=>({releasedCount:0,startedReconciliationCount:0}),reserve:async()=>({allowed:true}),markStarted:async()=>({providerStartedAt:new Date().toISOString()}),settle:async()=>({}),release:async()=>({})};
  const worker=createPolicyExtractionWorker({pool:{async connect(){return client}},privateStorageAdapter:{kind:'synthetic-private-store',async read(){return Buffer.from(bytes)},async write(){},async remove(){}},agencyId,workerActorId:actorId,provider:{enabled:true,timeoutMs:1000},usageLedger});
  await assert.rejects(worker.processOne(),error=>error.code==='POLICY_WORKER_LEASE_FAILED');
  assert.deepEqual(statements.slice(-2),['ROLLBACK','DESTROY']);
});
