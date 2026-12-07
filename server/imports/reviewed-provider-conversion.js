import {createHash} from 'node:crypto';
import {captureProviderConversionRows} from './provider-proposal-reconciliation.js';
import {readImportBatchCreationIntent,sealImportBatchCreationIntent} from './import-batch-creation-intent.js';

export function reviewedProviderSchemas(object,uuid) {
  const version={type:'integer',minimum:1,maximum:2147483647};
  const bounded={type:'integer',minimum:1,maximum:100};
  const create=object({rowNumber:bounded,clientDecision:{const:'create_new',type:'string'}},['rowNumber','clientDecision']);
  const match=object({rowNumber:bounded,clientDecision:{const:'match_existing',type:'string'},clientId:uuid,clientVersion:version},
    ['rowNumber','clientDecision','clientId','clientVersion']);
  const nullable=schema=>({anyOf:[schema,{type:'null'}]});
  return {
    headers:{type:'object',properties:{'idempotency-key':{type:'string',minLength:16,maxLength:128}},required:['idempotency-key']},
    command:object({checkpointVersion:version,snapshotGeneration:version,mappingVersion:version,
      rows:{type:'array',minItems:1,maxItems:100,items:{oneOf:[create,match]}}},['checkpointVersion','snapshotGeneration','mappingVersion','rows']),
    receipt:object({proposalId:uuid,state:{type:'string',enum:['created','unknown','cancelled']},batchId:nullable(uuid),
      checkpointVersion:nullable(version),snapshotGeneration:nullable(version),mappingVersion:nullable(version),itemCount:nullable(bounded)},
      ['proposalId','state','batchId','checkpointVersion','snapshotGeneration','mappingVersion','itemCount']),
  };
}

const hash=value=>createHash('sha256').update(value).digest();
const lock=(db,name)=>db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[name]);
function receipt(proposalId,record,state=record?'created':'unknown') {
  return {proposalId,state,batchId:record?.batchId??null,checkpointVersion:record?.checkpointVersion??null,
    snapshotGeneration:record?.snapshotGeneration??null,mappingVersion:record?.mappingVersion??null,itemCount:record?.itemCount??null};
}

