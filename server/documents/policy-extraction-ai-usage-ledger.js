import { createHash } from 'node:crypto';
import { calculateAiUsageCostMicros } from '../../packages/ocs-domain/src/ai-usage.js';
import { assertAiReservationCoversTokenCaps, getAiModelProposal } from '../../packages/ocs-domain/src/ai-model-catalog.js';
import { resolveApprovedAiModelUsageBinding } from '../../packages/ocs-domain/src/ai-model-approval.js';

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const releaseReasons=new Set(['worker_interrupted','provider_unavailable','source_changed','permission_changed','policy_disabled']);
const usageFields=['inputTokens','cachedInputTokens','cacheWriteTokens','outputTokens'];
const supportedModels=new Set(['demo-fast','demo-balanced','demo-advanced']);

function validateLease(lease,agencyId,workerActorId){
  if(!lease||lease.agency_id!==agencyId||lease.lease_actor_id!==workerActorId
    ||![lease.agency_id,lease.id,lease.lease_token,lease.lease_actor_id].every(value=>uuidPattern.test(value??''))
    ||!Number.isInteger(lease.attempts)||lease.attempts<1||lease.attempts>10){
    throw new TypeError('AI usage ledger requires the current tenant-bound policy extraction lease.');
  }
}

function requestDigest(lease,pricing){
  return createHash('sha256').update(['ocs-policy-extraction-ai-usage-v1',lease.agency_id,lease.id,lease.lease_token,pricing.provider,pricing.model,pricing.rateCardVersion].join('\n')).digest();
}

function normalizeUsage(usage,pricing){
  if(!usage||typeof usage!=='object'||Array.isArray(usage)||Object.keys(usage).some(key=>!usageFields.includes(key))){
    throw new TypeError('AI provider usage has an unsupported shape.');
  }
  const normalized=Object.fromEntries(usageFields.map(key=>[key,usage[key]??0]));
  calculateAiUsageCostMicros({usage:normalized,pricing:usagePricing(pricing)});
  return normalized;
}

function usagePricing(pricing){
  return {provider:pricing.provider,model:pricing.model,rateCardVersion:pricing.rateCardVersion,currency:pricing.currency,
    ratesPerMillionMicros:pricing.ratesPerMillionMicros};
}

