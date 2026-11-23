import assert from 'node:assert/strict';
import test from 'node:test';
import { getAiModelProposal } from '../../packages/ocs-domain/src/ai-model-catalog.js';
import { transitionAiModelApproval } from '../../packages/ocs-domain/src/ai-model-approval.js';
import { createPolicyExtractionAiUsageLedger } from './policy-extraction-ai-usage-ledger.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const workerActorId='41111111-1111-4111-8111-111111111111';
const jobId='21111111-1111-4111-8111-111111111111';
const leaseToken='31111111-1111-4111-8111-111111111111';
const reservationId='51111111-1111-4111-8111-111111111111';
const pricing={provider:'anthropic',model:'demo-balanced',rateCardVersion:'synthetic-rate-v1',currency:'USD',ratesPerMillionMicros:{input:50_000,cachedInput:5_000,cacheWrite:62_500,output:250_000}};
const tokenCaps={maxInputTokens:100,maxOutputTokens:20};
const lease={agency_id:agencyId,id:jobId,attempts:1,lease_token:leaseToken,lease_actor_id:workerActorId};

function database({failAt='',failRollback=false}={}){
  const statements=[];
  const client={async query(sql,parameters=[]){statements.push({sql,parameters});if(sql==='ROLLBACK'&&failRollback)throw new Error('synthetic rollback failure');if(sql===failAt)throw new Error('synthetic usage query failure');
    if(sql.includes('app_reserve_policy_extraction_ai_usage'))return{rows:[{reservation_id:reservationId,allowed:true,reason:null,duplicate:false}]};
    if(sql.includes('app_mark_policy_extraction_ai_usage_started'))return{rows:[{reservation_id:reservationId,provider_started_at:'2026-11-01T00:00:00.000Z',duplicate:false}]};
    if(sql.includes('app_settle_ai_usage'))return{rows:[{reservation_id:reservationId,status:'settled',actual_cost_micros:'31',overrun_micros:'0',duplicate:false}]};
    if(sql.includes('app_release_ai_usage'))return{rows:[{reservation_id:reservationId,status:'released',duplicate:false}]};
    if(sql.includes('app_reap_unstarted_policy_ai_usage'))return{rows:[{released_count:2,started_reconciliation_count:1}]};
    return{rows:[]};
  },release(destroy=false){statements.push({sql:destroy?'DESTROY':'RELEASE',parameters:[]})}};
  return{statements,pool:{async connect(){return client;}}};
}

test('worker usage ledger sets tenant identity and calls reserve, settle, and release through the worker role',async()=>{
  const {statements,pool}=database();
  const ledger=createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros:500_000,tokenCaps});
  const reserved=await ledger.reserve({lease,provider:{provider:'anthropic',model:pricing.model}});
  assert.deepEqual(reserved,{allowed:true,reason:null,reservationId,duplicate:false});
  assert.deepEqual(await ledger.markStarted({lease,reservationId}),{providerStartedAt:'2026-11-01T00:00:00.000Z',duplicate:false});
  const settled=await ledger.settle({lease,reservationId,usage:{inputTokens:100,cachedInputTokens:20,cacheWriteTokens:3,outputTokens:40}});
  assert.deepEqual(settled,{status:'settled',actualCostMicros:'31',overrunMicros:'0',duplicate:false});
  const unstartedLease={...lease,lease_token:'71111111-1111-4111-8111-111111111111'};
  const unstartedReservation=await ledger.reserve({lease:unstartedLease,provider:{provider:'anthropic',model:pricing.model}});
  assert.deepEqual(await ledger.release({lease:unstartedLease,reservationId:unstartedReservation.reservationId,reason:'provider_unavailable'}),{status:'released',duplicate:false});
  assert.deepEqual(await ledger.reapUnstarted({olderThanSeconds:60,limit:10}),{releasedCount:2,startedReconciliationCount:1});
  assert.equal(statements.filter(({sql})=>sql==='SET LOCAL ROLE ocs_policy_worker').length,6);
  assert.equal(statements.filter(({sql})=>sql.includes("set_config('ocs.agency_id'")).length,6);
  const reservationCall=statements.find(({sql})=>sql.includes('app_reserve_policy_extraction_ai_usage'));
  assert.equal(reservationCall.parameters[0],agencyId);
  assert.equal(reservationCall.parameters[1],jobId);
  assert.equal(reservationCall.parameters[2],1);
  assert.equal(reservationCall.parameters[3],leaseToken);
  assert.equal(Buffer.isBuffer(reservationCall.parameters[4]),true);
  assert.equal(reservationCall.parameters[4].length,32);
  assert.equal(JSON.stringify(reservationCall.parameters[8]).includes(leaseToken),false,'raw lease token is not persisted in the pricing snapshot');
  assert.equal(reservationCall.parameters[9],500_000);
  const settlementCall=statements.find(({sql})=>sql.includes('app_settle_ai_usage'));
  assert.deepEqual(settlementCall.parameters.slice(2),[100,20,3,40]);
});

