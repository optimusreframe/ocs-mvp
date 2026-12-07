import assert from 'node:assert/strict';
import pathModule from 'node:path';

export async function verifyProviderReconciliation({page,admin,agencyId,batchId,status,version,evidence,legacy=false}) {
  const result=await admin.query(`SELECT p.id,p.items,p.item_count,b.id AS batch_id,b.status,b.version
    FROM provider_import_review_conversions c JOIN provider_import_review_proposals p ON p.agency_id=c.agency_id AND p.id=c.proposal_id
    JOIN import_batches b ON b.agency_id=c.agency_id AND b.id=c.batch_id
    WHERE c.agency_id=$1 AND ${legacy?'b.id<>$2 AND b.status=\'draft\'':'b.id=$2'} ORDER BY p.created_at LIMIT 1`,[agencyId,batchId]);
  assert.equal(result.rowCount,1);
  const record=result.rows[0];
  const expectedBatch=record.batch_id;
  assert.equal(record.status,status);
  assert.equal(record.version,version);
  const center=page.locator('[data-staff-import-center]');
  const control=key=>center.locator('[data-import-read-focus="'+key+'"]');
  await page.reload();
  await page.locator('[data-staff-import-open]').click();
  await control('mode-claimwizard').click();
  const open=control('claimwizard-reconciliation-'+record.id);
  await open.waitFor();
  const calls=[];
  const observe=req=>{
    const url=new URL(req.url());
    if(url.pathname.startsWith('/v1/import-center/'))calls.push({method:req.method(),path:url.pathname});
  };
  const path='/v1/import-center/provider-sync-proposals/'+record.id+'/reconciliation';
  page.on('request',observe);
  try {
    const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===path),open.click()]);
    assert.equal(response.status(),200);
    assert.match(response.headers()['cache-control'],/no-store/);
    const request=response.request();
    assert.equal(request.method(),'GET');
    assert.deepEqual([...new URL(request.url()).searchParams],[['batchId',expectedBatch]]);
    const headers=await request.allHeaders();
    assert.equal(headers['x-ocs-agency-id'],agencyId);
    assert.ok(headers['x-ocs-expected-membership-id']);
    assert.ok(/(?:^|;\s*)__Host-ocs_session=/.test(headers.cookie??''));
    const value=await response.json();
    const classifications=legacy?[]:[
      {rowNumber:1,status:'new_candidate',included:true},
      {rowNumber:2,status:'new_candidate',included:false},
    ];
    const included=1, omitted=record.item_count-included;
    assert.deepEqual(value,{proposalId:record.id,batchId:expectedBatch,source:'ClaimWizard',batchStatus:status,batchVersion:version,
      evidence:legacy?'counts_only':'captured',proposalItemCount:record.item_count,includedCount:included,omittedCount:omitted,rows:classifications});
    const panel=center.locator('[data-claimwizard-reconciliation="'+record.id+'"]');
    await panel.waitFor();
    await page.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='claimwizard-reconciliation-result');
    const text=await panel.innerText();
    for(const stored of record.items){
      for(const secret of [stored.sourceRecordId,stored.customerName,stored.claimNumber].filter(Boolean)){
        assert.equal(text.includes(secret),false);
        assert.equal(JSON.stringify(value).includes(secret),false);
      }
    }
    const rows=panel.locator('[data-claimwizard-reconciliation-row]');
    assert.equal(await rows.count(),classifications.length);
    for(const row of classifications){
      const line=await panel.locator('[data-claimwizard-reconciliation-row="'+row.rowNumber+'"]').innerText();
      assert.match(line,/candidat/i);
      assert.match(line,row.included?/incluid/i:/omitid|excluid|fuera/i);
    }
    let expectedReads=1;
    if(legacy){
      await panel.getByText('Esta conversión histórica conserva los totales. El detalle por fila no está disponible.',{exact:true}).waitFor();
      assert.equal(await control('claimwizard-reconciliation-included').count(),0);
    } else if(status==='draft') {
      for(const width of [320,1024]){
        await page.setViewportSize({width,height:900});
        const size=await panel.evaluate(n=>[innerWidth,document.documentElement.scrollWidth,n.clientWidth,n.scrollWidth]);
        assert.equal(size[0],width);
        assert.equal(size[1],width);
        assert.ok(size[3]<=size[2]);
        await panel.screenshot({path:pathModule.join(evidence,'proposal-reconciliation-'+width+'.png'),animations:'disabled'});
      }
      for(const [filter,n] of [['included',1],['omitted',2]]){
        const [refreshed]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===path),
          control('claimwizard-reconciliation-'+filter).click()]);
        assert.equal(refreshed.status(),200);
        await panel.locator('[data-claimwizard-reconciliation-row="'+n+'"]').waitFor();
        assert.equal(await rows.count(),1);
        expectedReads++;
      }
    }
    await control('claimwizard-reconciliation-close').click();
    await panel.waitFor({state:'detached'});
    await open.waitFor();
    assert.equal(calls.filter(r=>r.path===path).length,expectedReads);
    assert.ok(calls.every(r=>r.method==='GET' && [path,'/v1/import-center/provider-sync-status','/v1/import-center/provider-sync-proposal-summaries'].includes(r.path)));
    return {status,version,evidence:value.evidence,included,omitted,classifiedRows:classifications.length,
      redacted:true,focused:true,reconciliationGets:expectedReads};
  } finally {page.off('request',observe);}
}
