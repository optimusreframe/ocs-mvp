import assert from 'node:assert/strict';
import path from 'node:path';

export async function verifyProviderPartialWorklist({page,admin,agencyId,batchId,evidence}) {
  const partial=(await admin.query('SELECT proposal_id FROM provider_import_review_conversions WHERE agency_id=$1 AND batch_id=$2',
    [agencyId,batchId])).rows[0].proposal_id;
  const complete=(await admin.query(`SELECT p.id FROM provider_import_review_proposals p
    JOIN provider_import_review_conversions c ON c.agency_id=p.agency_id AND c.proposal_id=p.id
    JOIN import_batches b ON b.agency_id=c.agency_id AND b.id=c.batch_id
    WHERE p.agency_id=$1 AND p.source='ClaimWizard' AND p.item_count=b.item_count ORDER BY p.created_at DESC LIMIT 1`,[agencyId])).rows[0].id;
  const pending=(await admin.query(`SELECT p.id FROM provider_import_review_proposals p WHERE p.agency_id=$1 AND p.source='ClaimWizard'
    AND NOT EXISTS(SELECT 1 FROM provider_import_review_conversions c WHERE c.agency_id=p.agency_id AND c.proposal_id=p.id)
    ORDER BY p.created_at DESC,p.id DESC LIMIT 1`,[agencyId])).rows[0].id;
  const center=page.locator('[data-staff-import-center]');
  const control=key=>center.locator('[data-import-read-focus="'+key+'"]');
  const row=id=>center.locator('[data-claimwizard-proposal="'+id+'"]');
  const focus=(key)=>page.waitForFunction(k=>document.activeElement?.dataset.importReadFocus===k,key);
  const summaries='/v1/import-center/provider-sync-proposal-summaries';
  const reconciliation='/v1/import-center/provider-sync-proposals/'+partial+'/reconciliation';
  const requests=[];
  const collect=req=>{
    const url=new URL(req.url());
    if(url.pathname.startsWith('/v1/import-center/'))requests.push({method:req.method(),path:url.pathname,selection:url.searchParams.get('selection')});
  };
  async function load(key,selection){
    const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===summaries),control(key).click()]);
    assert.equal(response.status(),200);
    const query=new URL(response.url()).searchParams;
    assert.equal(query.get('source'),'ClaimWizard');
    assert.equal(query.get('selection'),selection);
    assert.equal(query.has('cursor'),false);
    return response.json();
  }
  page.on('request',collect);
  try {
    await page.reload();
    await page.locator('[data-staff-import-open]').click();
    const all=await load('mode-claimwizard',null);
    for(const id of [partial,complete,pending]){
      assert.ok(all.items.some(r=>r.id===id));
      await row(id).waitFor();
    }
    assert.equal(await control('claimwizard-selection-all').getAttribute('aria-pressed'),'true');
    assert.ok(requests.every(r=>r.selection===null));
    const active=await load('claimwizard-selection-partial','partial');
    assert.deepEqual(active.items.map(r=>r.id),[partial]);
    assert.equal(active.nextCursor,null);
    await row(partial).waitFor();
    assert.equal(await row(complete).count(),0);
    assert.equal(await row(pending).count(),0);
    assert.equal(await control('claimwizard-selection-partial').getAttribute('aria-pressed'),'true');
    await focus('claimwizard-selection-partial');
    const widths=[];
    for(const width of [320,1024]){
      await page.setViewportSize({width,height:900});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await control('claimwizard-selection-partial').scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(evidence,'claimwizard-partial-worklist-'+width+'.png'),animations:'disabled'});
      widths.push(width);
    }
    const beforeDetail=requests.length;
    const [detail]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===reconciliation),
      control('claimwizard-reconciliation-'+partial).click()]);
    assert.equal(detail.status(),200);
    assert.equal(new URL(detail.url()).searchParams.get('batchId'),batchId);
    const body=await detail.json();
    assert.equal(body.evidence,'captured');
    assert.equal(body.batchId,batchId);
    assert.equal(body.includedCount,1);
    assert.equal(body.omittedCount,1);
    await center.locator('[data-claimwizard-reconciliation="'+partial+'"]').waitFor();
    await focus('claimwizard-reconciliation-result');
    const returned=await load('claimwizard-reconciliation-close','partial');
    assert.deepEqual(returned.items.map(r=>r.id),[partial]);
    await row(partial).waitFor();
    assert.equal(await control('claimwizard-selection-partial').getAttribute('aria-pressed'),'true');
    await focus('claimwizard-reconciliation-'+partial);
    assert.ok(requests.slice(beforeDetail).filter(r=>r.path===summaries).every(r=>r.selection==='partial'));
    const restored=await load('claimwizard-selection-all',null);
    for(const id of [partial,complete,pending]){
      assert.ok(restored.items.some(r=>r.id===id));
      await row(id).waitFor();
    }
    assert.equal(await control('claimwizard-selection-all').getAttribute('aria-pressed'),'true');
    assert.ok(requests.every(r=>r.method==='GET'));
    return {requestedOnlyOnSelection:true,partialConvertedVisible:true,completeAndPendingHidden:true,
      reconciliationPreservedSelection:true,allRestored:true,widths,writes:0};
  } finally {page.off('request',collect);}
}
