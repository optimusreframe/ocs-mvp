import {randomUUID} from 'node:crypto';
import {readProviderReconciliation} from './provider-proposal-reconciliation.js';

export function providerRowResolutionSchema(object,uuid) {
  const positive={type:'integer',minimum:1};
  const ordinal={...positive,maximum:100};
  const nullable=value=>({anyOf:[value,{type:'null'}]});
  const fields={proposalId:uuid,batchId:uuid,rowNumber:ordinal,state:{type:'string',enum:['unresolved','resolved']},
    targetProposalId:nullable(uuid),targetBatchId:nullable(uuid),targetRowNumber:nullable(ordinal),
    targetBatchVersion:nullable(positive),targetCheckpointVersion:nullable(positive),targetSnapshotGeneration:nullable(positive),
    resolvedBy:nullable(uuid),resolvedAt:nullable({type:'string',format:'date-time'})};
  return object(fields,Object.keys(fields));
}

const unresolved={state:'unresolved',targetProposalId:null,targetBatchId:null,targetRowNumber:null,targetBatchVersion:null,
  targetCheckpointVersion:null,targetSnapshotGeneration:null,resolvedBy:null,resolvedAt:null};

async function historicalReceipt(db,agencyId,proposalId,rowNumber) {
  const {rows}=await db.query(`SELECT r.target_proposal_id AS "targetProposalId",c.batch_id AS "targetBatchId",
    r.target_row_number AS "targetRowNumber",r.target_batch_version AS "targetBatchVersion",
    r.target_checkpoint_version AS "targetCheckpointVersion",r.target_snapshot_generation AS "targetSnapshotGeneration",
    r.resolved_by AS "resolvedBy",r.resolved_at AS "resolvedAt"
    FROM public.provider_import_row_resolutions r
    JOIN public.provider_import_review_conversions c ON c.agency_id=r.agency_id AND c.proposal_id=r.target_proposal_id
    WHERE r.agency_id=$1 AND r.proposal_id=$2 AND r.row_number=$3`,[agencyId,proposalId,rowNumber]);
  return rows[0];
}

// Compare stable identities inside PostgreSQL. Only an unambiguous ordinal with
// its applied source lineage and the reviewed checkpoint are returned to the API.
export async function appliedOrdinal(db,agencyId,origin,target) {
  const {rows}=await db.query(`WITH revisions AS (
    SELECT o.items AS origin_items,t.items AS target_items,
      o.items->($3::int-1)->>'sourceRecordId' AS source_id,
      t.checkpoint_version AS checkpoint,t.snapshot_generation AS generation
    FROM public.provider_import_review_proposals o
    JOIN public.provider_import_review_proposals t ON t.agency_id=o.agency_id AND t.source=o.source
    WHERE o.agency_id=$1 AND o.source='ClaimWizard' AND o.id=$2 AND t.id=$4
      AND (t.snapshot_generation,t.checkpoint_version)>(o.snapshot_generation,o.checkpoint_version)
      AND jsonb_typeof(o.items->($3::int-1)->'sourceRecordId')='string'
  ), matches AS (
    SELECT r.*,entry.ordinality::int AS ordinal,entry.item,count(*) OVER () AS occurrences
    FROM revisions r CROSS JOIN LATERAL jsonb_array_elements(r.target_items) WITH ORDINALITY AS entry(item,ordinality)
    WHERE r.source_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' AND entry.item->>'sourceRecordId'=r.source_id
      AND (SELECT count(*) FROM jsonb_array_elements(r.origin_items) i WHERE i->>'sourceRecordId'=r.source_id)=1
  )
  SELECT m.ordinal,m.checkpoint,m.generation FROM matches m
  WHERE m.occurrences=1 AND jsonb_typeof(m.item->'sourceRecordId')='string'
    AND (SELECT count(*) FROM public.import_source_records l WHERE l.agency_id=$1 AND l.source='ClaimWizard'
      AND l.batch_id=$5 AND l.source_record_id=m.source_id
      AND l.source_version IS NOT DISTINCT FROM nullif(m.item->>'sourceVersion',''))=1`,
    [agencyId,origin.proposalId,origin.rowNumber,target.targetProposalId,target.targetBatchId]);
  return rows[0];
}

export async function providerRowResolution(db,{actor,origin,decision,mortgageVisible,fail,onCreated}) {
  const {agencyId}=actor;
  const readPair=(proposalId,batchId)=>readProviderReconciliation(db,{agencyId,proposalId,batchId,mortgageVisible,fail});
  if(decision)await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
    [[agencyId,'provider-row-resolution',origin.proposalId,origin.rowNumber].join(':')]);
  const original=await readPair(origin.proposalId,origin.batchId);
  if(original.evidence!=='captured'||original.rows[origin.rowNumber-1]?.included!==false)
    throw fail(409,'The requested ordinal lacks captured omission evidence.');

  const saved=await historicalReceipt(db,agencyId,origin.proposalId,origin.rowNumber);
  if(saved){
    const target=await readPair(saved.targetProposalId,saved.targetBatchId);
    if(target.rows[saved.targetRowNumber-1]?.included!==true)throw fail(409,'The resolution evidence is inconsistent.');
    if(decision&&(decision.targetProposalId!==saved.targetProposalId||decision.targetBatchId!==saved.targetBatchId
      ||decision.targetBatchVersion!==saved.targetBatchVersion))throw fail(409,'The ordinal already has a different resolution.');
    return {...origin,state:'resolved',...saved};
  }
  if(!decision)return {...origin,...unresolved};

  // The lifecycle updates this same batch row on reversal. Hold its lock until
  // the resolution and audit entry commit, then preserve that original observation.
  await db.query('SELECT id FROM public.import_batches WHERE agency_id=$1 AND id=$2 FOR SHARE',[agencyId,decision.targetBatchId]);
  const target=await readPair(decision.targetProposalId,decision.targetBatchId);
  if(target.evidence!=='captured'||target.batchStatus!=='applied')throw fail(409,'The destination must be an applied reviewed conversion.');
  if(target.batchVersion!==decision.targetBatchVersion)throw fail(412,'The destination batch version changed.');
  const match=await appliedOrdinal(db,agencyId,origin,decision);
  if(!match||target.rows[match.ordinal-1]?.included!==true)throw fail(409,'No unique included ordinal in a later applied review matches this omission.');
  const id=randomUUID();
  await db.query(`INSERT INTO public.provider_import_row_resolutions(id,agency_id,proposal_id,row_number,target_proposal_id,
    target_row_number,target_batch_version,target_checkpoint_version,target_snapshot_generation,resolved_by,resolved_membership_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[id,agencyId,origin.proposalId,origin.rowNumber,decision.targetProposalId,
    match.ordinal,decision.targetBatchVersion,match.checkpoint,match.generation,actor.id,actor.membershipId]);
  await onCreated(id);
  return {...origin,state:'resolved',...await historicalReceipt(db,agencyId,origin.proposalId,origin.rowNumber)};
}
