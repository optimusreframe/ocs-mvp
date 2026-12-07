import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {correctionFixture} from './provider-exception-correction-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {syntheticImportRows} from './staff-import-center-api-fixture.js';
import {providerExceptionCorrection} from '../imports/provider-exception-correction.js';

test('An unconverted recorded exception is explicitly corrected once against the reordered applied identity and survives reversal',async t=>{
  const f=await correctionFixture(t);
  assert.equal((await f.correct('GET')).statusCode,404);
  const admission=await f.admit();
  const pending=await f.correct('GET');assert.equal(pending.statusCode,200,pending.body);
  assert.deepEqual(pending.json(),{proposalId:f.proposalId,rowNumber:1,state:'pending',pendingReason:'awaiting_verification',
    targetProposalId:null,targetBatchId:null,targetRowNumber:null,targetBatchVersion:null,targetSnapshotGeneration:null,targetCheckpointVersion:null,
    correctedBy:null,correctedAt:null});
  const decision=await f.target();
  assert.equal((await f.correct('PUT',{...decision,targetBatchVersion:2})).statusCode,412);
  const [a,b]=await Promise.all([f.correct('PUT',decision,f.reviewer),f.correct('PUT',decision,f.reviewer)]);
  assert.equal(a.statusCode,200,a.body);assert.deepEqual(b.json(),a.json());
  const receipt=a.json();
  assert.deepEqual(receipt,{...decision,proposalId:f.proposalId,rowNumber:1,state:'corrected',pendingReason:null,targetRowNumber:2,
    targetSnapshotGeneration:2,targetCheckpointVersion:4,correctedBy:f.reviewer.id,correctedAt:receipt.correctedAt});
  assert.ok(Number.isFinite(Date.parse(receipt.correctedAt)));
  assert.equal((await f.produce('POST','batches/'+decision.targetBatchId+'/reverse',{reason:'Synthetic source correction rehearsal.'},3)).status,200);
  assert.deepEqual((await f.correct('GET')).json(),receipt);
  assert.deepEqual((await f.correct('PUT',decision)).json(),receipt);
  assert.equal((await f.correct('PUT',{...decision,targetBatchId:randomUUID()})).statusCode,409);
  assert.deepEqual((await f.send('GET',1)).json(),admission);
  const evidence=await admin.query(`SELECT r.corrected_membership_id,a.changes FROM provider_import_exception_corrections r
    JOIN audit_events a ON a.object_id=r.id AND a.agency_id=r.agency_id AND a.event_type='import_batch.review_exception_corrected'
    WHERE r.agency_id=$1 AND r.proposal_id=$2`,[f.h.agency,f.proposalId]);
  assert.deepEqual(evidence.rows,[{corrected_membership_id:f.reviewer.membershipId,changes:{}}]);
  assert.equal((await admin.query('SELECT 1 FROM provider_import_review_conversions WHERE agency_id=$1 AND proposal_id=$2',[f.h.agency,f.proposalId])).rowCount,0);
});

