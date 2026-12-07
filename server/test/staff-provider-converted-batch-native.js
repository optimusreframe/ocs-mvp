import assert from 'node:assert/strict';
import {verifyProviderPartialWorklist} from './staff-provider-partial-worklist-native.js';
import {verifyProviderReconciliation} from './staff-provider-reconciliation-native.js';

export async function verifyConvertedBatchLifecycle({owner,reviewer,requesterActor,reviewerActor,manage,batchId,clientId,admin,agencyId,evidence}) {
  const source=(await admin.query(`SELECT p.items FROM provider_import_review_conversions c
    JOIN provider_import_review_proposals p ON p.agency_id=c.agency_id AND p.id=c.proposal_id
    WHERE c.agency_id=$1 AND c.batch_id=$2`,[agencyId,batchId])).rows[0].items;
  assert.equal(source.length,2);
  const batch={id:batchId};
  const status=async()=>(await admin.query('SELECT status,version,created_by,decided_by FROM import_batches WHERE agency_id=$1 AND id=$2',[agencyId,batchId])).rows[0];
  const client=async()=>(await admin.query('SELECT id,status,display_name,version FROM clients WHERE agency_id=$1 AND id=$2',[agencyId,clientId])).rows[0];
  const originalClient=await client();
  const claims=async()=>(await admin.query('SELECT id,client_id,claim_number FROM claims WHERE agency_id=$1 AND claim_number=ANY($2::text[])',[agencyId,source.map(r=>r.claimNumber)])).rows;
  const lineage=async()=>(await admin.query('SELECT batch_id,claim_id,claim_id_snapshot,client_id,source_record_id FROM import_source_records WHERE agency_id=$1 AND source=$2 AND source_record_id=ANY($3::text[])',[agencyId,'ClaimWizard',source.map(r=>r.sourceRecordId)])).rows;
  const ctl=(page,key)=>page.locator('[data-staff-import-center] [data-import-read-focus="'+key+'"]');
  async function openHistory(page){
    await page.reload();
    await page.locator('[data-staff-import-open]').click();
  }
  async function change(page,actor,kind,next,version) {
    await manage(page,batch);
    if(kind==='reverse')await ctl(page,'lifecycle-reason').fill('Synthetic reviewed provider draft reversal');
    await ctl(page,'lifecycle-prepare-'+kind).click();
    await ctl(page,'lifecycle-confirm').waitFor();
    assert.equal((await status()).version,version);
    const [res]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/import-center/batches/'+batchId+'/'+(kind==='approve'?'decision':kind)),
      ctl(page,'lifecycle-confirm').click()]);
    assert.equal(res.status(),200);
    const headers=await res.request().allHeaders();
    assert.equal(headers['if-match'],'"'+version+'"');
    assert.equal(headers['x-ocs-expected-membership-id'],actor.membershipId);
    assert.ok(/(?:^|;\s*)__Host-ocs_session=/.test(headers.cookie??''));
    await ctl(page,'lifecycle-finish').click();
    await ctl(page,'refresh').waitFor();
    const persisted=await status();
    assert.equal(persisted.status,next);
    assert.equal(persisted.version,version+1);
    return persisted;
  }
  async function checkHistory(page,reversed,claimId) {
    const [res]=await Promise.all([page.waitForResponse(r=>{
      const u=new URL(r.url());return u.pathname==='/v1/import-center/lineage' && u.searchParams.get('batchId')===batchId;
    }),ctl(page,'batch-records-'+batchId).click()]);
    assert.equal(res.status(),200);
    const body=await res.json();
    assert.equal(body.items.length,1);
    assert.equal(body.items[0].sourceRecordId,source[0].sourceRecordId);
    assert.equal(body.items[0].batchId,batchId);
    assert.equal(body.items[0].reversed,reversed);
    assert.equal(body.items[0].claimId,reversed?null:claimId);
    const row=page.locator('[data-import-record-batch-id="'+batchId+'"]');
    await row.waitFor();
    assert.equal(await row.count(),1);
    if(reversed)assert.equal(await row.locator('[data-import-read-focus^="claim-"]').count(),0);
    else {
      assert.ok((await row.innerText()).includes(source[0].claimNumber));
      assert.ok((await row.innerText()).includes(originalClient.display_name));
    }
  }
  const reconcile=(status,version,legacy=false)=>verifyProviderReconciliation({page:owner,admin,agencyId,batchId,status,version,legacy,evidence});
  const draftReconciliation=await reconcile('draft',1);
  const legacyReconciliation=await reconcile('draft',1,true);
  assert.deepEqual(await claims(),[]);
  assert.deepEqual(await lineage(),[]);
  assert.notEqual(requesterActor.id,reviewerActor.id);
  await openHistory(owner);
  await change(owner,requesterActor,'submit','pending',1);
  assert.deepEqual(await claims(),[]);
  await openHistory(reviewer);
  const applied=await change(reviewer,reviewerActor,'approve','applied',2);
  assert.equal(applied.created_by,requesterActor.id);
  assert.equal(applied.decided_by,reviewerActor.id);
  const results=await claims();
  assert.equal(results.length,1);
  const [claim]=results;
  assert.equal(claim.claim_number,source[0].claimNumber);
  assert.equal(claim.client_id,clientId);
  const active={batch_id:batchId,claim_id:claim.id,claim_id_snapshot:claim.id,client_id:clientId,source_record_id:source[0].sourceRecordId};
  assert.deepEqual(await lineage(),[active]);
  assert.deepEqual(await client(),originalClient);
  await checkHistory(reviewer,false,claim.id);
  const appliedReconciliation=await reconcile('applied',3);
  await openHistory(owner);
  await change(owner,requesterActor,'reverse','reversed',3);
  assert.deepEqual(await claims(),[]);
  assert.deepEqual(await client(),originalClient);
  const retired=await lineage();
  assert.equal(retired.length,1);
  assert.equal(retired[0].batch_id,batchId);
  assert.equal(retired[0].source_record_id,source[0].sourceRecordId);
  assert.equal(retired[0].claim_id,null);
  assert.equal(retired[0].claim_id_snapshot,claim.id);
  await checkHistory(owner,true,claim.id);
  const reversedReconciliation=await reconcile('reversed',4);
  const worklist=await verifyProviderPartialWorklist({page:owner,admin,agencyId,batchId,evidence});
  return {worklist,reconciliation:[draftReconciliation,legacyReconciliation,appliedReconciliation,reversedReconciliation],requesterSubmitted:true,distinctReviewerApproved:true,appliedRows:1,unselectedRowsApplied:0,
    matchedExistingClient:true,batchLineage:true,reversed:true,preservedExistingClient:true};
}
