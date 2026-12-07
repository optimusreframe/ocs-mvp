import assert from 'node:assert/strict';
import {applyLaterProposal} from './staff-provider-applied-proposal-native.js';
import path from 'node:path';

export async function verifyProviderOmissionResolution({owner,reviewer,requesterActor,reviewerActor,admin,agencyId,batchId,evidence}) {
  const [origin]=(await admin.query(`SELECT p.id,p.items,p.checkpoint_version FROM provider_import_review_conversions c
    JOIN provider_import_review_proposals p ON p.agency_id=c.agency_id AND p.id=c.proposal_id WHERE c.agency_id=$1 AND c.batch_id=$2`,[agencyId,batchId])).rows;
  const revision=origin.checkpoint_version+1;
  const target=await applyLaterProposal({owner,reviewer,requesterActor,reviewerActor,agencyId,admin,source:origin.items[1],revision});
  const counts=async()=>(await admin.query(`SELECT
    (SELECT count(*)::int FROM import_batches WHERE agency_id=$1) AS batches,
    (SELECT count(*)::int FROM clients WHERE agency_id=$1) AS clients,
    (SELECT count(*)::int FROM claims WHERE agency_id=$1) AS claims,
    (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) AS records`,[agencyId])).rows[0];
  const resolutionRows=async()=>(await admin.query(`SELECT row_number,target_proposal_id,target_row_number,target_batch_version,resolved_by,resolved_membership_id
    FROM provider_import_row_resolutions WHERE agency_id=$1 AND proposal_id=$2`,[agencyId,origin.id])).rows;
  const baseline=await counts();
  const route='/v1/import-center/provider-sync-proposals/'+origin.id+'/reconciliation/rows/2/resolution';
  const controls=key=>owner.locator('[data-import-read-focus="'+key+'"]');
  const panel=state=>owner.locator('[data-claimwizard-resolution-state="'+state+'"]');
  const writes=[];
  const observe=req=>{const u=new URL(req.url());if(u.pathname.startsWith('/v1/') && req.method()!=='GET')writes.push([req.method(),u.pathname]);};
  async function inspect() {
    await owner.reload();
    await owner.locator('[data-staff-import-open]').click();
    await controls('mode-claimwizard').click();
    await controls('claimwizard-reconciliation-'+origin.id).click();
    assert.equal(await controls('claimwizard-resolution-1').count(),0);
    const [res]=await Promise.all([owner.waitForResponse(r=>new URL(r.url()).pathname===route && r.request().method()==='GET'),
      controls('claimwizard-resolution-2').click()]);
    assert.equal(res.status(),200);
    assert.deepEqual([...new URL(res.url()).searchParams],[['batchId',batchId]]);
    return res.json();
  }
  owner.on('request',observe);
  try {
    const original=await inspect();
    assert.equal(original.state,'unresolved');
    assert.equal(original.targetRowNumber,null);
    await controls('cw-resolution-targets').click();
    await controls('cw-resolution-target-'+target.proposalId).click();
    await controls('cw-resolution-confirm').waitFor();
    assert.deepEqual(writes,[]);
    assert.deepEqual(await resolutionRows(),[]);
    const [saved]=await Promise.all([owner.waitForResponse(r=>new URL(r.url()).pathname===route && r.request().method()==='PUT'),
      controls('cw-resolution-confirm').click()]);
    assert.equal(saved.status(),200);
    const request=saved.request();
    assert.deepEqual(request.postDataJSON(),{targetProposalId:target.proposalId,targetBatchId:target.batchId,targetBatchVersion:target.batchVersion});
    assert.deepEqual([...new URL(request.url()).searchParams],[['batchId',batchId]]);
    const headers=await request.allHeaders();
    assert.equal(headers['x-ocs-expected-membership-id'],requesterActor.membershipId);
    assert.equal(headers['x-ocs-agency-id'],agencyId);
    assert.match(headers.cookie,/(?:^|;\s*)__Host-ocs_session=/);
    const receipt=await saved.json();
    assert.ok(Number.isFinite(Date.parse(receipt.resolvedAt)));
    assert.deepEqual(receipt,{proposalId:origin.id,batchId,rowNumber:2,state:'resolved',targetProposalId:target.proposalId,
      targetBatchId:target.batchId,targetRowNumber:1,targetBatchVersion:target.batchVersion,targetCheckpointVersion:revision,
      targetSnapshotGeneration:2,resolvedBy:requesterActor.id,resolvedAt:receipt.resolvedAt});
    await panel('resolved').waitFor();
    assert.deepEqual(await inspect(),receipt);
    await panel('resolved').waitFor();
    await owner.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='cw-resolution-result');
    const visible=await panel('resolved').innerText();
    for(const id of [target.proposalId,target.batchId,requesterActor.id])assert.ok(visible.includes(id));
    for(const privateValue of [origin.items[1].sourceRecordId,origin.items[1].customerName,origin.items[1].claimNumber])assert.equal(visible.includes(privateValue),false);
    await panel('resolved').screenshot({path:path.join(evidence,'omission-resolution-reloaded.png'),animations:'disabled'});
    assert.deepEqual(writes,[['PUT',route]]);
    assert.deepEqual(await counts(),baseline);
    assert.deepEqual(await resolutionRows(),[{row_number:2,target_proposal_id:target.proposalId,target_row_number:1,
      target_batch_version:target.batchVersion,resolved_by:requesterActor.id,resolved_membership_id:requesterActor.membershipId}]);
    return {originOrdinal:2,targetOrdinal:1,originCheckpoint:origin.checkpoint_version,targetCheckpoint:revision,
      targetAppliedByDistinctReviewer:true,writesBeforeConfirm:0,resolutionWrites:writes.length,reloadedIdenticalReceipt:true,businessCountsUnchanged:true};
  } finally {owner.off('request',observe);}
}
