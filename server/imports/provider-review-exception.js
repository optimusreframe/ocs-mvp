import {randomUUID} from 'node:crypto';

const version={type:'integer',minimum:1,maximum:2147483647};
const ordinal={type:'integer',minimum:1,maximum:100};
const classification={type:'string',enum:['invalid','conflict']};
const commandFields={snapshotGeneration:version,checkpointVersion:version,mappingVersion:version,classification};
export function providerExceptionSchemas(object,uuid) {
  const nullable=value=>({anyOf:[value,{type:'null'}]});
  const receiptFields={proposalId:uuid,rowNumber:ordinal,state:{type:'string',enum:['unrecorded','recorded']},
    classification:nullable(classification),snapshotGeneration:nullable(version),checkpointVersion:nullable(version),mappingVersion:nullable(version),
    recordedBy:nullable(uuid),recordedAt:nullable({type:'string',format:'date-time'})};
  const receipt=object(receiptFields,Object.keys(receiptFields));
  return {command:object(commandFields,Object.keys(commandFields)),receipt,
    page:object({proposalId:uuid,items:{type:'array',maxItems:100,items:receipt}},['proposalId','items']),
    rowParams:object({proposalId:uuid,rowNumber:ordinal},['proposalId','rowNumber'])};
}

// Used with a tenant-scoped provider proposal aliased as p. Include incomplete Mortgage metadata.
export const providerProposalHasMortgageSql=`EXISTS (
      SELECT 1 FROM jsonb_array_elements(p.items) row
      WHERE coalesce(nullif(row->>'mortgageLenderName',''),nullif(row->>'mortgageLoanStatus',''),
        nullif(row->>'mortgageEscrowStatus',''),nullif(row->>'mortgageLastVerifiedOn','')) IS NOT NULL
    )`;

const projection=`proposal_id AS "proposalId",row_number AS "rowNumber",'recorded'::text AS state,classification,
  snapshot_generation AS "snapshotGeneration",checkpoint_version AS "checkpointVersion",mapping_version AS "mappingVersion",
  recorded_by AS "recordedBy",recorded_at AS "recordedAt"`;
const lock=(db,key)=>db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);

export async function providerReviewException(db,{request,command,mortgageVisible,runPreview,fail,onCreated}) {
  const {actor}=request,proposalId=request.params.proposalId.toLowerCase(),rowNumber=request.params.rowNumber??null;
  const scope=[actor.agencyId,proposalId];
  // Both conversion entry points use this proposal lock; no first admission can land after conversion.
  if(command)await lock(db,actor.agencyId+':provider-import-review:'+proposalId);
  const proposal=(await db.query(`SELECT p.item_count AS "itemCount",p.snapshot_generation AS "snapshotGeneration",
    p.checkpoint_version AS "checkpointVersion",CASE WHEN $3::boolean AND NOT $4::boolean THEN false ELSE ${providerProposalHasMortgageSql} END AS "hasMortgage"
    FROM public.provider_import_review_proposals p WHERE p.agency_id=$1 AND p.id=$2 AND p.source='ClaimWizard'`,
    [...scope,mortgageVisible,Boolean(command)])).rows[0];
  if(!proposal||rowNumber!==null&&rowNumber>proposal.itemCount)throw fail(404,'The provider proposal or ordinal was not found.');
  const forbidden=()=>fail(403,'Mortgage visibility is required for this review.');
  if(proposal.hasMortgage&&!mortgageVisible)throw forbidden();
  const saved=await db.query(`SELECT ${projection},has_mortgage AS "hasMortgage" FROM public.provider_import_review_exceptions
    WHERE agency_id=$1 AND proposal_id=$2 AND ($3::integer IS NULL OR row_number=$3) ORDER BY row_number`,[...scope,rowNumber]);
  const items=saved.rows.map(({hasMortgage,...receipt})=>{
    if(hasMortgage&&!mortgageVisible)throw forbidden();
    return receipt;
  });
  if(rowNumber===null)return {proposalId,items};
  if(items.length){
    if(command&&Object.keys(commandFields).some(key=>command[key]!==items[0][key]))throw fail(409,'This ordinal already has a different recorded review.');
    return items[0];
  }
  if(!command)return {proposalId,rowNumber,state:'unrecorded',classification:null,snapshotGeneration:null,checkpointVersion:null,
    mappingVersion:null,recordedBy:null,recordedAt:null};

  const converted=await db.query('SELECT 1 FROM public.provider_import_review_conversions WHERE agency_id=$1 AND proposal_id=$2',scope);
  if(converted.rowCount)throw fail(409,'This proposal already has a linked batch.');
  const source=(await db.query('SELECT status,checkpoint_version,snapshot_generation FROM public.app_lock_claimwizard_conversion_generation()')).rows[0];
  if(source?.status!=='ready'||source.snapshot_generation!==command.snapshotGeneration||source.checkpoint_version<command.checkpointVersion
    ||proposal.snapshotGeneration!==command.snapshotGeneration||proposal.checkpointVersion!==command.checkpointVersion)
    throw fail(412,'The reviewed source snapshot changed.');
  const {rows:[{items:rows}]}=await db.query('SELECT items FROM public.provider_import_review_proposals WHERE agency_id=$1 AND id=$2',scope);
  if(!Array.isArray(rows)||!rows.length||rows.length>100||rows.length!==proposal.itemCount)throw fail(409,'The proposal evidence is inconsistent.');
  for(const id of [...new Set(rows.map(row=>row.sourceRecordId).filter(Boolean))].sort())
    await lock(db,actor.agencyId+':import-source:ClaimWizard:'+id);
  await lock(db,'ocs-provider-import-mapping:'+actor.agencyId+':ClaimWizard');
  const mapping=(await db.query("SELECT version FROM public.provider_import_field_mappings WHERE agency_id=$1 AND source='ClaimWizard'",[actor.agencyId])).rows[0];
  if((mapping?.version??1)!==command.mappingVersion||rows.some(row=>(row.mappingVersion??1)!==command.mappingVersion))
    throw fail(412,'The reviewed mapping version changed.');
  const preview=await runPreview(db,request,'ClaimWizard',rows);
  if(preview.mappingVersion!==command.mappingVersion)throw fail(412,'The reviewed mapping version changed.');
  const row=preview.rows[rowNumber-1];
  if(preview.rows.length!==rows.length||row?.rowNumber!==rowNumber||row.status!==command.classification)
    throw fail(409,'The ordinal does not have the reviewed exception classification.');
  const id=randomUUID();
  const inserted=await db.query(`INSERT INTO public.provider_import_review_exceptions
    (id,agency_id,proposal_id,row_number,classification,snapshot_generation,checkpoint_version,mapping_version,has_mortgage,recorded_by,recorded_membership_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${projection}`,[id,...scope,rowNumber,row.status,command.snapshotGeneration,
    command.checkpointVersion,command.mappingVersion,proposal.hasMortgage,actor.id,actor.membershipId]);
  await onCreated(id);
  return inserted.rows[0];
}