test('worker usage ledger rejects a foreign lease, mismatched provider, unsafe usage, and unsupported release reason',async()=>{
  const {pool}=database();
  const ledger=createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros:500_000,tokenCaps});
  await assert.rejects(ledger.reserve({lease:{...lease,agency_id:'61111111-1111-4111-8111-111111111111'},provider:{provider:'anthropic',model:pricing.model}}),/tenant-bound/);
  await assert.rejects(ledger.reserve({lease,provider:{provider:'openai',model:pricing.model}}),/does not match/);
  await assert.rejects(ledger.reserve({lease,provider:{provider:'anthropic',model:'claude-haiku-5-5'}}),/provider and model/);
  await assert.rejects(ledger.settle({lease,reservationId,usage:{inputTokens:-1}}),/bounded non-negative integer/);
  await assert.rejects(ledger.release({lease,reservationId,reason:'delete_all'}),/supported reason/);
});

test('worker usage ledger rejects pricing that the SQL ledger cannot persist before a job is leased',()=>{
  const {pool}=database();
  for(const invalidPricing of [
    {...pricing,model:'provider-model-v2'},
    {...pricing,model:'claude-haiku-5-5',rateCardVersion:'anthropic-claude-haiku-5-5-2026-11-04',ratesPerMillionMicros:{input:100_000,cachedInput:10_000,cacheWrite:200_000,output:500_000}},
    {...pricing,rateCardVersion:'provider/rate-card-v2'},
    {...pricing,ratesPerMillionMicros:{...pricing.ratesPerMillionMicros,output:1_000_000_000}},
  ]){
    assert.throws(()=>createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing:invalidPricing,reservationCostMicros:500_000,tokenCaps}),/database ledger contract/);
  }
});

test('worker usage ledger rejects missing or underfunded token caps before opening a database connection',()=>{
  let connects=0;
  const pool={async connect(){connects++;throw new Error('must not connect');}};
  assert.throws(()=>createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros:500_000}),/explicit input and output token caps/);
  assert.throws(()=>createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros:1,tokenCaps}),/below its configured worst-case token cost/);
  assert.throws(()=>createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros:500_000,tokenCaps:{maxInputTokens:1_000_000_001,maxOutputTokens:20}}),/caps and pricing are required/);
  assert.equal(connects,0);
});

test('commercial model pricing must match the current agency approval, caps, and maximum reservation',()=>{
  const actorId='82111111-1111-4111-8111-111111111111';
  const now=new Date('2026-11-04T12:00:00.000Z');
  const proposed=transitionAiModelApproval(null,{action:'propose',provider:'anthropic',model:'claude-haiku-5-5'},{actorId,monthlyBudget:100,now});
  const modelApproval=transitionAiModelApproval(proposed,{action:'approve'},{actorId,monthlyBudget:100,now});
  const pricing=getAiModelProposal('anthropic','claude-haiku-5-5');
  const commercialCaps={maxInputTokens:pricing.maxInputTokens,maxOutputTokens:pricing.maxOutputTokens};
  const {pool,statements}=database();
  const ledger=createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,tokenCaps:commercialCaps,
    reservationCostMicros:modelApproval.maxRequestCostMicros,modelApproval,monthlyBudget:100});
  assert.equal(ledger.model,'claude-haiku-5-5');
  assert.deepEqual(statements,[],'constructing a pricing binding does not connect to PostgreSQL or a provider');

  let connects=0;const unopenedPool={async connect(){connects++;throw new Error('must not connect');}};
  const rejectsBeforeConnect=(options)=>assert.throws(()=>createPolicyExtractionAiUsageLedger({
    pool:unopenedPool,agencyId,workerActorId,pricing,tokenCaps:commercialCaps,
    reservationCostMicros:modelApproval.maxRequestCostMicros,modelApproval,monthlyBudget:100,...options,
  }),/approved current agency model binding/);
  rejectsBeforeConnect({pricing:{...pricing,ratesPerMillionMicros:{...pricing.ratesPerMillionMicros,input:pricing.ratesPerMillionMicros.input+1}}});
  rejectsBeforeConnect({tokenCaps:{...commercialCaps,maxInputTokens:commercialCaps.maxInputTokens-1}});
  rejectsBeforeConnect({reservationCostMicros:modelApproval.maxRequestCostMicros-1});
  assert.equal(connects,0);
});

test('AI usage ledger destroys its pooled client if a failed rollback leaves transaction state uncertain',async()=>{
  const target='SELECT * FROM app_reserve_policy_extraction_ai_usage($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)';
  const {pool,statements}=database({failAt:target,failRollback:true});
  const ledger=createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros:500_000,tokenCaps});
  await assert.rejects(ledger.reserve({lease,provider:{provider:'anthropic',model:pricing.model}}),error=>error.code==='AI_USAGE_LEDGER_FAILED');
  assert.deepEqual(statements.slice(-2).map(item=>item.sql),['ROLLBACK','DESTROY']);
});
