const statuses=['new_candidate','existing_match','conflict','invalid','already_imported'];
const batchStates=['draft','pending','applied','rejected','cancelled','reversed'];
const count=value=>Number.isInteger(value) && value>=1 && value<=100;

export function providerReconciliationSchema(object,uuid) {
  const bounded={type:'integer',minimum:1,maximum:100};
  const row=object({rowNumber:bounded,status:{type:'string',enum:statuses},included:{type:'boolean'}},['rowNumber','status','included']);
  const fields={proposalId:uuid,batchId:uuid,source:{type:'string',const:'ClaimWizard'},batchStatus:{type:'string',enum:batchStates},
    batchVersion:{type:'integer',minimum:1},evidence:{type:'string',enum:['captured','counts_only']},
    proposalItemCount:bounded,includedCount:bounded,omittedCount:{type:'integer',minimum:0,maximum:99},rows:{type:'array',maxItems:100,items:row}};
  return object(fields,Object.keys(fields));
}

export function captureProviderConversionRows(previewRows,decisions) {
  const selected=new Set(decisions.map(row=>row.rowNumber));
  return previewRows.map(({rowNumber,status})=>({rowNumber,status,included:selected.has(rowNumber)}));
}

// A single snapshot binds both references to the same conversion; no candidate, staged
// payload, source identifier, current claim or personal identity is needed for this read.
export async function readProviderReconciliation(db,{agencyId,proposalId,batchId,mortgageVisible,fail}) {
  const {rows:[record]}=await db.query(`SELECT p.id AS "proposalId",c.batch_id AS "batchId",p.item_count AS "proposalItemCount",
    b.status AS "batchStatus",b.version AS "batchVersion",b.item_count AS "includedCount",
    b.source AS "batchSource",b.source_mode AS "batchMode",p.snapshot_generation AS generation,p.checkpoint_version AS checkpoint,
    s.snapshot_generation AS "currentGeneration",s.checkpoint_version AS "currentCheckpoint",
    c.reviewed_snapshot_generation AS "reviewGeneration",c.reviewed_checkpoint_version AS "reviewCheckpoint",
    c.reviewed_item_count AS "reviewCount",c.reviewed_rows IS NOT NULL AS captured,c.reviewed_has_mortgage AS "hasMortgage",
    CASE WHEN $4::boolean OR c.reviewed_has_mortgage IS FALSE THEN c.reviewed_rows END AS rows
    FROM public.provider_import_review_conversions c
    JOIN public.provider_import_review_proposals p ON p.agency_id=c.agency_id AND p.id=c.proposal_id
    LEFT JOIN public.import_batches b ON b.agency_id=c.agency_id AND b.id=c.batch_id
    LEFT JOIN public.provider_import_source_status s ON s.agency_id=p.agency_id AND s.source=p.source
    WHERE c.agency_id=$1 AND c.proposal_id=$2 AND c.batch_id=$3 AND p.source='ClaimWizard'`,
    [agencyId,proposalId,batchId,mortgageVisible]);
  if(!record)throw fail(404,'The linked provider conversion was not found.');
  const inconsistent=()=>fail(409,'The linked provider conversion is inconsistent.');
  const {batchStatus,batchVersion,proposalItemCount,includedCount,captured}=record;
  if(captured && record.hasMortgage===true && !mortgageVisible)throw fail(403,'Mortgage visibility is required for this reconciliation.');
  if(record.batchSource!=='ClaimWizard' || record.batchMode!=='provider_sync_review' || !batchStates.includes(batchStatus)
    || !Number.isInteger(batchVersion) || batchVersion<1 || !count(proposalItemCount) || !count(includedCount) || includedCount>proposalItemCount
    || !Number.isInteger(record.currentGeneration) || record.generation>record.currentGeneration || record.checkpoint>record.currentCheckpoint
    || (record.reviewCount!==null && (record.reviewCount!==includedCount || record.reviewGeneration!==record.generation || record.reviewCheckpoint!==record.checkpoint)))throw inconsistent();
  const rows=captured?record.rows:[];
  if(captured && (typeof record.hasMortgage!=='boolean' || record.reviewCount!==includedCount || !Array.isArray(rows) || rows.length!==proposalItemCount
    || rows.some((row,i)=>!row || Object.keys(row).length!==3 || row.rowNumber!==i+1 || !statuses.includes(row.status)
      || typeof row.included!=='boolean' || row.included && row.status!=='new_candidate')
    || rows.filter(row=>row.included).length!==includedCount))throw inconsistent();
  return {proposalId:record.proposalId,batchId:record.batchId,source:'ClaimWizard',batchStatus,batchVersion,
    evidence:captured?'captured':'counts_only',proposalItemCount,includedCount,omittedCount:proposalItemCount-includedCount,rows};
}
