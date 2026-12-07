import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

// Advance the synthetic provider page. Conversion and application still use the real Staff
// sessions and routes so their immutable review evidence and live lineage come from PostgreSQL.
export async function applyLaterProposal({admin,agencyId,owner,reviewer,requesterActor,reviewerActor,source,revision,snapshotGeneration=2}) {
  const id=randomUUID();
  const item={...source,sourceVersion:'v2'};
  const json=JSON.stringify([item]);
  await admin.query(`UPDATE provider_import_sync_checkpoints SET version=$2 WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId,revision]);
  await admin.query(`UPDATE provider_import_source_status SET checkpoint_version=$2 WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId,revision]);
  await admin.query(`INSERT INTO provider_import_review_proposals
    (id,agency_id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
    VALUES($1,$2,'ClaimWizard',$3,$4,$7,gen_random_uuid(),$5::jsonb,1,$6)`,
    [id,agencyId,createHash('sha256').update(id).digest('hex'),revision,json,createHash('sha256').update(json).digest(),snapshotGeneration]);
  async function post(page,actor,route,version,body,status) {
    const result=await page.evaluate(async ({route,headers,body})=>{
      const response=await fetch('/v1/import-center/'+route,{method:'POST',credentials:'same-origin',headers,body:JSON.stringify(body)});
      return {status:response.status,body:await response.json()};
    },{route,body,headers:{'content-type':'application/json','x-ocs-agency-id':agencyId,'x-ocs-expected-membership-id':actor.membershipId,
      'if-match':'"'+version+'"','idempotency-key':randomUUID()}});
    assert.equal(result.status,status,route+' '+JSON.stringify(result.body));
    return result.body;
  }
  const target=await post(owner,requesterActor,'provider-sync-proposals/'+id+'/convert-reviewed',revision,
    {checkpointVersion:revision,snapshotGeneration,mappingVersion:1,rows:[{rowNumber:1,clientDecision:'create_new'}]},201);
  assert.equal(target.state,'created');
  const batch='batches/'+target.batchId;
  assert.equal((await post(owner,requesterActor,batch+'/submit',1,{},200)).status,'pending');
  const applied=await post(reviewer,reviewerActor,batch+'/decision',2,{decision:'approve'},200);
  assert.equal(applied.status,'applied');
  const lineage=await admin.query(`SELECT claim_id FROM import_source_records WHERE agency_id=$1 AND batch_id=$2
    AND source_record_id=$3 AND source_version=$4`,[agencyId,target.batchId,item.sourceRecordId,item.sourceVersion]);
  assert.equal(lineage.rowCount,1);
  assert.ok(lineage.rows[0].claim_id);
  return {proposalId:id,batchId:target.batchId,batchVersion:applied.version};
}
