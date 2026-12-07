import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {admin} from './staff-shared-view-api-fixture.js';
import {importReadFixture} from './staff-import-center-api-fixture.js';
import {seedClaimWizardSummaries} from './claimwizard-proposal-summary-fixture.js';
import {stageProviderImportReviewProposal} from '../imports/provider-import-review-repository.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const command = fileURLToPath(new URL('../../scripts/review-claimwizard-coverage.mjs',import.meta.url));
function review(previous,current) {
  const run=spawnSync(process.execPath,[command],{input:JSON.stringify({previous,current}),encoding:'utf8',timeout:15000});
  assert.ifError(run.error);
  const report=JSON.parse(run.stdout);
  assert.equal(run.status,report.status==='reviewed'?0:1);
  return report;
}

test('only comparable complete ClaimWizard generations disclose missing ordinal references for review',async t=>{
  const f=await importReadFixture(t,{recordCount:0,draftCount:0});
  const agencyId=f.h.agency;
  const {worker}=await seedClaimWizardSummaries(admin,agencyId,f.requester.id,2);
  // The synthetic producer declares its full range before the consumer stages any pages.
  const first=[['synthetic-stable','synthetic-missing','synthetic-ambiguous'],['synthetic-ambiguous','synthetic-last']];
  const second=[['synthetic-stable'],['synthetic-last']];
  const receipt=(generation,startCheckpoint,pages)=>({
    kind:'synthetic-claimwizard-full-export-end-v1',agencyId,scopeDigest:hash('synthetic/full-agency/filters-v1'),
    generation,startCheckpoint,endCheckpoint:startCheckpoint+pages.length-1,pageCount:pages.length,rowCount:pages.flat().length,
    pages:pages.map(ids=>({rowCount:ids.length,identityDigest:hash(JSON.stringify(ids))}))
  });
  const previous=receipt(3,7,first),current=receipt(4,10,second);
  function stage(cut,index,ids,pageKey=randomBytes(32).toString('hex')){
    return stageProviderImportReviewProposal({database:admin,agencyId,source:'ClaimWizard',pageKey,
      workerRuntimeId:worker,snapshotGeneration:cut.generation,checkpointVersion:cut.startCheckpoint+index,
      items:ids.map(sourceRecordId=>({sourceRecordId}))});
  }
  const blocked=(a,b,reason)=>assert.deepEqual(review(a,b),{status:'unverified',reason});
  const original=await stage(previous,0,first[0]);
  await stage(previous,1,first[1]);
  await stage(current,0,second[0]);
  blocked(previous,current,'staged_page_count_mismatch');
  const key=randomBytes(32).toString('hex');
  const last=await stage(current,1,second[1],key);
  blocked(previous,current,'current_cut_not_at_committed_head');
  await admin.query(`UPDATE provider_import_source_status SET snapshot_generation=$2,checkpoint_version=$3
    WHERE agency_id=$1 AND source='ClaimWizard'`,[agencyId,current.generation,current.endCheckpoint+1]);
  const expected={status:'reviewed',previousGeneration:3,currentGeneration:4,
    absentForReview:[{proposalId:original.id,rowNumber:2}],ambiguousMissing:1};
  assert.deepEqual(review(previous,current),expected);
  const retry=await stage(current,1,second[1],key);
  assert.equal(retry.duplicate,true);assert.equal(retry.id,last.id);
  assert.deepEqual(review(previous,current),expected);
  blocked(previous,{...current,scopeDigest:hash('filtered subset')},'scope_mismatch');
  blocked(previous,{...current,agencyId:randomUUID()},'scope_mismatch');
  blocked(previous,{...current,kind:'page'},'missing_terminal_record');
  blocked(current,previous,'unordered_cuts');
  blocked(previous,{...current,pages:current.pages.slice(0,1)},'incomplete_page_range');
  blocked(previous,{...current,rowCount:3},'row_count_mismatch');
  blocked(previous,receipt(4,10,[second[1],second[0]]),'staged_identity_mismatch');
  blocked(previous,receipt(4,9,second),'staged_page_mismatch');
  blocked({...previous,scopeDigest:[previous.scopeDigest]},current,'invalid_scope');
  blocked({...previous,kind:'page'},current,'missing_terminal_record');
  blocked(previous,receipt(4,10,[]),'incomplete_page_range');
  const foreign=randomUUID();
  blocked({...previous,agencyId:foreign},{...current,agencyId:foreign},'staged_page_count_mismatch');
  await stage(current,1,['synthetic-extra']);
  blocked(previous,current,'staged_page_count_mismatch');
});
