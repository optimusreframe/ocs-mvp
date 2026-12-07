import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import {stageProviderImportReviewProposal} from '../imports/provider-import-review-repository.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
export async function verifyProviderGeneration({page,admin,agencyId,evidence}){
  const worker=randomUUID();
  async function stage(generation,checkpoint,ids){
    return stageProviderImportReviewProposal({database:admin,agencyId,source:'ClaimWizard',workerRuntimeId:worker,
      pageKey:randomBytes(32).toString('hex'),snapshotGeneration:generation,checkpointVersion:checkpoint,
      items:ids.map(sourceRecordId=>({sourceRecordId})),exportEnd:{kind:'synthetic-claimwizard-full-export-end-v1',
        agencyId,scopeDigest:hash('synthetic full source'),generation,startCheckpoint:checkpoint,endCheckpoint:checkpoint,
        pageCount:1,rowCount:ids.length,pages:[{rowCount:ids.length,identityDigest:hash(JSON.stringify(ids))}]}});
  }
  const {rows:[{generation,checkpoint}]}=await admin.query(`SELECT max(snapshot_generation)+2 AS generation,
    max(checkpoint_version)+3 AS checkpoint FROM provider_import_review_proposals WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId]);
  const original=await stage(generation-1,checkpoint-2,['SYN-KEEP',...Array.from({length:26},(_,i)=>'SYN-OMITTED-'+i),'SYN-DUP','SYN-DUP']);
  await stage(generation,checkpoint-1,['SYN-KEEP']);
  await admin.query(`UPDATE provider_import_source_status SET snapshot_generation=$2,checkpoint_version=$3,status='ready',source_changed_at=NULL
    WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId,generation,checkpoint]);
  await page.reload();
  await page.locator('[data-staff-import-open]').click();
  const root=page.locator('[data-staff-import-center]');
  const control=key=>root.locator('[data-import-read-focus="'+key+'"]');
  const focus=key=>page.waitForFunction(key=>document.activeElement?.dataset.importReadFocus===key,key);
  await control('mode-claimwizard').click();
  await control('cw-absences-open').click();
  await focus('cw-absences-result');
  const comparison=root.locator('[data-claimwizard-absences]');
  assert.equal(await comparison.locator('li').count(),25);
  assert.ok((await comparison.innerText()).includes(original.id));
  assert.equal((await comparison.innerText()).includes('SYN-OMITTED'),false);
  await control('cw-absences-next').click();await focus('cw-absences-result');
  assert.equal(await comparison.locator('li').count(),1);
  await comparison.screenshot({path:path.join(evidence,'claimwizard-absences.png'),animations:'disabled'});
  await control('cw-absences-previous').click();await focus('cw-absences-result');
  assert.equal(await comparison.locator('li').count(),25);
  await control('cw-absences-close').click();await focus('cw-absences-open');
  await control('cw-generation-prepare').click();
  await focus('cw-generation-confirm');
  await control('cw-generation-cancel').click();await focus('cw-generation-prepare');
  const pending=async()=>(await admin.query(`SELECT count(*)::int AS count FROM provider_import_sync_restart_requests
    WHERE agency_id=$1 AND source='ClaimWizard' AND expected_checkpoint_version=$2`,[agencyId,checkpoint])).rows[0].count;
  assert.equal(await pending(),0);
  await control('cw-generation-prepare').click();
  await focus('cw-generation-confirm');
  await page.screenshot({path:path.join(evidence,'claimwizard-next-generation.png'),animations:'disabled'});
  const reply=page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/import-center/provider-sync-restart-requests');
  await control('cw-generation-confirm').click();
  const response=await reply;
  assert.equal(response.status(),200);assert.equal((await response.request().allHeaders())['if-match'],'"'+checkpoint+'"');
  assert.deepEqual(response.request().postDataJSON(),{source:'ClaimWizard',expectedCheckpointVersion:checkpoint});
  await focus('cw-generation-receipt');assert.equal(await pending(),1);
  await control('refresh').click();
  await root.getByText('Pendiente',{exact:true}).first().waitFor();
  assert.equal(await control('cw-generation-prepare').count(),0);
  return {confirmed:1,pendingAfterRefresh:true,keyboardFocus:true,absences:{firstPage:25,secondPage:1,previousPage:true}};
}
