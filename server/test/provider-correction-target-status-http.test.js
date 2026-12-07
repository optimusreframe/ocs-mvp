import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {correctionFixture} from './provider-exception-correction-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {readProviderCorrectionTargetStatus} from '../imports/provider-exception-correction.js';
import {syntheticImportRows} from './staff-import-center-api-fixture.js';

function status(f,actor=f.requester,extra={}) {
  f.h.setActor(actor);
  return f.h.app.inject({method:'GET',url:f.path+'/rows/1/exception/correction/target-status',...extra});
}

test('Verified target state reads the original linked pair and reports reversal without changing the receipt or business audit history',{timeout:15000},async t=>{
  const f=await correctionFixture(t),outside=await correctionFixture(t);
  const missing=await status(f);assert.equal(missing.statusCode,404);
  await f.admit();assert.equal((await status(f)).json().detail,missing.json().detail);
  const decision=await f.target();
  const receipt=await f.correct('PUT',decision,f.reviewer);assert.equal(receipt.statusCode,200,receipt.body);
  const audits=async()=>(await admin.query("SELECT actor_id,event_type,object_type,object_id,result,changes FROM audit_events WHERE agency_id=$1 AND event_type<>'authorization.denied' ORDER BY occurred_at,id",[f.h.agency])).rows;
  const before=await audits();
  const applied=await status(f);assert.equal(applied.statusCode,200,applied.body);assert.match(applied.headers['cache-control'],/no-store/);
  const expected={proposalId:f.proposalId,rowNumber:1,targetProposalId:decision.targetProposalId,targetBatchId:decision.targetBatchId,
    targetRowNumber:2,verifiedBatchVersion:3,currentBatchVersion:3,currentBatchStatus:'applied'};
  assert.deepEqual(applied.json(),expected);
  assert.deepEqual((await status(f,f.reviewer)).json(),expected);
  assert.equal((await status(f,outside.requester)).statusCode,404);
  const adjuster=f.h.actors['adjuster-a'];
  const readDenials=()=>admin.query(`SELECT e.actor_id,m.role,e.object_type,e.result,e.changes
    FROM audit_events e JOIN memberships m ON m.agency_id=e.agency_id AND m.user_id=e.actor_id
    WHERE e.agency_id=$1 AND e.actor_id=$2 AND e.event_type='authorization.denied'
      AND e.changes->>'route'='/v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction/target-status'
      AND e.changes->>'statusCode'='403'
    ORDER BY e.occurred_at,e.id`,[f.h.agency,adjuster.id]);
  const priorDenials=(await readDenials()).rows;
  assert.equal((await status(f,adjuster)).statusCode,403);
  for(const query of ['targetBatchId','targetProposalId','targetRowNumber']){
    const foreign=await status(f,f.requester,{url:f.path+'/rows/1/exception/correction/target-status?'+query+'='+randomUUID()});
    assert.equal(foreign.statusCode,400,foreign.body);
  }
  assert.equal((await status(f,f.requester,{payload:{targetBatchId:randomUUID()}})).statusCode,400);
  let denied=[],attempts=0;const denialDeadline=Date.now()+5000;
  do{
    denied=(await readDenials()).rows;
    if(denied.length===priorDenials.length+1||Date.now()>=denialDeadline)break;
    attempts++;await new Promise(resolve=>setTimeout(resolve,10));
  }while(attempts<500);
  assert.equal(denied.length,priorDenials.length+1,'wait within five seconds for the asynchronous 403 audit');
  assert.deepEqual(denied.slice(priorDenials.length),[{
    actor_id:adjuster.id,role:'adjuster',object_type:'api_request',result:'denied',
    changes:{method:'GET',route:'/v1/import-center/provider-sync-proposals/:proposalId/rows/:rowNumber/exception/correction/target-status',statusCode:403},
  }]);
  assert.doesNotMatch(JSON.stringify(denied.slice(priorDenials.length)),new RegExp([f.proposalId,decision.targetProposalId,decision.targetBatchId].join('|')));
  assert.deepEqual(await audits(),before,'reads and authorization denial must not add a business audit or change any business audit');
  const reverse=await f.produce('POST','batches/'+decision.targetBatchId+'/reverse',{reason:'Synthetic verified target lifecycle.'},3);
  assert.equal(reverse.status,200,JSON.stringify(reverse.body));
  const afterReverse=await audits();
  assert.deepEqual((await status(f)).json(),{...expected,currentBatchStatus:'reversed',currentBatchVersion:4});
  assert.deepEqual((await f.correct('GET')).json(),receipt.json());
  assert.deepEqual(await audits(),afterReverse);
});

test('Current Mortgage permission at either the recorded exception or partially populated target is required for destination status',async t=>{
  for(const sensitive of ['target','origin']){
    const f=await correctionFixture(t);
    if(sensitive==='origin')await admin.query(`UPDATE provider_import_review_proposals
      SET items=jsonb_set(items,'{3,mortgageEscrowStatus}','"unknown"') WHERE agency_id=$1 AND id=$2`,[f.h.agency,f.proposalId]);
    await f.admit();
    const other=syntheticImportRows(randomUUID(),1)[0];if(sensitive==='target')other.mortgageLoanStatus='unknown';
    const decision=await f.target({items:[other,f.original]});
    assert.equal((await f.correct('PUT',decision)).statusCode,200);
    const args={actor:f.requester,origin:{proposalId:f.proposalId,rowNumber:1},mortgageVisible:false,
      fail:(code,message)=>Object.assign(Error(message),{status:code})};
    await assert.rejects(readProviderCorrectionTargetStatus(admin,args),{status:403});
    assert.equal((await status(f)).json().currentBatchStatus,'applied');
  }
});

test('Verified target status fails closed on an impossible batch version or inconsistent captured evidence',async t=>{
  const f=await correctionFixture(t);await f.admit();const decision=await f.target();
  assert.equal((await f.correct('PUT',decision)).statusCode,200);
  await admin.query('UPDATE import_batches SET version=version+1 WHERE agency_id=$1 AND id=$2',[f.h.agency,decision.targetBatchId]);
  const changed=await status(f);assert.equal(changed.statusCode,409,changed.body);assert.equal(changed.json().targetBatchId,undefined);
  await admin.query('UPDATE import_batches SET version=version-1 WHERE agency_id=$1 AND id=$2',[f.h.agency,decision.targetBatchId]);
  await admin.query('UPDATE provider_import_review_conversions SET reviewed_rows=NULL WHERE agency_id=$1 AND proposal_id=$2',[f.h.agency,decision.targetProposalId]);
  const legacy=await status(f);assert.equal(legacy.statusCode,409,legacy.body);assert.equal(legacy.json().currentBatchVersion,undefined);
});
