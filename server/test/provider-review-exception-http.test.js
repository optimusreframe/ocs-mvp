import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {providerExceptionFixture} from './provider-review-exception-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {providerReviewException} from '../imports/provider-review-exception.js';

test('Admission verifies the full page, records each original ordinal once and preserves the actor after conversion and source retirement',async t=>{
  const f=await providerExceptionFixture(t);
  assert.deepEqual((await f.send('GET',null)).json(),{proposalId:f.proposalId,items:[]});
  const original=(await f.send('GET',1)).json();
  assert.deepEqual(original,{proposalId:f.proposalId,rowNumber:1,state:'unrecorded',classification:null,snapshotGeneration:null,
    checkpointVersion:null,mappingVersion:null,recordedBy:null,recordedAt:null});
  const [a,b]=await Promise.all([f.send('PUT',1,f.decision),f.send('PUT',1,f.decision)]);
  assert.equal(a.statusCode,200,a.body);assert.equal(b.statusCode,200,b.body);assert.deepEqual(a.json(),b.json());
  const receipt=a.json();
  assert.deepEqual(receipt,{...f.decision,proposalId:f.proposalId,rowNumber:1,state:'recorded',recordedBy:f.requester.id,recordedAt:receipt.recordedAt});
  assert.ok(Number.isFinite(Date.parse(receipt.recordedAt)));
  const conflict=await f.send('PUT',3,{...f.decision,classification:'conflict'},f.reviewer);
  assert.equal(conflict.statusCode,200,conflict.body);assert.equal(conflict.json().recordedBy,f.reviewer.id);
  await f.convert();
  assert.equal((await f.send('PUT',2,{...f.decision,classification:'conflict'})).statusCode,409);
  await admin.query("UPDATE provider_import_source_status SET snapshot_generation=3 WHERE agency_id=$1 AND source='ClaimWizard'",[f.h.agency]);
  assert.deepEqual((await f.send('PUT',1,f.decision,f.reviewer)).json(),receipt);
  assert.equal((await f.send('PUT',1,{...f.decision,mappingVersion:2})).statusCode,409);
  assert.deepEqual((await f.send('GET',1)).json(),receipt);
  assert.deepEqual((await f.send('GET',null)).json(),{proposalId:f.proposalId,items:[receipt,conflict.json()]});
  const ledger=await admin.query(`SELECT e.recorded_membership_id,a.changes FROM provider_import_review_exceptions e JOIN audit_events a
    ON a.agency_id=e.agency_id AND a.object_id=e.id AND a.event_type='import_batch.review_exception_recorded'
    WHERE e.agency_id=$1 AND e.proposal_id=$2 ORDER BY e.row_number`,[f.h.agency,f.proposalId]);
  assert.deepEqual(ledger.rows,[{recorded_membership_id:f.requester.membershipId,changes:{}},{recorded_membership_id:f.reviewer.membershipId,changes:{}}]);
});

test('Healthy, stale, wrong classification and inaccessible or missing exception requests return no receipt',async t=>{
  const f=await providerExceptionFixture(t),other=await providerExceptionFixture(t);
  for(const [ordinal,body,status] of [[4,f.decision,409],[3,f.decision,409],[1,{...f.decision,snapshotGeneration:1},412],
    [1,{...f.decision,mappingVersion:2},412],[1,{...f.decision,checkpointVersion:2},412],[5,f.decision,404],[1,{...f.decision,classification:'new_candidate'},400]]){
    const r=await f.send('PUT',ordinal,body);assert.equal(r.statusCode,status,r.body);
  }
  for(const [method,ord,body] of [['GET',1],['GET',null],['PUT',1,f.decision]]){
    assert.equal((await f.send(method,ord,body,other.requester)).statusCode,404);
    assert.equal((await f.send(method,ord,body,f.h.actors['adjuster-a'])).statusCode,403);
    f.h.setActor(f.requester);
    const missing=await f.h.app.inject({method,url:f.path.replace(f.proposalId,randomUUID())+(ord?'/rows/1/exception':'/exceptions'),payload:body});
    assert.equal(missing.statusCode,404,missing.body);
  }
  assert.deepEqual((await f.send('GET',null)).json().items,[]);
  await admin.query("UPDATE provider_import_source_status SET snapshot_generation=3 WHERE agency_id=$1 AND source='ClaimWizard'",[f.h.agency]);
  assert.equal((await f.send('PUT',1,f.decision)).statusCode,412);
});

