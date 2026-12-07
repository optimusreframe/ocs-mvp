import test from 'node:test';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {randomBytes,randomUUID} from 'node:crypto';
import {admin} from './staff-shared-view-api-fixture.js';
import {importReadFixture,syntheticImportRows} from './staff-import-center-api-fixture.js';
import {seedClaimWizardSummaries} from './claimwizard-proposal-summary-fixture.js';
import {stageProviderImportReviewProposal} from '../imports/provider-import-review-repository.js';

// Synthetic full exports. An explicit deletion notice is held for review before
// projection. Its meaning in a real source remains an agency contract decision.
function compareCuts(previous,current) {
  assert.ok(previous.complete && current.complete);
  assert.equal(previous.agency,current.agency);
  assert.equal(previous.scope,current.scope);
  assert.ok(current.revision>previous.revision);
  const groups=new Map();
  for(const [side,cut] of [['previous',previous],['current',current]]) {
    for(const event of cut.events) {
      const id=event.row.sourceRecordId;
      assert.ok(id);
      assert.ok(['record','deletion_notice'].includes(event.kind));
      if(!groups.has(id)) groups.set(id,{previous:[],current:[]});
      groups.get(id)[side].push(event);
    }
  }
  const decisions=new Map();
  for(const [id,{previous:before,current:after}] of groups) {
    let decision;
    if(before.length>1 || after.length>1) decision='duplicate';
    else if(!after.length) decision='absent';
    else if(after[0].kind==='deletion_notice') decision='deletion_review';
    else if(!before.length) decision='new';
    else decision=isDeepStrictEqual(before[0],after[0])?'unchanged':'changed';
    decisions.set(id,decision);
  }
  return decisions;
}

test('ClaimWizard synthetic complete cuts reconcile by identity, replay once, and reverse only the selected new claim',async t=>{
  const f=await importReadFixture(t,{recordCount:0,draftCount:0});
  const {agency}=f.h;
  const {worker}=await seedClaimWizardSummaries(admin,agency,f.requester.id,2);
  const initialRows=syntheticImportRows(randomUUID(),4);
  const [stable,changed,missing,retired]=initialRows;
  const [repeated,added]=syntheticImportRows(randomUUID(),2);
  const record=row=>({kind:'record',row});
  const first={agency,scope:'synthetic-full',revision:1,complete:true,events:initialRows.map(record)};
  const second={...first,revision:2,events:[
    record(repeated),record({...changed,sourceVersion:'v2',lossType:'fire'}),record(added),record(stable),
    {kind:'deletion_notice',row:retired},record({...repeated})
  ]};
  const expected=new Map([[stable.sourceRecordId,'unchanged'],[changed.sourceRecordId,'changed'],
    [missing.sourceRecordId,'absent'],[retired.sourceRecordId,'deletion_review'],[repeated.sourceRecordId,'duplicate'],[added.sourceRecordId,'new']]);
  assert.deepEqual(compareCuts(first,second),expected);
  for(const altered of [{complete:false},{scope:'partial'},{agency:randomUUID()},{revision:1}])
    assert.throws(()=>compareCuts(first,{...second,...altered}));
  const claims=async()=>(await admin.query('SELECT id,claim_number,loss_type,version FROM claims WHERE agency_id=$1 ORDER BY id',[agency])).rows;
  async function agencyRecords() {
    const state={};
    for(const table of ['claims','clients','properties','policyholders','claim_policyholders']) {
      const result=await admin.query(`SELECT to_jsonb(r) AS data FROM ${table} r WHERE agency_id=$1 ORDER BY to_jsonb(r)`,[agency]);
      state[table]=result.rows;
    }
    return state;
  }
  const initial=await stageProviderImportReviewProposal({agencyId:agency,source:'ClaimWizard',database:admin,
    workerRuntimeId:worker,pageKey:randomBytes(32).toString('hex'),snapshotGeneration:2,checkpointVersion:3,items:initialRows});
  const initialReview=await f.produce('POST','provider-sync-proposals/'+initial.id+'/convert-reviewed',{
    checkpointVersion:3,snapshotGeneration:2,mappingVersion:1,
    rows:initialRows.map((row,index)=>({rowNumber:index+1,clientDecision:'create_new'}))
  },3);
  assert.equal(initialReview.status,201,JSON.stringify(initialReview.body));
  const initialBatch='batches/'+initialReview.body.batchId;
  assert.equal((await f.produce('POST',initialBatch+'/submit',{},1)).status,200);
  assert.equal((await f.produce('POST',initialBatch+'/decision',{decision:'approve'},2,f.reviewer)).status,200);
  await admin.query("UPDATE provider_import_source_status SET snapshot_generation=3,checkpoint_version=4 WHERE agency_id=$1 AND source='ClaimWizard'",[agency]);
  const baseline=await claims(),baselineRecords=await agencyRecords();
  const stage={agencyId:agency,source:'ClaimWizard',database:admin,workerRuntimeId:worker,pageKey:randomBytes(32).toString('hex'),
    snapshotGeneration:3,checkpointVersion:4,items:second.events.filter(e=>e.kind==='record').map(e=>e.row)};
  const proposal=await stageProviderImportReviewProposal(stage);
  const replay=await stageProviderImportReviewProposal(stage);
  assert.equal(replay.id,proposal.id);assert.equal(replay.duplicate,true);
  const base='provider-sync-proposals/'+proposal.id;
  const preview=await f.produce('POST',base+'/preview',{checkpointVersion:4},4);
  assert.equal(preview.status,200,JSON.stringify(preview.body));
  assert.deepEqual(preview.body.rows.map(r=>r.status),['conflict','already_imported','new_candidate','already_imported','conflict']);
  const selection={snapshotGeneration:3,checkpointVersion:4,mappingVersion:1,
    rows:[{rowNumber:3,clientDecision:'create_new'}]};
  const intent=randomUUID();
  const convert=async()=>{
    f.h.setActor(f.requester);
    const res=await f.h.app.inject({method:'POST',url:'/v1/import-center/'+base+'/convert-reviewed',
      headers:{'idempotency-key':intent,'if-match':'"4"'},payload:selection});
    return {status:res.statusCode,body:res.json()};
  };
  const converted=await convert();assert.equal(converted.status,201,JSON.stringify(converted.body));
  const batch=converted.body.batchId;
  const retried=await convert();assert.equal(retried.status,201,JSON.stringify(retried.body));
  assert.equal(retried.body.batchId,batch);
  assert.deepEqual(await claims(),baseline);
  assert.equal((await f.produce('POST','batches/'+batch+'/submit',{},1)).status,200);
  assert.equal((await f.produce('POST','batches/'+batch+'/decision',{decision:'approve'},2,f.reviewer)).status,200);
  const applied=await claims();
  assert.deepEqual(applied.filter(row=>row.claim_number!==added.claimNumber),baseline);
  assert.equal(applied.filter(row=>row.claim_number===added.claimNumber).length,1);
  assert.deepEqual(compareCuts(first,second),expected);
  assert.equal((await f.produce('POST','batches/'+batch+'/reverse',{reason:'Synthetic cutover recovery.'},3)).status,200);
  assert.deepEqual(await claims(),baseline);
  assert.deepEqual(await agencyRecords(),baselineRecords);
  assert.equal((await admin.query("SELECT 1 FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='import_batch.reversed'",[agency,batch])).rowCount,1);
  assert.equal((await admin.query('SELECT status FROM import_batches WHERE agency_id=$1 AND id=$2',[agency,batch])).rows[0].status,'reversed');
});
