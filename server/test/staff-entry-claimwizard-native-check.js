import assert from 'node:assert/strict';
import path from 'node:path';
import { seedClaimWizardSummaries } from './claimwizard-proposal-summary-fixture.js';

export async function verifyStaffClaimWizard({page,admin,agencyId,actorId,membershipId,evidence}) {
  const seed = await seedClaimWizardSummaries(admin,agencyId,actorId,26);
  await page.reload();
  await page.locator('[data-staff-import-open]').click();
  const root = page.locator('[data-staff-import-center]');
  const control = key => root.locator('[data-import-read-focus="'+key+'"]');
  const rows = root.locator('[data-claimwizard-proposal]');
  const calls = [];
  const observe = request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/v1/')) calls.push({method:request.method(),path:url.pathname,query:url.searchParams});
  };
  const summaryPath='/v1/import-center/provider-sync-proposal-summaries';
  const statusPath='/v1/import-center/provider-sync-status';
  async function load(button) {
    const reply = page.waitForResponse(res=>new URL(res.url()).pathname===summaryPath);
    await button.click();
    const res = await reply;
    assert.equal(res.status(),200);
    assert.equal(res.headers()['cache-control'],'private, no-store');
    const text = await res.text();
    for (const value of [seed.privateMarker,seed.worker]) assert.equal(text.includes(value),false);
    const body = JSON.parse(text);
    for (const row of body.items) assert.deepEqual(Object.keys(row).sort(),
      ['id','source','checkpointVersion','snapshotGeneration','itemCount','status','createdAt','conversion'].sort());
    return body;
  }
  await page.locator('[data-staff-import-center][aria-busy="false"]').waitFor();
  await control('mode-claimwizard').waitFor();
  page.on('request',observe);
  try {
    const first = await load(control('mode-claimwizard'));
    assert.deepEqual(first.items.map(x=>x.id),seed.ids.slice(0,25));
    await root.locator('[data-claimwizard-linked-batch="'+seed.batch+'"]').waitFor();
    await root.locator('[data-claimwizard-status="ready"]').waitFor();
    await root.locator('[data-claimwizard-attempt="succeeded"]').waitFor();
    assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.claimwizardProposal)),seed.ids.slice(0,25));
    assert.equal((await root.innerText()).includes(seed.privateMarker),false);
    const focusResult = () => page.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='result');
    await focusResult();
    const widths = [];
    for (const width of [1024,320]) {
      await page.setViewportSize({width,height:850});
      const measure = await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth}));
      assert.equal(measure.viewport,width);
      assert.ok(measure.scroll<=width,JSON.stringify(measure));
      widths.push(measure);
      await rows.first().evaluate(row=>row.scrollIntoView({block:'start'}));
      await page.screenshot({path:path.join(evidence,'claimwizard-'+width+'.png'),animations:'disabled'});
    }
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(()=>document.activeElement!==document.body && document.activeElement.matches('a[href],button,input,select,textarea,[tabindex="0"]')));
    const next = await load(control('claimwizard-more'));
    assert.deepEqual(next.items.map(x=>x.id),seed.ids.slice(-1));
    await rows.locator('[data-claimwizard-proposal-state="stale"]').waitFor();
    assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.claimwizardProposal)),seed.ids.slice(-1));
    assert.equal(next.nextCursor,null);
    assert.equal(await control('claimwizard-preview-'+seed.ids.at(-1)).count(),0);
    const back = await load(control('claimwizard-previous'));
    assert.deepEqual(back.items.map(x=>x.id),seed.ids.slice(0,25));
    await root.locator('[data-claimwizard-linked-batch="'+seed.batch+'"]').waitFor();
    const linkedPath='/v1/import-center/lineage';
    const lineage=page.waitForResponse(res=>new URL(res.url()).pathname===linkedPath);
    await control('claimwizard-records-'+seed.ids[0]).click();
    const response=await lineage;
    assert.equal(response.status(),200);
    assert.deepEqual(await response.json(),{items:[],nextCursor:null});
    const filter=new URL(response.url()).searchParams;
    assert.equal(filter.get('source'),'ClaimWizard');
    assert.equal(filter.get('batchId'),seed.batch);
    await root.getByText('No hay registros autorizados para los filtros aplicados.',{exact:true}).waitFor();
    assert.equal(await root.locator('[data-import-record-batch-id]').count(),0);
    assert.equal(await rows.count(),0);
    const returned=await load(control('mode-claimwizard'));
    assert.deepEqual(returned.items.map(x=>x.id),seed.ids.slice(0,25));
    await root.locator('[data-claimwizard-linked-batch="'+seed.batch+'"]').waitFor();
    assert.equal(await control('claimwizard-preview-'+seed.ids[0]).count(),0,'A converted proposal only offers its linked batch');
    const candidate=seed.ids[1];
    const previewPath='/v1/import-center/provider-sync-proposals/'+candidate+'/preview';
    const effects=async()=>(await admin.query(`SELECT
      (SELECT count(*)::int FROM import_batches WHERE agency_id=$1) AS batches,
      (SELECT count(*)::int FROM provider_import_review_conversions WHERE agency_id=$1) AS conversions,
      (SELECT count(*)::int FROM import_source_records WHERE agency_id=$1) AS lineage`,[agencyId])).rows[0];
    const beforePreview=await effects();
    const previewStart=calls.length;
    assert.equal(calls.some(r=>r.method==='POST'),false);
    const received=page.waitForResponse(res=>new URL(res.url()).pathname===previewPath);
    await control('claimwizard-preview-'+candidate).click();
    const preview=await received;
    assert.equal(preview.status(),200);
    assert.match(preview.headers()['cache-control'],/no-store/);
    const request=preview.request(),headers=await request.allHeaders();
    assert.equal(request.method(),'POST');
    assert.deepEqual(request.postDataJSON(),{checkpointVersion:3});
    assert.equal(headers['if-match'],'"3"');
    assert.equal(headers['x-ocs-agency-id'],agencyId);
    assert.equal(headers['x-ocs-expected-membership-id'],membershipId);
    assert.ok(/(?:^|;\s*)__Host-ocs_session=/.test(headers.cookie??''),'The preview uses the opaque Staff session');
    assert.equal(headers['idempotency-key'],undefined);
    assert.equal(headers['x-ocs-demo-actor'],undefined);
    const raw=await preview.json();
    assert.equal(raw.rows.length,1);
    assert.equal(raw.rows[0].status,'invalid');
    assert.equal(raw.rows[0].sourceRecordId,seed.privateMarker);
    assert.equal(raw.counts.invalid,1);
    const panel=root.locator('[data-claimwizard-proposal-preview="'+candidate+'"]');
    const classification=panel.locator('[data-claimwizard-preview-row="1"]');
    await classification.waitFor();
    assert.match(await classification.innerText(),/inválid|no válid/i);
    assert.equal((await panel.innerText()).includes(seed.privateMarker),false);
    await page.waitForFunction(()=>document.activeElement?.dataset.importReadFocus==='claimwizard-preview-result');
    await panel.screenshot({path:path.join(evidence,'claimwizard-explicit-preview-320.png'),animations:'disabled'});
    const checked=calls.slice(previewStart);
    const at=checked.findIndex(r=>r.path===previewPath);
    for(const side of [checked.slice(0,at),checked.slice(at+1)]) {
      for(const path of [summaryPath,statusPath,'/v1/agency/my-capabilities']) {
        assert.ok(side.some(r=>r.path===path && r.method==='GET'),'Missing preview read: '+path);
      }
    }
    await control('claimwizard-preview-close').click();
    await panel.waitFor({state:'detached'});
    assert.deepEqual(await effects(),beforePreview);
    const staleButton=control('claimwizard-preview-'+candidate);
    await staleButton.waitFor();
    // The button came from the previous source status. The fresh preflight must retire it.
    await admin.query(`UPDATE provider_import_source_status SET status='source_changed',source_changed_at=now(),updated_at=now()
      WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId]);
    try {
      await staleButton.click();
      await root.locator('[data-import-read-focus="result"][role="alert"]').waitFor();
      assert.equal(await panel.count(),0);
      assert.equal((await root.innerText()).includes(seed.privateMarker),false);
    } finally {
      await admin.query(`UPDATE provider_import_source_status SET status='ready',source_changed_at=NULL,updated_at=now()
        WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId]);
    }
    assert.deepEqual(await effects(),beforePreview);
    await page.getByRole('button',{name:'Volver al perfil',exact:true}).click();
    await page.locator('[data-staff-agency-profile]').waitFor();
    assert.equal(await rows.count(),0);
    assert.equal(await page.locator('[data-claimwizard-status]').count(),0);
    const reads = calls.filter(r=>r.path.startsWith('/v1/import-center/'));
    assert.ok(reads.some(r=>r.path===statusPath));
    assert.deepEqual(reads.filter(r=>r.method!=='GET').map(r=>[r.method,r.path]),[['POST',previewPath]]);
    assert.ok(reads.every(r=>r.path===previewPath || r.method==='GET' && [statusPath,summaryPath,linkedPath].includes(r.path)),
      JSON.stringify(reads.map(r=>r.method+' '+r.path)));
    const pages = reads.filter(r=>r.path===summaryPath);
    assert.deepEqual(pages.slice(0,4).map(p=>p.query.get('cursor')),[null,first.nextCursor,null,null]);
    assert.ok(pages.slice(4).every(p=>p.query.get('cursor')===null));
    assert.ok(pages.every(p=>p.query.get('source')==='ClaimWizard'));
    return {firstPage:25,secondPage:1,status:'ready',lastAttempt:'succeeded',stale:true,linkedBatch:true,
      linkedDraftEmpty:true,preview:{posts:1,classification:raw.rows[0].status,sourceChangeRejected:true,converted:0,databaseUnchanged:true},summaryReads:pages.length,privateValuesAbsent:true,keyboardFocus:true,retiredOnExit:true,widths};
  } finally {
    page.off('request',observe);
  }
}
