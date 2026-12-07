import {randomUUID} from 'node:crypto';
import {readProviderReconciliation} from './provider-proposal-reconciliation.js';
import {appliedOrdinal} from './provider-row-resolution.js';
import {providerProposalHasMortgageSql} from './provider-review-exception.js';

export function providerCorrectionSchema(object,uuid) {
  const version={type:'integer',minimum:1};
  const ordinal={...version,maximum:100};
  const nullable=schema=>({anyOf:[schema,{type:'null'}]});
  const fields={proposalId:uuid,rowNumber:ordinal,state:{type:'string',enum:['pending','corrected']},
    pendingReason:nullable({type:'string',enum:['unusable_source_identity','ambiguous_source_identity','awaiting_verification']}),
    targetProposalId:nullable(uuid),targetBatchId:nullable(uuid),targetRowNumber:nullable(ordinal),targetBatchVersion:nullable(version),
    targetSnapshotGeneration:nullable(version),targetCheckpointVersion:nullable(version),correctedBy:nullable(uuid),
    correctedAt:nullable({type:'string',format:'date-time'})};
  return object(fields,Object.keys(fields));
}

export function providerCorrectionTargetStatusSchema(object,uuid) {
  const version={type:'integer',minimum:1};
  const ordinal={...version,maximum:100};
  const fields={proposalId:uuid,rowNumber:ordinal,targetProposalId:uuid,targetBatchId:uuid,targetRowNumber:ordinal,
    verifiedBatchVersion:version,currentBatchVersion:version,currentBatchStatus:{type:'string',enum:['applied','reversed']}};
  return object(fields,Object.keys(fields));
}

const pending={state:'pending',targetProposalId:null,targetBatchId:null,targetRowNumber:null,targetBatchVersion:null,
  targetSnapshotGeneration:null,targetCheckpointVersion:null,correctedBy:null,correctedAt:null};

const hidden=fail=>fail(403,'Mortgage visibility is required for this correction.');

async function readSavedCorrection(db,{agencyId,origin,mortgageVisible,fail,required=false}) {
  const {proposalId,rowNumber}=origin;
  const row=(await db.query(`SELECT e.has_mortgage AS "originSensitive",
    e.checkpoint_version=p.checkpoint_version AND e.snapshot_generation=p.snapshot_generation AND e.row_number<=p.item_count AS consistent,
    r.target_has_mortgage AS "targetSensitive",r.target_proposal_id AS "targetProposalId",c.batch_id AS "targetBatchId",
    r.target_row_number AS "targetRowNumber",r.target_batch_version AS "targetBatchVersion",r.target_snapshot_generation AS "targetSnapshotGeneration",
    r.target_checkpoint_version AS "targetCheckpointVersion",r.corrected_by AS "correctedBy",r.corrected_at AS "correctedAt",
    (r.target_snapshot_generation,r.target_checkpoint_version)=(c.reviewed_snapshot_generation,c.reviewed_checkpoint_version) AS "reviewMatches"
    FROM public.provider_import_review_exceptions e
    JOIN public.provider_import_review_proposals p ON p.agency_id=e.agency_id AND p.id=e.proposal_id
    LEFT JOIN public.provider_import_exception_corrections r ON r.agency_id=e.agency_id AND r.proposal_id=e.proposal_id AND r.row_number=e.row_number
    LEFT JOIN public.provider_import_review_conversions c ON c.agency_id=r.agency_id AND c.proposal_id=r.target_proposal_id
    WHERE e.agency_id=$1 AND e.proposal_id=$2 AND e.row_number=$3 AND p.source='ClaimWizard'`,[agencyId,proposalId,rowNumber])).rows[0];
  if(required&&!row?.targetProposalId)throw fail(404,'The recorded provider correction was not found.');
  if(!row)throw fail(404,'The recorded provider exception was not found.');
  const {originSensitive,targetSensitive,consistent,reviewMatches,...receipt}=row;
  if(!mortgageVisible&&(originSensitive||targetSensitive))throw hidden(fail);
  if(!consistent)throw fail(409,'The recorded provider exception is inconsistent.');
  if(!receipt.targetProposalId)return null;
  if(!reviewMatches||!receipt.targetBatchId)throw fail(409,'The historical correction evidence is inconsistent.');
  const target=await readProviderReconciliation(db,{agencyId,proposalId:receipt.targetProposalId,batchId:receipt.targetBatchId,mortgageVisible,
    fail:(status,message)=>status===404?fail(409,'The historical correction evidence is inconsistent.'):fail(status,message)});
  if(target.rows[receipt.targetRowNumber-1]?.included!==true)throw fail(409,'The historical correction evidence is inconsistent.');
  return {receipt,target};
}

