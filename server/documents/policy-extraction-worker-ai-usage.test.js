import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import test from 'node:test';
import { createPolicyExtractionProvider } from './policy-extraction-provider.js';
import { createPolicyExtractionWorker } from './policy-extraction-worker-core.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const actorId='41111111-1111-4111-8111-111111111111';
const jobId='21111111-1111-4111-8111-111111111111';
const token='31111111-1111-4111-8111-111111111111';
const bytes=Buffer.from('synthetic, private policy bytes');
const digest=createHash('sha256').update(bytes).digest('hex');
const candidates={policy:{carrierName:{value:'Synthetic Carrier',confidence:0.9,sourcePage:1}}};
const usage={inputTokens:100,cachedInputTokens:0,cacheWriteTokens:0,outputTokens:20};

function setup({reservation={allowed:true,reservationId:'51111111-1111-4111-8111-111111111111'},providerResult={candidates,usage},providerFailure=false,providerNeverResolves=false,onReserve=()=>{},onMarkStarted=()=>{},onProvider=()=>{},leaseSeconds=300,providerTimeoutMs=45_000,providerModel='synthetic-model'}={}){
  const events=[];const statements=[];let providerBytes=null;
  const lease={agency_id:agencyId,id:jobId,attempts:1,lease_token:token,lease_actor_id:actorId};
  const client={async query(sql,parameters=[]){statements.push(sql);
    if(sql.includes('app_lease_policy_extraction_job'))return{rows:[lease]};
    if(sql.includes('app_read_leased_policy_extraction_source'))return{rows:[{agency_id:agencyId,job_id:jobId,client_id:randomUUID(),document_id:randomUUID(),document_type:'policy_source',classification:'internal',visibility:'internal',document_status:'available_internal',scan_status:'clean',media_type:'application/pdf',byte_size:bytes.length,source_content_sha256:digest,storage_key:'synthetic/policy.pdf'}]};
    if(sql.includes('app_finish_policy_extraction_job_fenced')){events.push('finish');const failure=parameters[3];return{rows:[{id:jobId,status:failure==='provider_unavailable'?'queued':failure?'failed':'succeeded',draft_id:failure?null:randomUUID(),attempts:1}]};}
    return{rows:[]};
  },release(){}};
  const pool={async connect(){return client;}};
  const storage={kind:'synthetic-private-storage',async read(){return Buffer.from(bytes);},async write(){},async remove(){}};
  const usageLedger={
    async reapUnstarted(){events.push('reap');return{releasedCount:0,startedReconciliationCount:0};},
    async reserve(input){events.push('reserve');onReserve(input);return reservation;},
    async markStarted(){events.push('mark_started');onMarkStarted();return{providerStartedAt:new Date().toISOString()};},
    async settle(input){events.push('settle');assert.deepEqual(input.usage,usage);return{status:'settled'};},
    async release(input){events.push(`release:${input.reason}`);return{status:'released'};},
  };
  const provider=createPolicyExtractionProvider({provider:'anthropic',model:providerModel,version:'synthetic-v1',timeoutMs:providerTimeoutMs,extract:async(input)=>{
    providerBytes=input.bytes;events.push('provider');onProvider();if(providerFailure)throw new Error('synthetic provider outage');if(providerNeverResolves)return new Promise(()=>{});return providerResult;
  }});
  const worker=createPolicyExtractionWorker({pool,privateStorageAdapter:storage,agencyId,workerActorId:actorId,provider,usageLedger,leaseSeconds});
  return{worker,events,statements,lease,get providerBytes(){return providerBytes;}};
}

test('policy worker reserves before provider use, settles verified usage, then persists the human-review draft',async()=>{
  const{worker,events,statements}=setup();
  const result=await worker.processOne();
  assert.deepEqual(events,['reap','reserve','mark_started','provider','settle','finish']);
  assert.equal(result.status,'succeeded');
  assert.ok(statements.some(sql=>sql.includes('app_finish_policy_extraction_job_fenced')));
});

