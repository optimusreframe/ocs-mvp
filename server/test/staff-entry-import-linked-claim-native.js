import assert from 'node:assert/strict';

export async function verifyStaffImportLinkedClaim({tab,origin,admin,agencyId,actor,batch,sourceRow,claim,reversed=false}) {
  const page=await tab.context().newPage();
  const reads=[];
  const observe=res=>{
    const req=res.request(), path=new URL(req.url()).pathname;
    if(path.startsWith('/v1/')) reads.push({path,status:res.status(),method:req.method(),
      membership:req.headers()['x-ocs-expected-membership-id']});
  };
  page.on('response',observe);
  page.setDefaultTimeout(12000);
  const center=page.locator('[data-staff-import-center]');
  const row=center.locator('[data-import-record-batch-id="'+batch.id+'"][data-import-source-record-id="'+sourceRow.sourceRecordId+'"]');
  const open=row.getByRole('button',{name:'Abrir expediente',exact:true});
  const path='/v1/claims/'+claim.claim_id+'/summary';
  async function history() {
    await page.goto(origin);
    await page.locator('[data-staff-import-open]').click();
    await center.locator('[data-import-read-focus="batch-records-'+batch.id+'"]').click();
    await row.waitFor();
  }
  try {
    await history();
    if(reversed){
      await row.getByRole('heading',{name:'Referencia retirada por reversión'}).waitFor();
      assert.equal(await open.count(),0);
      const body=await row.innerText();
      for(const value of [sourceRow.claimNumber,sourceRow.customerName,claim.claim_id,claim.client_id])assert.equal(body.includes(value),false);
      assert.equal(reads.some(r=>r.path===path),false);
      return {reversedReference:true,removedLink:true,redacted:true};
    }
    await open.waitFor();
    const withdrawal=await admin.query("UPDATE memberships SET role='assistant',version=version+1 WHERE agency_id=$1 AND id=$2 AND role='agency_admin'",[agencyId,actor.membershipId]);
    assert.equal(withdrawal.rowCount,1);
    try {
      const capReply=page.waitForResponse(res=>new URL(res.url()).pathname==='/v1/agency/my-capabilities');
      await open.click();
      const cap=await capReply;
      assert.equal(cap.status(),200);
      assert.equal((await cap.json()).role,'assistant');
      await page.waitForFunction(()=>document.querySelector('[data-staff-agency-profile]') ||
        document.querySelector('[data-staff-import-center][aria-busy="false"] [role="alert"]'));
      await row.waitFor({state:'detached'});
      await page.waitForFunction(()=>!document.body.textContent.includes('Abrir expediente'));
      assert.equal(await page.locator('[data-staff-claim-summary]').count(),0);
      assert.equal((await page.locator('body').innerText()).includes(sourceRow.customerName),false);
      assert.equal(reads.some(r=>r.path===path),false);
    } finally {
      await admin.query("UPDATE memberships SET role='agency_admin',version=version+1 WHERE agency_id=$1 AND id=$2 AND role='assistant'",[agencyId,actor.membershipId]);
    }
    await history();
    await open.click();
    const summary=page.locator('[data-staff-claim-summary="'+claim.claim_id+'"]');
    await summary.waitFor();
    const label=await summary.innerText();
    for(const value of [sourceRow.claimNumber,sourceRow.customerName,sourceRow.lossDate])assert.ok(label.includes(value),value);
    assert.equal(await center.count(),0);
    const back=page.locator('[data-staff-import-history-back]');
    const reloaded=page.waitForResponse(res=>new URL(res.url()).pathname==='/v1/import-center/lineage');
    await back.click();
    assert.equal((await reloaded).status(),200);
    await open.waitFor();
    await page.waitForFunction(key=>document.activeElement?.dataset.importReadFocus===key,
      'claim-'+batch.id+'-'+sourceRow.sourceRecordId);
    assert.equal(await summary.count(),0);
    assert.ok(reads.some(r=>r.path===path && r.status===200 && r.membership===actor.membershipId));
    assert.ok(reads.filter(r=>r.path.startsWith('/v1/import-center/')).every(r=>r.membership===actor.membershipId));
    assert.ok(reads.every(r=>r.method==='GET'));
    return {activeSummary:true,reloadedHistoryAndRestoredFocus:true,withdrawnBeforeNavigation:true,scopedReads:true};
  } finally {
    await page.close();
  }
}