/** SQL adapter for the policy worker's tenant-bound, idempotent usage ledger. */
export function createPolicyExtractionAiUsageLedger({pool,agencyId,workerActorId,pricing,reservationCostMicros,tokenCaps,modelApproval,monthlyBudget}={}){
  if(!pool||typeof pool.connect!=='function'||!uuidPattern.test(agencyId??'')||!uuidPattern.test(workerActorId??'')){
    throw new TypeError('AI usage ledger requires a database pool and tenant-bound worker identity.');
  }
  // Validate and copy the complete versioned rate snapshot before retaining it in the worker closure.
  const catalogProposal=getAiModelProposal(pricing?.provider,pricing?.model);
  if(catalogProposal&&(!modelApproval||!Number.isInteger(monthlyBudget))){
    throw new TypeError('AI usage pricing does not fit the database ledger contract.');
  }
  calculateAiUsageCostMicros({usage:{inputTokens:1},pricing:usagePricing(pricing)});
  if((!supportedModels.has(pricing.model)&&!catalogProposal)||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(pricing.rateCardVersion)
    ||Object.values(pricing.ratesPerMillionMicros).some(rate=>rate>999_999_999)){
    throw new TypeError('AI usage pricing does not fit the database ledger contract.');
  }
  if(!Number.isSafeInteger(reservationCostMicros)||reservationCostMicros<1||reservationCostMicros>5_000_000_000){
    throw new TypeError('AI usage ledger requires a bounded worst-case reservation.');
  }
  if(!tokenCaps||typeof tokenCaps!=='object'||Array.isArray(tokenCaps)){
    throw new TypeError('AI usage ledger requires explicit input and output token caps.');
  }
  let boundPricing=pricing;
  if(catalogProposal){
    const binding=resolveApprovedAiModelUsageBinding(modelApproval,{monthlyBudget});
    const ratesMatch=Object.keys(binding.ratesPerMillionMicros).every(key=>pricing.ratesPerMillionMicros?.[key]===binding.ratesPerMillionMicros[key])
      &&Object.keys(pricing.ratesPerMillionMicros??{}).length===Object.keys(binding.ratesPerMillionMicros).length;
    if(binding.provider!==pricing.provider||binding.model!==pricing.model||binding.rateCardVersion!==pricing.rateCardVersion
      ||binding.sourceCheckedAt!==pricing.sourceCheckedAt||binding.currency!==pricing.currency||!ratesMatch
      ||tokenCaps.maxInputTokens!==binding.maxInputTokens||tokenCaps.maxOutputTokens!==binding.maxOutputTokens
      ||reservationCostMicros<binding.maxRequestCostMicros){
      throw new TypeError('AI usage pricing, caps, and reservation must match the approved current agency model binding.');
    }
    boundPricing=binding;
  }else if(modelApproval!==undefined){
    throw new TypeError('AI model approval can bind only a current catalog proposal.');
  }
  const rateSnapshot=Object.freeze({...boundPricing,ratesPerMillionMicros:Object.freeze({...boundPricing.ratesPerMillionMicros})});
  assertAiReservationCoversTokenCaps({pricing:rateSnapshot,reservationCostMicros,...tokenCaps});

  async function call(sql,parameters){
    let client;let transactionOpen=false;let discardClient=false;
    try{
      client=await pool.connect();
      transactionOpen=true;await client.query('BEGIN');
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,workerActorId]);
      await client.query('SET LOCAL ROLE ocs_policy_worker');
      const result=await client.query(sql,parameters);
      await client.query('COMMIT');transactionOpen=false;
      return result.rows[0]??null;
    }catch{
      if(transactionOpen){
        try{await client.query('ROLLBACK');}
        catch{discardClient=true;}
      }
      throw Object.assign(new Error('AI usage ledger transition was denied or unavailable.'),{code:'AI_USAGE_LEDGER_FAILED'});
    }finally{client?.release?.(discardClient)}
  }

  return Object.freeze({
    provider:pricing.provider,
    model:pricing.model,
    reserve:async({lease,provider}={})=>{
      validateLease(lease,agencyId,workerActorId);
      if(provider?.provider!==rateSnapshot.provider||provider?.model!==rateSnapshot.model)throw new TypeError('AI usage rate snapshot does not match the configured provider and model.');
      const row=await call('SELECT * FROM app_reserve_policy_extraction_ai_usage($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)',[
        agencyId,lease.id,lease.attempts,lease.lease_token,requestDigest(lease,rateSnapshot),rateSnapshot.provider,rateSnapshot.model,rateSnapshot.rateCardVersion,JSON.stringify(rateSnapshot),reservationCostMicros,
      ]);
      if(!row)throw Object.assign(new Error('AI usage reservation returned no result.'),{code:'AI_USAGE_LEDGER_FAILED'});
      return Object.freeze({allowed:Boolean(row.allowed),reason:row.reason??null,reservationId:row.reservation_id??null,duplicate:Boolean(row.duplicate)});
    },
    markStarted:async({lease,reservationId}={})=>{
      validateLease(lease,agencyId,workerActorId);
      if(!uuidPattern.test(reservationId??''))throw new TypeError('AI usage start requires a reservation identifier.');
      const row=await call('SELECT * FROM app_mark_policy_extraction_ai_usage_started($1,$2,$3,$4,$5)',[
        agencyId,lease.id,lease.attempts,lease.lease_token,reservationId,
      ]);
      if(!row)throw Object.assign(new Error('AI usage provider-start transition returned no result.'),{code:'AI_USAGE_LEDGER_FAILED'});
      return Object.freeze({providerStartedAt:row.provider_started_at,duplicate:Boolean(row.duplicate)});
    },
    settle:async({lease,reservationId,usage}={})=>{
      validateLease(lease,agencyId,workerActorId);
      if(!uuidPattern.test(reservationId??''))throw new TypeError('AI usage settlement requires a reservation identifier.');
      const counts=normalizeUsage(usage,rateSnapshot);
      const row=await call('SELECT * FROM app_settle_ai_usage($1,$2,$3,$4,$5,$6)',[
        agencyId,reservationId,counts.inputTokens,counts.cachedInputTokens,counts.cacheWriteTokens,counts.outputTokens,
      ]);
      if(!row)throw Object.assign(new Error('AI usage settlement returned no result.'),{code:'AI_USAGE_LEDGER_FAILED'});
      return Object.freeze({status:row.status,actualCostMicros:String(row.actual_cost_micros),overrunMicros:String(row.overrun_micros),duplicate:Boolean(row.duplicate)});
    },
    release:async({lease,reservationId,reason}={})=>{
      validateLease(lease,agencyId,workerActorId);
      if(!uuidPattern.test(reservationId??'')||!releaseReasons.has(reason))throw new TypeError('AI usage release requires a supported reason and reservation.');
      const row=await call('SELECT * FROM app_release_ai_usage($1,$2,$3)',[agencyId,reservationId,reason]);
      if(!row)throw Object.assign(new Error('AI usage release returned no result.'),{code:'AI_USAGE_LEDGER_FAILED'});
      return Object.freeze({status:row.status,duplicate:Boolean(row.duplicate)});
    },
    reapUnstarted:async({olderThanSeconds=300,limit=20}={})=>{
      if(!Number.isInteger(olderThanSeconds)||olderThanSeconds<60||olderThanSeconds>86400
        ||!Number.isInteger(limit)||limit<1||limit>100)throw new TypeError('AI usage reconciliation bounds are invalid.');
      const row=await call('SELECT * FROM app_reap_unstarted_policy_ai_usage($1,$2,$3)',[agencyId,olderThanSeconds,limit]);
      if(!row)throw Object.assign(new Error('AI usage reconciliation returned no result.'),{code:'AI_USAGE_LEDGER_FAILED'});
      return Object.freeze({releasedCount:Number(row.released_count),startedReconciliationCount:Number(row.started_reconciliation_count)});
    },
  });
}