test('Unusable or repeated original identities expose a closed pending reason and retain the original exception',async t=>{
  const f=await correctionFixture(t),rows=f.rows;
  delete rows[0].sourceRecordId;
  rows[2].sourceRecordId=rows[1].sourceRecordId;
  await admin.query('UPDATE provider_import_review_proposals SET items=$3 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.proposalId,JSON.stringify(rows)]);
  await f.admit();await f.admit(2,'conflict');
  for(const [row,reason] of [[1,'unusable_source_identity'],[2,'ambiguous_source_identity']]){
    const r=await f.correct('GET',undefined,f.requester,row);
    assert.equal(r.statusCode,200,r.body);assert.equal(r.json().pendingReason,reason);
    const body={targetProposalId:randomUUID(),targetBatchId:randomUUID(),targetBatchVersion:3};
    assert.equal((await f.correct('PUT',body,f.requester,row)).statusCode,409);
    assert.deepEqual((await f.correct('GET',undefined,f.requester,row)).json(),r.json());
  }
});

test('Correction rejects equal revisions, omitted or mismatched target identities, non-applied and inaccessible pairs',async t=>{
  const f=await correctionFixture(t),other=await correctionFixture(t);
  await f.admit();
  const equal=await f.target({checkpoint:3});assert.equal((await f.correct('PUT',equal)).statusCode,409);
  assert.equal((await f.produce('POST','batches/'+equal.targetBatchId+'/reverse',{reason:'Synthetic independent revision.'},3)).status,200);
  const omitted=await f.target({items:[syntheticImportRows(randomUUID(),1)[0],f.original],selected:[1]});
  assert.equal((await f.correct('PUT',omitted)).statusCode,409);
  const unrelated=await f.target({items:syntheticImportRows(randomUUID(),2)});
  assert.equal((await f.correct('PUT',unrelated)).statusCode,409);
  const draft=await f.target({items:[{...f.original,sourceVersion:'corrected-v3'}],selected:[1],apply:false});
  assert.equal((await f.correct('PUT',draft)).statusCode,409);
  assert.equal((await f.correct('PUT',{...omitted,targetBatchId:unrelated.targetBatchId})).statusCode,404);
  assert.equal((await f.correct('GET',undefined,other.requester)).statusCode,404);
  assert.equal((await f.correct('PUT',omitted,other.requester)).statusCode,404);
  assert.equal((await f.correct('GET',undefined,f.h.actors['adjuster-a'])).statusCode,403);
  assert.equal((await f.correct('PUT',omitted,f.h.actors['adjuster-a'])).statusCode,403);
  assert.equal((await f.correct('GET')).json().pendingReason,'awaiting_verification');
});

test('Mortgage sensitivity in an unselected incomplete target row restricts initial correction and its historical receipt',async t=>{
  const f=await correctionFixture(t);await f.admit();
  const partial={...syntheticImportRows(randomUUID(),1)[0],mortgageLoanStatus:'unknown'};
  const decision=await f.target({items:[partial,f.original]});
  const args={actor:f.requester,origin:{proposalId:f.proposalId,rowNumber:1},mortgageVisible:false,
    fail:(status,message)=>Object.assign(Error(message),{status})};
  await assert.rejects(providerExceptionCorrection(admin,{...args,decision}),{status:403});
  const r=await f.correct('PUT',decision);assert.equal(r.statusCode,200,r.body);
  await assert.rejects(providerExceptionCorrection(admin,args),{status:403});
  assert.equal((await admin.query('SELECT target_has_mortgage FROM provider_import_exception_corrections WHERE agency_id=$1 AND proposal_id=$2',
    [f.h.agency,f.proposalId])).rows[0].target_has_mortgage,true);
});

test('A duplicated destination identity, old counts without capture, or missing applied lineage leaves admission pending',async t=>{
  const f=await correctionFixture(t);
  await f.admit();
  const duplicate=await f.target({items:[f.original,{...f.original},syntheticImportRows(randomUUID(),1)[0]],selected:[3]});
  assert.equal((await f.correct('PUT',duplicate)).statusCode,409);
  const target=await f.target();
  await admin.query('UPDATE import_source_records SET source_version=$3 WHERE agency_id=$1 AND batch_id=$2',[f.h.agency,target.targetBatchId,'different-v3']);
  assert.equal((await f.correct('PUT',target)).statusCode,409);
  await admin.query('UPDATE provider_import_review_conversions SET reviewed_rows=NULL WHERE agency_id=$1 AND proposal_id=$2',[f.h.agency,target.targetProposalId]);
  assert.equal((await f.correct('PUT',target)).statusCode,409);
  assert.equal((await f.correct('GET')).json().state,'pending');
});

test('A failed correction audit rolls back the HTTP write and keeps the primary exception intact',async t=>{
  const f=await correctionFixture(t),original=await f.admit();
  const target=await f.target(),name='test_correction_audit_'+randomUUID().replaceAll('-','');
  await admin.query(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic correction audit failure'; END $$`);
  try{
    await admin.query(`CREATE TRIGGER ${name} BEFORE INSERT ON public.audit_events FOR EACH ROW
      WHEN (NEW.agency_id='${f.h.agency}'::uuid AND NEW.event_type='import_batch.review_exception_corrected')
      EXECUTE FUNCTION public.${name}()`);
    assert.equal((await f.correct('PUT',target)).statusCode,500);
    assert.equal((await f.correct('GET')).json().state,'pending');
    assert.deepEqual((await f.send('GET',1)).json(),original);
  }finally{
    await admin.query(`DROP TRIGGER IF EXISTS ${name} ON public.audit_events`);
    await admin.query(`DROP FUNCTION public.${name}()`);
  }
  assert.equal((await f.correct('PUT',target)).statusCode,200);
});

test('Origin Mortgage permission protects a pending and a corrected exception; old verification retains original Staff membership',async t=>{
  const f=await correctionFixture(t);
  await admin.query(`UPDATE provider_import_review_proposals SET items=jsonb_set(items,'{2,mortgageLenderName}','"Synthetic lender"')
    WHERE agency_id=$1 AND id=$2`,[f.h.agency,f.proposalId]);
  await f.admit();
  const args={actor:f.requester,origin:{proposalId:f.proposalId,rowNumber:1},mortgageVisible:false,
    fail:(status,message)=>Object.assign(Error(message),{status})};
  await assert.rejects(providerExceptionCorrection(admin,args),{status:403});
  const decision=await f.target();
  await assert.rejects(providerExceptionCorrection(admin,{...args,decision}),{status:403});
  assert.equal((await f.correct('PUT',decision)).statusCode,200);
  await assert.rejects(providerExceptionCorrection(admin,args),{status:403});
  const grants=await admin.query(`SELECT has_table_privilege('ocs_app',oid,'SELECT') AS read,has_table_privilege('ocs_app',oid,'INSERT') AS append,
    has_table_privilege('ocs_app',oid,'UPDATE') AS edit,has_table_privilege('ocs_app',oid,'DELETE') AS remove,
    has_table_privilege('ocs_provider_sync_worker',oid,'SELECT') AS worker,relrowsecurity AS rls,relforcerowsecurity AS forced
    FROM pg_class WHERE oid='public.provider_import_exception_corrections'::regclass`);
  assert.deepEqual(grants.rows,[{read:true,append:true,edit:false,remove:false,worker:false,rls:true,forced:true}]);
});
