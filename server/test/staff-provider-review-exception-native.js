import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {syntheticImportRows} from './staff-import-center-api-fixture.js';

export async function verifyProviderReviewException({page,admin,agencyId,actor,evidence}) {
  const status=(await admin.query(`SELECT checkpoint_version,snapshot_generation FROM provider_import_source_status
    WHERE agency_id=$1 AND source='ClaimWizard' AND status='ready'`,[agencyId])).rows[0];
  const checkpointVersion=status.checkpoint_version,snapshotGeneration=status.snapshot_generation;
  async function seed(items) {
    const id=randomUUID(),json=JSON.stringify(items),hash=value=>createHash('sha256').update(value).digest();
    await admin.query(`INSERT INTO provider_import_review_proposals(id,agency_id,source,page_key,checkpoint_version,
      snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
      VALUES($1,$2,'ClaimWizard',$3,$4,$5,gen_random_uuid(),$6,$7,$8)`,
      [id,agencyId,hash(id).toString('hex'),checkpointVersion,snapshotGeneration,json,items.length,hash(json)]);
    return id;
  }
  const rows=syntheticImportRows('exception-'+randomUUID(),4);
  delete rows[0].claimNumber;
  rows[2].claimNumber=rows[1].claimNumber;
  const proposalId=await seed(rows),healthyId=await seed(syntheticImportRows('healthy-'+randomUUID()));
  const counts=async()=>(await admin.query(`SELECT
    (SELECT count(*)::int FROM import_batches WHERE agency_id=$1) AS batches,
    (SELECT count(*)::int FROM provider_import_review_conversions WHERE agency_id=$1) AS conversions,
    (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) AS lineage,
    (SELECT count(*)::int FROM claims WHERE agency_id=$1) AS claims,
    (SELECT count(*)::int FROM clients WHERE agency_id=$1) AS clients`,[agencyId])).rows[0];
  const records=async()=>(await admin.query(`SELECT count(*)::int AS n FROM provider_import_review_exceptions WHERE agency_id=$1 AND proposal_id=$2`,[agencyId,proposalId])).rows[0].n;
  const initial=await counts(),prefix='/v1/import-center/provider-sync-proposals/'+proposalId;
  const route=prefix+'/rows/2/exception',previewPath=prefix+'/preview';
  const root=page.locator('[data-staff-import-center]');
  const control=key=>root.locator('[data-import-read-focus="'+key+'"]');
  const proposal=id=>root.locator('[data-claimwizard-proposal="'+id+'"]');
  const writes=[],track=req=>{const p=new URL(req.url()).pathname;if(p.startsWith('/v1/')&&req.method()!=='GET')writes.push([req.method(),p]);};
  const businessWrites=()=>writes.filter(([method,uri])=>method!=='POST'||uri!==previewPath);
  const clickWithResponse=async(key,uri,method='GET')=>{
    const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===uri&&r.request().method()===method),control(key).click()]);
    assert.equal(response.status(),200,method+' '+uri);
    return response;
  };
  async function open() {
    await page.reload();
    await page.locator('[data-staff-import-open]').click();
    await control('mode-claimwizard').click();
    await proposal(proposalId).waitFor();
    await proposal(healthyId).waitFor();
  }
  page.on('request',track);
  try {
    await open();
    const preview=await clickWithResponse('claimwizard-preview-'+proposalId,previewPath,'POST');
    const classified=await preview.json();
    assert.deepEqual(classified.rows.map(row=>row.status),['invalid','conflict','conflict','new_candidate']);
    for(const ordinal of [1,2,3])await control('cw-exception-row-'+ordinal).waitFor();
    assert.equal(await control('cw-exception-row-4').count(),0);
    assert.equal(await records(),0);
    assert.deepEqual(await counts(),initial);
    const empty=await clickWithResponse('cw-exception-row-2',route);
    assert.equal((await empty.json()).state,'unrecorded');
    await control('cw-exception-review').click();
    await control('cw-exception-confirm').waitFor();
    assert.deepEqual(businessWrites(),[]);
    assert.equal(await records(),0);
    const result=await clickWithResponse('cw-exception-confirm',route,'PUT');
    const request=result.request(),headers=await request.allHeaders();
    assert.equal(headers['x-ocs-agency-id'],agencyId);
    assert.equal(headers['x-ocs-expected-membership-id'],actor.membershipId);
    assert.match(headers.cookie,/(?:^|;\s*)__Host-ocs_session=/);
    const versions={snapshotGeneration,checkpointVersion,mappingVersion:classified.mappingVersion};
    assert.deepEqual(request.postDataJSON(),{...versions,classification:'conflict'});
    const ack=await result.json();
    assert.ok(Number.isFinite(Date.parse(ack.recordedAt)));
    assert.deepEqual(ack,{proposalId,rowNumber:2,state:'recorded',classification:'conflict',...versions,recordedBy:actor.id,recordedAt:ack.recordedAt});
    await root.locator('[data-claimwizard-exception-state="recorded"]').waitFor();
    assert.equal(await records(),1);
    await admin.query(`UPDATE provider_import_sync_checkpoints SET version=version+1,snapshot_generation=snapshot_generation+1 WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId]);
    await admin.query(`UPDATE provider_import_source_status SET checkpoint_version=checkpoint_version+1,snapshot_generation=snapshot_generation+1 WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId]);
    await open();
    const summaries=await clickWithResponse('claimwizard-selection-exceptions','/v1/import-center/provider-sync-proposal-summaries');
    assert.equal(new URL(summaries.url()).searchParams.get('selection'),'exceptions');
    const listed=await summaries.json();
    assert.deepEqual(listed.items.map(item=>[item.id,item.status,item.conversion]),[[proposalId,'stale',null]]);
    await proposal(proposalId).waitFor();
    assert.equal(await proposal(healthyId).count(),0);
    assert.equal(await control('claimwizard-preview-'+proposalId).count(),0);
    const history=await clickWithResponse('cw-exception-history-'+proposalId,prefix+'/exceptions');
    assert.deepEqual(await history.json(),{proposalId,items:[ack]});
    const panel=root.locator('[data-claimwizard-exception-history="'+proposalId+'"]');
    await panel.locator('[data-claimwizard-exception-record="2"]').waitFor();
    const savedRow=panel.locator('[data-claimwizard-exception-record="2"]');
    await savedRow.getByRole('heading',{name:'Fila 2',exact:true}).waitFor();
    for(const [label,expected] of [['Clasificación al registrar','Conflicto'],['Generación de origen',snapshotGeneration],
      ['Versión del punto de control',checkpointVersion],['Versión del mapeo',versions.mappingVersion],['Registrado por',actor.id]]){
      const value=await savedRow.getByText(label,{exact:true}).evaluate(term=>term.nextElementSibling.textContent);
      assert.equal(value,String(expected));
    }
    const text=await panel.innerText();
    for(const row of rows)for(const value of [row.sourceRecordId,row.customerName,row.claimNumber].filter(Boolean))assert.equal(text.includes(value),false);
    await panel.screenshot({path:path.join(evidence,'recorded-review-exception.png'),animations:'disabled'});
    assert.deepEqual(businessWrites(),[['PUT',route]]);
    assert.deepEqual(await counts(),initial);
    assert.equal(await records(),1);
    return {classified:classified.rows.map(row=>row.status),admittedOrdinal:2,classification:ack.classification,...versions,
      reloadedSnapshotGeneration:snapshotGeneration+1,historicalReceiptMatched:true,filteredHealthyProposal:true,reviewWrites:0,
      admissionWrites:1,batchesCreated:0,claimsCreated:0,privateFieldsAbsent:true};
  } finally {page.off('request',track);}
}