export function createReviewedProviderConversion({fail,canonical,clientScopeSql,canReadMortgageInScope,runProviderImportPreview,
  ensureProviderRowsUnstaged,createProviderDraft,audit}) {
  return async function reviewedConversion(db,request,action) {
    const write=action==='convert',cancel=action==='cancel';
    const actor=request.actor,proposalId=request.params.proposalId.toLowerCase();
    const keyHash=hash(request.headers['idempotency-key']);
    await lock(db,[actor.agencyId,actor.id,actor.membershipId,'provider-reviewed-convert',keyHash.toString('hex')].join(':'));
    const requestHash=write?hash(canonical({operation:'provider-reviewed-convert',proposalId,body:request.body})):null;
    const prior=(await db.query(`SELECT proposal_id AS "proposalId",batch_id AS "batchId",request_hash AS "requestHash",
      reviewed_checkpoint_version AS "checkpointVersion",reviewed_snapshot_generation AS "snapshotGeneration",
      reviewed_mapping_version AS "mappingVersion",reviewed_item_count AS "itemCount",reviewed_has_mortgage AS "hasMortgage"
      FROM provider_import_review_conversions WHERE agency_id=$1 AND created_by=$2 AND reviewed_membership_id=$3 AND reviewed_key_hash=$4`,
      [actor.agencyId,actor.id,actor.membershipId,keyHash])).rows[0];
    if(prior?.proposalId===proposalId) {
      if(prior.hasMortgage && !await canReadMortgageInScope(db,actor))throw fail(403,'Mortgage visibility is required to read this receipt.');
      if(write && !prior.requestHash.equals(requestHash))throw fail(409,'The original review selections changed.');
      return receipt(proposalId,prior);
    }
    // HTTP nonce strings cannot contain NUL. Namespace the fence separately from the
    // original CSV creation facts, including membership and proposal even for the same principal.
    const fenceHash=hash(['provider-reviewed-conversion-fence.v1',actor.agencyId,actor.id,actor.membershipId,
      proposalId,request.headers['idempotency-key']].join('\0')).toString('hex');
    const fence=await readImportBatchCreationIntent(db,actor,fenceHash);
    if(fence) {
      if(fence.state!=='cancelled' || fence.source!=='ClaimWizard' || fence.ownerMembershipId!==actor.membershipId)
        throw fail(409,'The reviewed conversion intent is inconsistent.');
      if(write)throw fail(409,'The original conversion attempt was cancelled.');
      return receipt(proposalId,null,'cancelled');
    }
    if(!write) {
      const exists=await db.query("SELECT 1 FROM provider_import_review_proposals WHERE agency_id=$1 AND id=$2 AND source='ClaimWizard'",[actor.agencyId,proposalId]);
      if(!exists.rowCount)throw fail(404,'Provider proposal not found.');
      if(!cancel)return receipt(proposalId,null);
      const id=await sealImportBatchCreationIntent(db,actor,{keyHash:fenceHash,source:'ClaimWizard',state:'cancelled'});
      await audit(db,request,'import_batch.creation_fenced','import_batch_creation_intent',id);
      return receipt(proposalId,null,'cancelled');
    }
    if(prior)throw fail(409,'The original conversion key was already used.');
    // The legacy converter and reviewed converter must serialize on the very same proposal lock.
    await lock(db,actor.agencyId+':provider-import-review:'+proposalId);
    const proposal=(await db.query(`SELECT id,source,checkpoint_version AS "checkpointVersion",snapshot_generation AS "snapshotGeneration",
      item_count AS "itemCount",items FROM provider_import_review_proposals WHERE agency_id=$1 AND id=$2 AND source='ClaimWizard'`,
      [actor.agencyId,proposalId])).rows[0];
    if(!proposal)throw fail(404,'Provider proposal not found.');
    const converted=await db.query('SELECT 1 FROM provider_import_review_conversions WHERE agency_id=$1 AND proposal_id=$2',[actor.agencyId,proposalId]);
    if(converted.rowCount)throw fail(409,'The proposal already has a linked batch.');
    const source=(await db.query('SELECT status,checkpoint_version,snapshot_generation FROM public.app_lock_claimwizard_conversion_generation()')).rows[0];
    const {checkpointVersion,snapshotGeneration,mappingVersion,rows}=request.body;
    if(!source || source.status!=='ready' || source.snapshot_generation!==snapshotGeneration || source.checkpoint_version<checkpointVersion
      || proposal.snapshotGeneration!==snapshotGeneration || proposal.checkpointVersion!==checkpointVersion)throw fail(412,'The reviewed provider snapshot changed.');
    if(!Array.isArray(proposal.items) || proposal.items.length!==proposal.itemCount || proposal.itemCount<1 || proposal.itemCount>100)
      throw fail(409,'The proposal content is unavailable.');
    if(new Set(rows.map(row=>row.rowNumber)).size!==rows.length || rows.some(row=>row.rowNumber>proposal.itemCount))
      throw fail(422,'Each decision must identify a distinct row from this proposal.');
    const selectedIds=rows.map(row=>proposal.items[row.rowNumber-1]?.sourceRecordId);
    if(selectedIds.some(id=>typeof id!=='string'||!id||id.length>128))throw fail(409,'The proposal content is unavailable.');
    for(const id of [...new Set(selectedIds)].sort())await lock(db,actor.agencyId+':import-source:'+proposal.source+':'+id);
    await lock(db,'ocs-provider-import-mapping:'+actor.agencyId+':'+proposal.source);
    const preview=await runProviderImportPreview(db,request,proposal.source,proposal.items);
    if(preview.mappingVersion!==mappingVersion || proposal.items.some(row=>(row.mappingVersion??1)!==mappingVersion))
      throw fail(412,'The reviewed provider mapping changed.');
    const selected=rows.map(row=>preview.rows[row.rowNumber-1]);
    if(selected.some((item,i)=>item?.rowNumber!==rows[i].rowNumber || item.sourceRecordId!==selectedIds[i] || item.status!=='new_candidate'))
      throw fail(409,'A selected row is no longer eligible in the full proposal.');
    await ensureProviderRowsUnstaged(db,request,proposal,selected);
    const matches=new Map();
    const matchRows=rows.filter(row=>row.clientDecision==='match_existing');
    if(matchRows.length) {
      const ids=[...new Set(matchRows.map(row=>row.clientId.toLowerCase()))];
      const clients=await db.query(`SELECT cl.id,cl.version FROM clients cl WHERE cl.agency_id=$1 AND cl.id=ANY($2::uuid[])
        AND cl.status='active' AND ${clientScopeSql('cl',3,4,5,6)} ORDER BY cl.id FOR SHARE OF cl`,
        [actor.agencyId,ids,actor.role==='agency_admin',actor.id,actor.membershipId,actor.role]);
      const byId=new Map(clients.rows.map(client=>[client.id,client]));
      for(const row of matchRows) {
        const client=byId.get(row.clientId.toLowerCase());
        if(!client)throw fail(404,'The selected client is unavailable.');
        if(client.version!==row.clientVersion)throw fail(412,'The selected client changed.');
        matches.set(proposal.items[row.rowNumber-1].sourceRecordId,client);
      }
    }
    const batch=await createProviderDraft(db,request,proposal,selected,matches);
    await db.query(`INSERT INTO provider_import_review_conversions
      (agency_id,proposal_id,batch_id,created_by,request_hash,reviewed_membership_id,reviewed_key_hash,
       reviewed_checkpoint_version,reviewed_snapshot_generation,reviewed_mapping_version,reviewed_item_count,reviewed_has_mortgage,reviewed_rows)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`,
      [actor.agencyId,proposalId,batch.id,actor.id,requestHash,actor.membershipId,keyHash,checkpointVersion,snapshotGeneration,mappingVersion,
        selected.length,preview.rows.some(row=>row.mortgage!==null),JSON.stringify(captureProviderConversionRows(preview.rows,rows))]);
    await audit(db,request,'import_batch.created','import_batch',batch.id,{source:proposal.source,itemCount:selected.length,sourceRecordCount:selected.length});
    return receipt(proposalId,{batchId:batch.id,checkpointVersion,snapshotGeneration,mappingVersion,itemCount:selected.length});
  };
}
