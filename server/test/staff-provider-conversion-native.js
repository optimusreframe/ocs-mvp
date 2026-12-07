import assert from 'node:assert/strict';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {syntheticImportRows} from './staff-import-center-api-fixture.js';

export async function verifyStaffProviderConversion({page,admin,agencyId,actor,clientId,holdResponse,holdAdmission,evidence}) {
  const proposalId=randomUUID();
  const rows=syntheticImportRows('native-provider-'+proposalId,2).map((row,i)=>({...row,customerName:'Synthetic proposed customer '+(i+1)}));
  const json=JSON.stringify(rows);
  await admin.query(`INSERT INTO provider_import_review_proposals
    (id,agency_id,source,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
    VALUES($1,$2,'ClaimWizard',$3,3,2,gen_random_uuid(),$4::jsonb,2,$5)`,
    [proposalId,agencyId,createHash('sha256').update(proposalId).digest('hex'),json,createHash('sha256').update(json).digest()]);
  const client=(await admin.query("SELECT display_name,version FROM clients WHERE agency_id=$1 AND id=$2 AND status='active'",
    [agencyId,clientId])).rows[0];
  assert.ok(client);
  const counts=async()=>(await admin.query(`SELECT
    (SELECT count(*)::int FROM import_batches WHERE agency_id=$1) AS batches,
    (SELECT count(*)::int FROM provider_import_review_conversions WHERE agency_id=$1) AS links,
    (SELECT count(*)::int FROM clients WHERE agency_id=$1) AS clients,
    (SELECT count(*)::int FROM claims WHERE agency_id=$1) AS claims,
    (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) AS lineage`,[agencyId])).rows[0];
  const initial=await counts();
  const prefix='/v1/import-center/provider-sync-proposals/'+proposalId;
  const convert=prefix+'/convert-reviewed',lookup=prefix+'/conversion-intent';
  const center=page.locator('[data-staff-import-center]');
  const control=key=>center.locator('[data-import-read-focus="'+key+'"]');
  const postPaths=[],intentMethods=[];
  const observe=req=>{
    const path=new URL(req.url()).pathname;
    if(req.method()==='POST' && path.startsWith('/v1/import-center/'))postPaths.push(path);
    if(path===lookup || path===lookup+'/cancel')intentMethods.push(req.method());
  };
  page.on('request',observe);
  try {
    await page.locator('[data-staff-import-open]').click();
    await control('mode-claimwizard').click();
    const [preview]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===prefix+'/preview'),
      control('claimwizard-preview-'+proposalId).click()]);
    assert.equal(preview.status(),200);
    const checked=await preview.json();
    assert.deepEqual(checked.rows.map(r=>r.status),['new_candidate','new_candidate']);
    const start=control('cw-convert-start');
    await start.waitFor();
    assert.equal((await center.innerText()).includes(rows[0].claimNumber),false);
    await start.click();
    await control('cw-match-1').waitFor();
    const editor=await center.innerText();
    for(const row of rows)assert.ok(editor.includes(row.claimNumber) && editor.includes(row.customerName));
    await control('cw-match-1').click();
    await control('cw-query').fill(client.display_name);
    await control('cw-search').click();
    await control('cw-client-'+clientId).click();
    await control('cw-review').click();
    await control('cw-confirm').waitFor();
    const review=center.locator('[data-claimwizard-conversion-state="review"]');
    await page.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='cw-result');
    await review.getByText('Filas elegibles que quedarán fuera del lote · 1',{exact:true}).waitFor();
    await review.getByText('Al confirmar, este será el único lote que podrá crearse a partir de esta propuesta.',{exact:true}).waitFor();
    const layouts=[];
    if(!holdAdmission){
      for(const width of [320,1024]){
        await page.setViewportSize({width,height:900});
        const measure=await review.evaluate(panel=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,
          panelWidth:panel.clientWidth,panelScroll:panel.scrollWidth,focus:document.activeElement?.dataset.importReadFocus}));
        assert.equal(measure.documentWidth,width);
        assert.ok(measure.panelScroll<=measure.panelWidth);
        assert.equal(measure.focus,'cw-result');
        layouts.push(measure);
        await review.screenshot({path:path.join(evidence,'provider-conversion-review-'+width+'.png'),animations:'disabled'});
      }
    }
    const summary=await center.innerText();
    for(const value of [clientId,client.display_name,rows[0].customerName,rows[0].claimNumber]) {
      assert.ok(summary.includes(value),'The review identifies the selected row and its chosen client');
    }
    assert.equal(summary.includes(rows[1].claimNumber),false);
    assert.deepEqual(await counts(),initial);
    assert.equal(postPaths.includes(convert),false);
    const probe=holdAdmission ? holdAdmission(convert) : holdResponse(convert);
    const [request]=await Promise.all([page.waitForRequest(req=>new URL(req.url()).pathname===convert),
      control('cw-confirm').click()]);
    if(holdAdmission) await probe.received.promise;
    else assert.equal(await probe.committed.promise,201);
    const headers=await request.allHeaders();
    assert.equal(headers['if-match'],'"3"');
    assert.equal(headers['x-ocs-agency-id'],agencyId);
    assert.equal(headers['x-ocs-expected-membership-id'],actor.membershipId);
    assert.ok(/(?:^|;\s*)__Host-ocs_session=/.test(headers.cookie??''));
    const key=headers['idempotency-key'];
    assert.ok(key?.length>=16);
    assert.equal(headers['x-ocs-demo-actor'],undefined);
    assert.deepEqual(request.postDataJSON(),{checkpointVersion:3,snapshotGeneration:2,mappingVersion:checked.mappingVersion,
      rows:[{rowNumber:1,clientDecision:'match_existing',clientId,clientVersion:client.version}]});
    const markers=await page.evaluate(k=>Object.entries(sessionStorage).filter(([,v])=>v.includes(k)),key);
    assert.equal(markers.length,1,'Only one marker retains the original nonce');
    assert.deepEqual(JSON.parse(markers[0][1]),{proposalId,key,checkpointVersion:3,snapshotGeneration:2,
      mappingVersion:checked.mappingVersion,itemCount:1});
    await page.reload();
    await page.locator('[data-staff-import-open]').click();
    await control('mode-claimwizard').click();
    const [receipt]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===lookup),
      control('cw-recover').click()]);
    assert.equal(receipt.status(),200);
    const receiptHeaders=await receipt.request().allHeaders();
    assert.equal(receipt.request().method(),'GET');
    assert.equal(receiptHeaders['idempotency-key'],key);
    assert.equal(receiptHeaders['x-ocs-expected-membership-id'],actor.membershipId);
    if(holdAdmission){
      const emptyReceipt={proposalId,state:'unknown',batchId:null,checkpointVersion:null,snapshotGeneration:null,mappingVersion:null,itemCount:null};
      assert.deepEqual(await receipt.json(),emptyReceipt);
      const fence=lookup+'/cancel';
      await control('cw-cancel-review').click();
      await control('cw-cancel-confirm').waitFor();
      assert.deepEqual(await counts(),initial);
      assert.equal(postPaths.includes(fence),false);
      const [ack]=await Promise.all([page.waitForResponse(res=>new URL(res.url()).pathname===fence),
        control('cw-cancel-confirm').click()]);
      assert.equal(ack.status(),200);
      assert.deepEqual(await ack.json(),{...emptyReceipt,state:'cancelled'});
      assert.equal(ack.request().method(),'POST');
      assert.deepEqual(ack.request().postDataJSON(),{});
      const fenceHeaders=await ack.request().allHeaders();
      assert.equal(fenceHeaders['idempotency-key'],key);
      assert.equal(fenceHeaders['x-ocs-expected-membership-id'],actor.membershipId);
      await center.locator('[data-claimwizard-conversion-state="cancelled"]').waitFor();
      await control('cw-finish').click();
      await control('claimwizard-preview-'+proposalId).waitFor();
      assert.equal(await page.evaluate(k=>Object.values(sessionStorage).some(v=>v.includes(k)),key),false);
      probe.release.resolve();
      assert.equal(await probe.result.promise,409);
      assert.deepEqual(await counts(),initial);
      assert.deepEqual(postPaths.filter(p=>p!==prefix+'/preview'),[convert,fence]);
      assert.deepEqual(intentMethods,['GET','GET','POST']);
      return {unknownBeforeAdmission:true,reviewedFence:true,cancelled:true,latePostStatus:409,
        markerCleared:true,draftBatches:0,createdClients:0,appliedClaims:0};
    }
    const effects=await counts();
    assert.deepEqual(effects,{...initial,batches:initial.batches+1,links:initial.links+1});
    const readBatch=async()=>(await admin.query(`SELECT b.id,b.status,b.version,b.created_by,b.source_mode,b.items
      FROM provider_import_review_conversions c JOIN import_batches b ON b.agency_id=c.agency_id AND b.id=c.batch_id
      WHERE c.agency_id=$1 AND c.proposal_id=$2`,[agencyId,proposalId])).rows;
    const batches=await readBatch();
    assert.equal(batches.length,1);
    const [batch]=batches;
    assert.equal(batch.created_by,actor.id);
    assert.equal(batch.source_mode,'provider_sync_review');
    assert.equal(batch.status,'draft');
    assert.equal(batch.version,1);
    assert.equal(batch.items.length,1);
    assert.equal(batch.items[0].sourceRecordId,rows[0].sourceRecordId);
    assert.equal(batch.items[0].clientDecision,'match_existing');
    assert.deepEqual(batch.items[0].clientMatch,{id:clientId,version:client.version});
    assert.deepEqual(await receipt.json(),{proposalId,state:'created',batchId:batch.id,checkpointVersion:3,
      snapshotGeneration:2,mappingVersion:checked.mappingVersion,itemCount:1});
    await center.locator('[data-claimwizard-conversion-state="created"]').waitFor();
    await center.locator('[data-claimwizard-conversion-batch="'+batch.id+'"]').waitFor();
    await control('cw-finish').click();
    await center.locator('[data-claimwizard-linked-batch="'+batch.id+'"]').waitFor();
    assert.equal(await page.evaluate(k=>JSON.stringify(Object.entries(sessionStorage)).includes(k),key),false);
    const converted=center.locator('[data-claimwizard-proposal="'+proposalId+'"]');
    await converted.getByText('Propuesta convertida',{exact:true}).waitFor();
    for(const [label,count] of [['Filas propuestas',2],['Filas incluidas en el lote',1],['Filas que quedaron fuera del lote',1]]){
      const term=converted.locator('dt').filter({hasText:new RegExp('^'+label+'$')});
      assert.equal(await term.evaluate(n=>n.nextElementSibling.textContent),String(count));
    }
    assert.equal(probe.attempts,1);
    assert.deepEqual(intentMethods,['GET']);
    assert.deepEqual(await readBatch(),batches);
    assert.deepEqual(await counts(),effects);
    assert.deepEqual(postPaths.filter(p=>p!==prefix+'/preview'),[convert]);
    return {batchId:batch.id,layouts,eligibleRows:2,selectedRows:1,chosenClientMatched:true,retained201:true,reloaded:true,originalNonceRead:true,
      conversions:1,draftBatches:1,appliedClaims:0,createdClients:0,createdLineage:0};
  } finally {
    page.off('request',observe);
  }
}