test('policy worker observation excludes job and draft identifiers from its result callback',async()=>{
  const controller=new AbortController();const{worker}=setup();let observation;
  const result=await worker.run({signal:controller.signal,onResult(event){observation=event;controller.abort();}});
  assert.deepEqual(result,{status:'stopped',processed:1});
  assert.deepEqual(observation,{eventType:'policy.extraction',status:'succeeded'});
  assert.deepEqual(Object.keys(observation).sort(),['eventType','status']);
  assert.equal(Object.isFrozen(observation),true);
  assert.equal(JSON.stringify(observation).includes(jobId),false);
});

test('policy extraction observer failures do not repeat a completed provider operation',async()=>{
  const controller=new AbortController();const context=setup();let observations=0;
  const result=await context.worker.run({signal:controller.signal,onResult:async()=>{observations++;controller.abort();throw new Error('synthetic observer failure');}});
  assert.deepEqual(result,{status:'stopped',processed:1});
  assert.equal(observations,1);
  assert.equal(context.events.filter(event=>event==='provider').length,1);
  assert.equal(context.events.filter(event=>event==='finish').length,1);
});

test('policy worker refuses an over-budget reservation without calling the provider',async()=>{
  const{worker,events}=setup({reservation:{allowed:false,reason:'budget_exceeded',reservationId:null}});
  const result=await worker.processOne();
  assert.deepEqual(events,['reap','reserve','finish']);
  assert.equal(result.status,'failed');
});

test('uncertain provider failure leaves its reservation open for bounded reconciliation',async()=>{
  const{worker,events}=setup({providerFailure:true});
  const result=await worker.processOne();
  assert.deepEqual(events,['reap','reserve','mark_started','provider','finish']);
  assert.equal(result.status,'queued');
});

test('provider timeout retries the job while retaining the started reservation for reconciliation',async()=>{
  const context=setup({providerTimeoutMs:100,providerNeverResolves:true,leaseSeconds:60});
  const result=await context.worker.processOne();
  assert.equal(result.status,'queued');
  assert.deepEqual(context.events,['reap','reserve','mark_started','provider','finish']);
  assert.ok(context.statements.some(sql=>sql.includes('app_finish_policy_extraction_job_fenced')));
  assert.ok(context.providerBytes.every(byte=>byte===0),'timed-out provider input bytes are zeroed');
});

test('provider result without billable usage is rejected and its reservation remains held',async()=>{
  const{worker,events}=setup({providerResult:{candidates}});
  const result=await worker.processOne();
  assert.deepEqual(events,['reap','reserve','mark_started','provider','finish']);
  assert.equal(result.status,'failed');
});

test('provider adapter is never called when the fenced provider-start transition fails',async()=>{
  const{worker,events}=setup({onMarkStarted:()=>{throw new Error('synthetic stale lease');}});
  const result=await worker.processOne();
  assert.equal(result.status,'failed');
  assert.deepEqual(events,['reap','reserve','mark_started','release:worker_interrupted','finish']);
  assert.equal(events.includes('provider'),false);
});

test('shutdown immediately after reserve releases only before provider invocation',async()=>{
  const controller=new AbortController();
  const{worker,events}=setup({onReserve:()=>controller.abort()});
  assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});
  assert.deepEqual(events,['reap','reserve','release:worker_interrupted']);
});

test('enabled policy worker construction fails closed without an AI usage ledger',()=>{
  const provider=createPolicyExtractionProvider({provider:'anthropic',model:'synthetic-model',version:'synthetic-v1',extract:async()=>({candidates,usage})});
  assert.throws(()=>createPolicyExtractionWorker({pool:{connect:async()=>({query:async()=>({rows:[]})})},privateStorageAdapter:{kind:'synthetic',read:async()=>bytes,write:async()=>{},remove:async()=>{}},agencyId,workerActorId:actorId,provider}),/requires a tenant-bound AI usage ledger/);
});

test('enabled worker lease outlasts the provider timeout by a bounded safety margin',()=>{
  assert.throws(()=>setup({leaseSeconds:59}),/timeout plus a safety margin/);
  assert.doesNotThrow(()=>setup({leaseSeconds:60}));
});

test('agency approval alone cannot start a model whose source catalog has not passed the execution gate',()=>{
  assert.throws(()=>setup({providerModel:'claude-haiku-5-5'}),/not approved for execution/);
});
