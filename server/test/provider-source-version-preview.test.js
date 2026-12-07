import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {importReadFixture,syntheticImportRows} from './staff-import-center-api-fixture.js';
import {stageProviderImportReviewProposal} from '../imports/provider-import-review-repository.js';
import {seedClaimWizardSummaries} from './claimwizard-proposal-summary-fixture.js';

test('ClaimWizard declared revision comparison is scoped, optional, and follows applied and reversed lineage',async t=>{
  const f=await importReadFixture(t,{recordCount:4,draftCount:0});
  const other=await importReadFixture(t,{recordCount:0,draftCount:0});
  const [same,changed,undeclared,legacy]=f.applied.rows;
  await admin.query("UPDATE import_source_records SET source_version=NULL WHERE agency_id=$1 AND source_record_id=$2",[f.h.agency,legacy.sourceRecordId]);
  const items=[{...same,lossType:'fire'},{...changed,sourceVersion:'v2'},{...undeclared,sourceVersion:''},legacy,...syntheticImportRows(randomUUID())];
  const workers=new Map();
  async function stage(scope,candidates=items){
    if(!workers.has(scope.h.agency)){
      const seed=await seedClaimWizardSummaries(admin,scope.h.agency,scope.requester.id,2);
      workers.set(scope.h.agency,seed.worker);
    }
    const worker=workers.get(scope.h.agency);
    const {id}=await stageProviderImportReviewProposal({agencyId:scope.h.agency,database:admin,source:'ClaimWizard',items:candidates,
      workerRuntimeId:worker,pageKey:randomBytes(32).toString('hex'),snapshotGeneration:2,checkpointVersion:3});
    return '/v1/import-center/provider-sync-proposals/'+id+'/preview';
  }
  const url=await stage(f);
  async function preview(scope,route,compare=true){
    scope.h.setActor(scope.requester);
    return scope.h.app.inject({method:'POST',url:route,headers:{'if-match':'"3"',...(compare?{'x-ocs-source-version-comparison':'1'}:{})},
      payload:{checkpointVersion:3}});
  }
  const rows=async(scope,route,compare=true)=>{
    const response=await preview(scope,route,compare);
    assert.equal(response.statusCode,200,response.body);return response.json().rows;
  };
  const legacyResponse=await rows(f,url,false);
  assert.ok(legacyResponse.every(row=>!Object.hasOwn(row,'versionComparison')));
  const before=await rows(f,url);
  assert.deepEqual(before.map(r=>r.status),legacyResponse.map(r=>r.status));
  const expected=['same','changed','unknown','unknown',null];
  const comparisons=status=>expected.map(relation=>relation?{relation,batchStatus:status}:undefined);
  assert.deepEqual(before.map(r=>r.versionComparison),comparisons('applied'));
  assert.equal((await preview(other,url)).statusCode,404);
  assert.ok((await rows(other,await stage(other))).every(row=>!Object.hasOwn(row,'versionComparison')));
  const reverse=await f.produce('POST','batches/'+f.applied.batch.id+'/reverse',{reason:'Synthetic source-version check.'},3);
  assert.equal(reverse.status,200,JSON.stringify(reverse.body));
  const after=await rows(f,url);
  assert.deepEqual(after.map(r=>r.versionComparison),comparisons('reversed'));
  assert.deepEqual(after.slice(0,3).map(r=>r.status),['already_imported','new_candidate','already_imported']);
  const route=url.split('/').at(-2);
  const draft=await f.produce('POST','provider-sync-proposals/'+route+'/convert-reviewed',{
    checkpointVersion:3,snapshotGeneration:2,mappingVersion:1,rows:[{rowNumber:2,clientDecision:'create_new'}]},3);
  assert.equal(draft.status,201,JSON.stringify(draft.body));
  const newBatch='batches/'+draft.body.batchId;
  assert.equal((await f.produce('POST',newBatch+'/submit',{},1)).status,200);
  assert.equal((await f.produce('POST',newBatch+'/decision',{decision:'approve'},2,f.reviewer)).status,200);
  const originalRevision=await stage(f,[changed]);
  const compareOriginal=async()=>(await rows(f,originalRevision))[0].versionComparison;
  assert.deepEqual(await compareOriginal(),{relation:'changed',batchStatus:'applied'});
  assert.equal((await f.produce('POST',newBatch+'/reverse',{reason:'Synthetic multi-revision history.'},3)).status,200);
  assert.deepEqual(await compareOriginal(),{relation:'same',batchStatus:'reversed'});

});