export async function readProviderCorrectionTargetStatus(db,{actor,origin,mortgageVisible,fail}) {
  const {receipt,target}=await readSavedCorrection(db,{agencyId:actor.agencyId,origin,mortgageVisible,fail,required:true});
  const {targetProposalId,targetBatchId,targetRowNumber,targetBatchVersion:verifiedBatchVersion}=receipt;
  const {batchStatus:currentBatchStatus,batchVersion:currentBatchVersion}=target;
  // Reversal is the only transition after application, and it increments the version exactly once.
  if(!['applied','reversed'].includes(currentBatchStatus)||currentBatchVersion!==verifiedBatchVersion+(currentBatchStatus==='reversed'?1:0))
    throw fail(409,'The current destination lifecycle is inconsistent with the verified batch.');
  return {...origin,targetProposalId,targetBatchId,targetRowNumber,verifiedBatchVersion,currentBatchVersion,currentBatchStatus};
}

export async function providerExceptionCorrection(db,{actor,origin,decision,mortgageVisible,fail,onCreated}) {
  const {agencyId}=actor,{proposalId,rowNumber}=origin;
  const scope=[agencyId,proposalId,rowNumber];
  if(decision)await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[[agencyId,'provider-exception-correction',proposalId,rowNumber].join(':')]);
  const saved=await readSavedCorrection(db,{agencyId,origin,mortgageVisible,fail});
  if(saved){
    const {receipt}=saved;
    if(decision&&(decision.targetProposalId!==receipt.targetProposalId||decision.targetBatchId!==receipt.targetBatchId
      ||decision.targetBatchVersion!==receipt.targetBatchVersion))throw fail(409,'The exception already has a different correction.');
    return {...origin,state:'corrected',pendingReason:null,...receipt};
  }
  // Explain pending origin evidence without serializing a source identifier or a claim field.
  const {rows:[identity]}=await db.query(`WITH source AS (
    SELECT p.items,p.items->($3::int-1)->'sourceRecordId' AS source_identity FROM public.provider_import_review_proposals p
    WHERE p.agency_id=$1 AND p.id=$2
  ) SELECT CASE WHEN jsonb_typeof(source.source_identity) IS DISTINCT FROM 'string'
      OR (source.source_identity #>> '{}') !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' THEN 'unusable_source_identity'
    WHEN (SELECT count(*) FROM jsonb_array_elements(source.items) AS entry(item) WHERE entry.item->>'sourceRecordId'=(source.source_identity #>> '{}'))<>1
      THEN 'ambiguous_source_identity' ELSE 'awaiting_verification' END AS reason FROM source`,scope);
  if(!decision)return {...origin,...pending,pendingReason:identity.reason};
  if(identity.reason!=='awaiting_verification')throw fail(409,'The original exception lacks a unique usable source identity.');

  // The batch row also serializes reversal, so the acknowledged version remains applied through commit.
  await db.query('SELECT id FROM public.import_batches WHERE agency_id=$1 AND id=$2 FOR SHARE',[agencyId,decision.targetBatchId]);
  const target=await readProviderReconciliation(db,{agencyId,proposalId:decision.targetProposalId,batchId:decision.targetBatchId,mortgageVisible,fail});
  const {rows:[policy]}=await db.query(`SELECT c.reviewed_has_mortgage OR ${providerProposalHasMortgageSql} AS sensitive
    FROM public.provider_import_review_conversions c JOIN public.provider_import_review_proposals p ON p.agency_id=c.agency_id AND p.id=c.proposal_id
    WHERE c.agency_id=$1 AND c.proposal_id=$2 AND c.batch_id=$3`,[agencyId,decision.targetProposalId,decision.targetBatchId]);
  if(policy?.sensitive&&!mortgageVisible)throw hidden(fail);
  if(typeof policy?.sensitive!=='boolean'||target.evidence!=='captured'||target.batchStatus!=='applied')throw fail(409,'The destination must be an applied reviewed conversion.');
  if(target.batchVersion!==decision.targetBatchVersion)throw fail(412,'The destination batch version changed.');
  const match=await appliedOrdinal(db,agencyId,origin,decision);
  if(!match||target.rows[match.ordinal-1]?.included!==true)throw fail(409,'The exception lacks a unique included match in the later applied review.');
  const id=randomUUID();
  const {rows:[stamp]}=await db.query(`INSERT INTO public.provider_import_exception_corrections
    (id,agency_id,proposal_id,row_number,target_proposal_id,target_row_number,target_batch_version,target_snapshot_generation,
     target_checkpoint_version,target_has_mortgage,corrected_by,corrected_membership_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING corrected_at AS "correctedAt"`,[id,...scope,
    decision.targetProposalId,match.ordinal,decision.targetBatchVersion,match.generation,match.checkpoint,policy.sensitive,actor.id,actor.membershipId]);
  await onCreated(id);
  return {...origin,state:'corrected',pendingReason:null,...decision,targetRowNumber:match.ordinal,targetSnapshotGeneration:match.generation,
    targetCheckpointVersion:match.checkpoint,correctedBy:actor.id,correctedAt:stamp.correctedAt};
}