test('An incomplete Mortgage row on the page protects exception admission and historical discovery',async t=>{
  const f=await providerExceptionFixture(t);
  await admin.query(`UPDATE provider_import_review_proposals SET items=jsonb_set(items,'{3,mortgageLoanStatus}','"unknown"')
    WHERE agency_id=$1 AND id=$2`,[f.h.agency,f.proposalId]);
  const args={request:{actor:f.requester,params:{proposalId:f.proposalId,rowNumber:1}},mortgageVisible:false,
    fail:(status,message)=>Object.assign(Error(message),{status})};
  await assert.rejects(providerReviewException(admin,{...args,command:f.decision}),{status:403});
  const r=await f.send('PUT',1,f.decision);assert.equal(r.statusCode,200,r.body);
  await assert.rejects(providerReviewException(admin,args),{status:403});
  await assert.rejects(providerReviewException(admin,{...args,request:{...args.request,params:{proposalId:f.proposalId}}}),{status:403});
});

test('An audit failure rolls back the HTTP admission and allows a later explicit retry',async t=>{
  const f=await providerExceptionFixture(t);
  const name='test_exception_audit_'+randomUUID().replaceAll('-','');
  await admin.query(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic admission failure'; END $$`);
  try{
    await admin.query(`CREATE TRIGGER ${name} BEFORE INSERT ON public.audit_events FOR EACH ROW
      WHEN (NEW.agency_id='${f.h.agency}'::uuid AND NEW.event_type='import_batch.review_exception_recorded')
      EXECUTE FUNCTION public.${name}()`);
    const response=await f.send('PUT',1,f.decision);
    assert.equal(response.statusCode,500,response.body);
    assert.deepEqual((await f.send('GET',null)).json().items,[]);
    assert.equal((await admin.query(`SELECT count(*)::int AS count FROM public.audit_events
      WHERE agency_id=$1 AND event_type='import_batch.review_exception_recorded'`,[f.h.agency])).rows[0].count,0);
  }finally{
    await admin.query(`DROP TRIGGER IF EXISTS ${name} ON public.audit_events`);
    await admin.query(`DROP FUNCTION public.${name}()`);
  }
  assert.equal((await f.send('PUT',1,f.decision)).statusCode,200);
});

test('Exception ledger grants are insert-only for writes and tenant RLS hides another agency history',async t=>{
  const f=await providerExceptionFixture(t);
  assert.equal((await f.send('PUT',1,f.decision)).statusCode,200);
  const grants=(await admin.query(`SELECT has_table_privilege('ocs_app',oid,'SELECT') AS read,
    has_table_privilege('ocs_app',oid,'INSERT') AS append,has_table_privilege('ocs_app',oid,'UPDATE') AS edit,
    has_table_privilege('ocs_app',oid,'DELETE') AS remove,has_table_privilege('ocs_provider_sync_worker',oid,'SELECT') AS worker,
    relrowsecurity AS rls,relforcerowsecurity AS forced FROM pg_class WHERE oid='public.provider_import_review_exceptions'::regclass`)).rows[0];
  assert.deepEqual(grants,{read:true,append:true,edit:false,remove:false,worker:false,rls:true,forced:true});
  const db=await admin.connect();
  try{
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE ocs_app');
    await db.query("SELECT set_config('ocs.agency_id',$1,true)",[randomUUID()]);
    assert.equal((await db.query('SELECT 1 FROM public.provider_import_review_exceptions WHERE proposal_id=$1',[f.proposalId])).rowCount,0);
    await db.query("SELECT set_config('ocs.agency_id',$1,true)",[f.h.agency]);
    assert.equal((await db.query('SELECT 1 FROM public.provider_import_review_exceptions WHERE proposal_id=$1',[f.proposalId])).rowCount,1);
  }finally{await db.query('ROLLBACK');db.release();}
});
