import assert from 'node:assert/strict';
import path from 'node:path';

export async function verifyCorrectionTargetStatus({owner,reviewer,requesterActor,reviewerActor,admin,agencyId,receipt,open,manage,evidence}) {
  const {proposalId,rowNumber,targetProposalId,targetRowNumber,targetBatchId,targetBatchVersion:verifiedBatchVersion}=receipt;
  const api='/v1/import-center/provider-sync-proposals/'+proposalId+'/rows/'+rowNumber+'/exception/correction/target-status';
  const ctl=(page,key)=>page.locator('[data-import-read-focus="'+key+'"]');
  const focus=key=>reviewer.waitForFunction(k=>document.activeElement?.dataset.importReadFocus===k,key);
  const writes=[],targetReads=[];
  const observe=(req,actor)=>{
    const uri=new URL(req.url()).pathname;
    if(uri===api)targetReads.push(req.method());
    if(uri.startsWith('/v1/') && req.method()!=='GET')writes.push([actor,req.method(),uri]);
  };
  const ownerRequest=req=>observe(req,'requester'),reviewerRequest=req=>observe(req,'reviewer');
  const readBatch=async()=>(await admin.query(`SELECT status,version,decided_by FROM import_batches WHERE agency_id=$1 AND id=$2`,[agencyId,targetBatchId])).rows[0];
  async function inspect(status,version){
    assert.deepEqual(await open('corrected_exceptions',proposalId,rowNumber,[proposalId]),receipt);
    const [response]=await Promise.all([reviewer.waitForResponse(r=>new URL(r.url()).pathname===api),ctl(reviewer,'cw-correction-target-status').click()]);
    assert.equal(response.status(),200);
    assert.equal(response.request().method(),'GET');
    assert.equal(new URL(response.url()).search,'');
    const headers=await response.request().allHeaders();
    assert.equal(headers['x-ocs-agency-id'],agencyId);assert.equal(headers['x-ocs-expected-membership-id'],reviewerActor.membershipId);
    assert.match(headers.cookie,/(?:^|;\s*)__Host-ocs_session=/);
    assert.deepEqual(await response.json(),{proposalId,rowNumber,targetProposalId,targetBatchId,targetRowNumber,verifiedBatchVersion,
      currentBatchVersion:version,currentBatchStatus:status});
    const panel=reviewer.locator('[data-claimwizard-correction-target-status="'+status+'"]');
    await panel.waitFor();
    await focus('cw-correction-target-status-result');
    for(const [label,value] of [['Applied version at verification',verifiedBatchVersion],['Current batch version',version],
      ['Current batch status',status==='applied'?'Applied':'Reversed'],['Verified row in target',targetRowNumber]]){
      assert.equal(await panel.getByText(label,{exact:true}).evaluate(term=>term.nextElementSibling.textContent),String(value));
    }
    await panel.screenshot({path:path.join(evidence,'correction-target-'+status+'.png'),animations:'disabled'});
    await ctl(reviewer,'cw-correction-target-status-back').click();
    await focus('cw-correction-target-status');
    await reviewer.locator('[data-claimwizard-correction-state="corrected"]').waitFor();
    await ctl(reviewer,'cw-correction-back').click();
    await focus('cw-correction-row-'+rowNumber);
    await ctl(reviewer,'cw-exception-back').click();
    await focus('cw-exception-history-'+proposalId);
    assert.equal(await ctl(reviewer,'claimwizard-selection-corrected_exceptions').getAttribute('aria-pressed'),'true');
  }
  owner.on('request',ownerRequest);reviewer.on('request',reviewerRequest);
  try {
    assert.notEqual(requesterActor.id,reviewerActor.id);
    assert.deepEqual(await readBatch(),{status:'applied',version:verifiedBatchVersion,decided_by:reviewerActor.id});
    await inspect('applied',verifiedBatchVersion);
    assert.deepEqual(writes,[]);
    await owner.reload();
    await owner.locator('[data-staff-import-open]').click();
    await manage(owner,{id:targetBatchId});
    await ctl(owner,'lifecycle-reason').fill('Synthetic correction target reversal for historical verification');
    await ctl(owner,'lifecycle-prepare-reverse').click();
    await ctl(owner,'lifecycle-confirm').waitFor();
    assert.deepEqual(writes,[]);
    const reversal='/v1/import-center/batches/'+targetBatchId+'/reverse';
    const [res]=await Promise.all([owner.waitForResponse(r=>new URL(r.url()).pathname===reversal),ctl(owner,'lifecycle-confirm').click()]);
    assert.equal(res.status(),200);
    const headers=await res.request().allHeaders();
    assert.equal(headers['x-ocs-expected-membership-id'],requesterActor.membershipId);
    assert.equal(headers['if-match'],'"'+verifiedBatchVersion+'"');
    await ctl(owner,'lifecycle-finish').click();
    const after=await readBatch();assert.equal(after.status,'reversed');assert.equal(after.version,verifiedBatchVersion+1);
    await inspect('reversed',after.version);
    assert.deepEqual(writes,[['requester','POST',reversal]]);
    assert.deepEqual(targetReads,['GET','GET']);
    return {verifiedBatchVersion,observations:[{status:'applied',version:verifiedBatchVersion},{status:'reversed',version:after.version}],
      originalReceiptUnchanged:true,distinctOperatorReversed:true,targetReads:targetReads.length,readMutations:0,
      restoredCorrectedFilter:true,restoredOrdinalAndFocus:true};
  } finally {owner.off('request',ownerRequest);reviewer.off('request',reviewerRequest);}
}
