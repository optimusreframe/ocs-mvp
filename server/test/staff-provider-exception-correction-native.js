import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {verifyCorrectionTargetStatus} from './staff-provider-correction-target-native.js';
import {applyLaterProposal} from './staff-provider-applied-proposal-native.js';

export async function verifyProviderExceptionCorrection({owner,reviewer,requesterActor,reviewerActor,admin,agencyId,evidence,manage,reserveReadWindow}) {
  const {rows:[origin]}=await admin.query(`SELECT p.id,p.items,e.row_number,e.classification,e.recorded_by
    FROM provider_import_review_exceptions e JOIN provider_import_review_proposals p ON p.agency_id=e.agency_id AND p.id=e.proposal_id
    WHERE e.agency_id=$1 AND e.recorded_by=$2 AND e.classification='conflict'`,[agencyId,requesterActor.id]);
  assert.equal(origin.row_number,2);
  const {rows:[current]}=await admin.query(`SELECT checkpoint_version,snapshot_generation FROM provider_import_source_status
    WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId]);
  const snapshotGeneration=current.snapshot_generation,checkpointVersion=current.checkpoint_version;
  const invalid=randomUUID(),json=JSON.stringify([{customerName:'Synthetic pending unknown source'}]);
  const hash=text=>createHash('sha256').update(text).digest();
  await admin.query(`INSERT INTO provider_import_review_proposals(id,agency_id,source,page_key,checkpoint_version,snapshot_generation,
    worker_runtime_id,items,item_count,payload_hash) VALUES($1,$2,'ClaimWizard',$3,$4,$5,gen_random_uuid(),$6,1,$7)`,
    [invalid,agencyId,hash(invalid).toString('hex'),checkpointVersion,snapshotGeneration,json,hash(json)]);
  const base=id=>'/v1/import-center/provider-sync-proposals/'+id;
  const admission=await owner.evaluate(async({url,agencyId,membership,body})=>{
    const res=await fetch(url,{method:'PUT',credentials:'same-origin',headers:{'content-type':'application/json','x-ocs-agency-id':agencyId,
      'x-ocs-expected-membership-id':membership},body:JSON.stringify(body)});
    return {status:res.status,body:await res.json()};
  },{url:base(invalid)+'/rows/1/exception',agencyId,membership:requesterActor.membershipId,body:{snapshotGeneration,checkpointVersion,mappingVersion:1,classification:'invalid'}});
  assert.equal(admission.status,200,JSON.stringify(admission.body));
  assert.equal(admission.body.classification,'invalid');
  const revision=checkpointVersion+1;
  const target=await applyLaterProposal({owner,reviewer,requesterActor,reviewerActor,admin,agencyId,source:origin.items[1],revision,snapshotGeneration});
  const counts=async()=>(await admin.query(`SELECT (SELECT count(*)::int FROM claims WHERE agency_id=$1) AS claims,
    (SELECT count(*)::int FROM import_batches WHERE agency_id=$1) AS batches,
    (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) AS lineage,
    (SELECT count(*)::int FROM clients WHERE agency_id=$1) AS clients`,[agencyId])).rows[0];
  const baseline=await counts(),writes=[];
  const control=key=>reviewer.locator('[data-import-read-focus="'+key+'"]');
  const panel=state=>reviewer.locator('[data-claimwizard-correction-state="'+state+'"]');
  const click=async(key,uri,method='GET',selection=null)=>{
    const [response]=await Promise.all([reviewer.waitForResponse(r=>new URL(r.url()).pathname===uri&&r.request().method()===method
      &&(!selection||new URL(r.url()).searchParams.get('selection')===selection)),control(key).click()]);
    assert.equal(response.status(),200,method+' '+uri);
    return response;
  };
  const route=(id,row)=>base(id)+'/rows/'+row+'/exception/correction';
  async function open(selection,id,ordinal,expectedIds){
    await reviewer.reload();
    await reviewer.locator('[data-staff-import-open]').click();
    await control('mode-claimwizard').click();
    await reviewer.locator('[data-claimwizard-proposal="'+origin.id+'"]').waitFor();
    const list=await click('claimwizard-selection-'+selection,'/v1/import-center/provider-sync-proposal-summaries','GET',selection);
    assert.equal(new URL(list.url()).searchParams.get('selection'),selection);
    assert.deepEqual((await list.json()).items.map(item=>item.id).sort(),expectedIds.slice().sort());
    const history=await click('cw-exception-history-'+id,base(id)+'/exceptions');
    const receipt=(await history.json()).items.find(item=>item.rowNumber===ordinal);
    assert.equal(receipt.recordedBy,requesterActor.id);
    assert.equal(receipt.classification,id===invalid?'invalid':'conflict');
    const admissionRow=reviewer.locator('[data-claimwizard-exception-record="'+ordinal+'"]');
    await admissionRow.getByText(requesterActor.id,{exact:true}).waitFor();
    return (await click('cw-correction-row-'+ordinal,route(id,ordinal))).json();
  }
  const observe=req=>{const p=new URL(req.url()).pathname;if(p.startsWith('/v1/')&&req.method()!=='GET')writes.push([req.method(),p]);};
  reviewer.on('request',observe);
  try{
    const pending=await open('pending_exceptions',origin.id,2,[origin.id,invalid]);
    assert.equal(pending.state,'pending');assert.equal(pending.pendingReason,'awaiting_verification');
    await control('cw-correction-targets').click();
    await control('cw-correction-target-'+target.proposalId).click();
    await control('cw-correction-confirm').waitFor();
    assert.deepEqual(writes,[]);
    const saved=await click('cw-correction-confirm',route(origin.id,2),'PUT');
    const expected={targetProposalId:target.proposalId,targetBatchId:target.batchId,targetBatchVersion:target.batchVersion};
    assert.deepEqual(saved.request().postDataJSON(),expected);
    const headers=await saved.request().allHeaders();
    assert.equal(headers['x-ocs-agency-id'],agencyId);assert.equal(headers['x-ocs-expected-membership-id'],reviewerActor.membershipId);
    assert.match(headers.cookie,/(?:^|;\s*)__Host-ocs_session=/);
    const receipt=await saved.json();
    assert.ok(Number.isFinite(Date.parse(receipt.correctedAt)));
    assert.deepEqual(receipt,{proposalId:origin.id,rowNumber:2,state:'corrected',pendingReason:null,...expected,
      targetRowNumber:1,targetSnapshotGeneration:snapshotGeneration,targetCheckpointVersion:revision,correctedBy:reviewerActor.id,correctedAt:receipt.correctedAt});
    await panel('corrected').waitFor();
    assert.deepEqual(await open('corrected_exceptions',origin.id,2,[origin.id]),receipt);
    const corrected=panel('corrected');
    await corrected.getByText(reviewerActor.id,{exact:true}).waitFor();
    await corrected.getByText('Conflict',{exact:true}).waitFor();
    const included=await corrected.getByText('Included row in target',{exact:true}).evaluate(term=>term.nextElementSibling.textContent);
    assert.equal(included,'1');
    await corrected.screenshot({path:path.join(evidence,'verified-exception-correction.png'),animations:'disabled'});
    const remaining=await open('pending_exceptions',invalid,1,[invalid]);
    assert.equal(remaining.state,'pending');assert.equal(remaining.pendingReason,'unusable_source_identity');
    await panel('pending').locator('[data-claimwizard-correction-reason="unusable_source_identity"]').waitFor();
    assert.equal(await control('cw-correction-targets').count(),0);
    const ledger=(await admin.query(`SELECT proposal_id,row_number,target_row_number,corrected_by,corrected_membership_id
      FROM provider_import_exception_corrections WHERE agency_id=$1`,[agencyId])).rows;
    assert.deepEqual(ledger,[{proposal_id:origin.id,row_number:2,target_row_number:1,corrected_by:reviewerActor.id,corrected_membership_id:reviewerActor.membershipId}]);
    assert.deepEqual(writes,[['PUT',route(origin.id,2)]]);
    assert.deepEqual(await counts(),baseline);
    await reserveReadWindow(90);
    const targetStatus=await verifyCorrectionTargetStatus({owner,reviewer,requesterActor,reviewerActor,admin,agencyId,receipt,open,manage,evidence});
    const probe=randomUUID();
    const observations=['v2','v3',''].map(sourceVersion=>({...origin.items[1],sourceVersion}));
    const payload=JSON.stringify(observations);
    await admin.query(`INSERT INTO provider_import_review_proposals(id,agency_id,source,page_key,checkpoint_version,snapshot_generation,
      worker_runtime_id,items,item_count,payload_hash) VALUES($1,$2,'ClaimWizard',$3,$4,$5,gen_random_uuid(),$6,3,$7)`,
      [probe,agencyId,hash(probe).toString('hex'),revision,snapshotGeneration,payload,hash(payload)]);
    await control('claimwizard-selection-all').click();
    await control('claimwizard-preview-'+probe).click();
    const compared=reviewer.locator('[data-claimwizard-proposal-preview="'+probe+'"]');
    for(const message of ['Declared version matches','Declared version changed','Unknown source version']){
      await compared.getByText(message+' · Prior batch reversed',{exact:true}).waitFor();
    }
    assert.equal((await compared.innerText()).includes(origin.items[1].sourceRecordId),false);
    await compared.screenshot({path:path.join(evidence,'source-version-comparison.png'),animations:'disabled'});
    return {comparedReversedVersions:3,targetStatus,original:'conflict',originOrdinal:2,targetOrdinal:1,originalAdmissionPreserved:true,separateVerifier:true,
      preconfirmationWrites:0,correctionWrites:1,correctedFilterRecoveredOriginalReceipt:true,pendingFilterKeptInvalid:true,
      pendingReason:remaining.pendingReason,businessCountsUnchanged:true};
  }finally{reviewer.off('request',observe);}
}
