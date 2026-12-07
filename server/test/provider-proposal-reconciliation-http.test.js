import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {importReadFixture,syntheticImportRows} from './staff-import-center-api-fixture.js';
import {admin} from './staff-shared-view-api-fixture.js';
import {seedClaimWizardSummaries} from './claimwizard-proposal-summary-fixture.js';
import {readProviderReconciliation} from '../imports/provider-proposal-reconciliation.js';
import {providerRowResolution} from '../imports/provider-row-resolution.js';

async function setup(t) {
  const f=await importReadFixture(t,{recordCount:1,draftCount:0});
  const legacy=await seedClaimWizardSummaries(admin,f.h.agency,f.requester.id,2);
  const base='provider-sync-proposals/';
  async function stage(rows,checkpointVersion=3,snapshotGeneration=2) {
    const id=randomUUID(),items=JSON.stringify(rows);
    await admin.query(`INSERT INTO provider_import_review_proposals
      (agency_id,source,id,page_key,checkpoint_version,snapshot_generation,worker_runtime_id,items,item_count,payload_hash)
      VALUES($1,'ClaimWizard',$2,$3,$8,$9,$4,$5,$6,$7)`,[f.h.agency,id,createHash('sha256').update(id).digest('hex'),
      legacy.worker,items,rows.length,createHash('sha256').update(items).digest(),checkpointVersion,snapshotGeneration]);
    return id;
  }
  async function convert(id,numbers,checkpointVersion=3,snapshotGeneration=2) {
    const response=await f.produce('POST',base+id+'/convert-reviewed',{checkpointVersion,snapshotGeneration,mappingVersion:1,
      rows:numbers.map(rowNumber=>({rowNumber,clientDecision:'create_new'}))},checkpointVersion);
    assert.equal(response.status,201,JSON.stringify(response.body));return response.body.batchId;
  }
  const get=(id,batch,actor=f.requester)=>f.get(base+id+'/reconciliation?batchId='+batch,actor);
  async function act(batch,operation,fields,version,actor=f.requester){
    const result=await f.produce('POST','batches/'+batch+'/'+operation,fields,version,actor);
    assert.equal(result.status,200,JSON.stringify(result.body));
  }
  return {...f,legacy,stage,convert,get,act,getPath:f.get};
}

test('Captured ordinal evidence survives submit, decision, cancellation and reversal without recovering private staging',async t=>{
  const f=await setup(t);
  for(const terminal of ['rejected','cancelled','reversed']) {
    const rows=syntheticImportRows(randomUUID(),7);
    rows[1].claimNumber=f.applied.rows[0].claimNumber;
    rows[2].sourceRecordId=f.applied.rows[0].sourceRecordId;
    rows[3].lossDate='';
    rows[5].claimNumber=rows[6].claimNumber;
    const id=await f.stage(rows),batch=await f.convert(id,[5]);
    const observed=['new_candidate','existing_match','already_imported','invalid','new_candidate','conflict','conflict']
      .map((status,i)=>({rowNumber:i+1,status,included:i===4}));
    async function check(batchStatus,batchVersion) {
      f.h.queries.length=0;
      const result=await f.get(id,batch,f.reviewer);
      assert.equal(result.status,200,JSON.stringify(result.body));
      assert.deepEqual(result.body,{proposalId:id,batchId:batch,source:'ClaimWizard',batchStatus,batchVersion,evidence:'captured',
        proposalItemCount:7,includedCount:1,omittedCount:6,rows:observed});
      const query=f.h.queries.find(q=>q.includes('AS "proposalItemCount"'));
      assert.ok(query);assert.doesNotMatch(query,/\b(?:p|b)\.items\b|payload_hash|request_hash|source_record_id|client_id|key_hash/i);
    }
    await check('draft',1);
    if(terminal==='cancelled'){
      await f.act(batch,'cancel',{},1);await check(terminal,2);
    }else{
      await f.act(batch,'submit',{},1);await check('pending',2);
      await f.act(batch,'decision',{decision:terminal==='rejected'?'reject':'approve'},2,f.reviewer);
      await check(terminal==='rejected'?'rejected':'applied',3);
      if(terminal==='reversed'){
        await f.act(batch,'reverse',{reason:'Synthetic source reconciliation rehearsal.'},3);await check(terminal,4);
      }
    }
    const saved=await admin.query(`SELECT c.reviewed_rows,b.items FROM provider_import_review_conversions c
      JOIN import_batches b ON b.agency_id=c.agency_id AND b.id=c.batch_id WHERE c.agency_id=$1 AND c.proposal_id=$2`,[f.h.agency,id]);
    assert.deepEqual(saved.rows,[{reviewed_rows:observed,items:[]}]);
  }
});

test('Legacy and pre-capture reviewed links expose only original counts; wrong proposal, batch or tenant reveal no rows',async t=>{
  const f=await setup(t),id=await f.stage(syntheticImportRows(randomUUID(),2)),batch=await f.convert(id,[1]);
  // Mimic a 481 reviewed conversion with all its then-available receipt metadata but no captured classifications.
  await admin.query('UPDATE provider_import_review_conversions SET reviewed_rows=NULL WHERE agency_id=$1 AND proposal_id=$2',[f.h.agency,id]);
  await f.act(batch,'cancel',{},1);
  for(const [p,b,count,included] of [[id,batch,2,1],[f.legacy.ids[0],f.legacy.batch,1,1]]) {
    const result=await f.get(p,b);assert.equal(result.status,200);assert.equal(result.body.evidence,'counts_only');
    assert.deepEqual(result.body.rows,[]);assert.equal(result.body.proposalItemCount,count);assert.equal(result.body.includedCount,included);
    assert.equal(result.body.omittedCount,count-included);
  }
  for(const [p,b] of [[id,f.legacy.batch],[f.legacy.ids[0],batch],[randomUUID(),batch],[id,randomUUID()]])assert.equal((await f.get(p,b)).status,404);
  const other=await importReadFixture(t,{recordCount:0,draftCount:0});
  assert.equal((await f.get(id,batch,other.requester)).status,404);
  f.h.queries.length=0;assert.equal((await f.get(id,batch,f.h.actors['adjuster-a'])).status,403);
  assert.ok(!f.h.queries.some(q=>q.includes('AS "proposalItemCount"')));
  const missing=await fetch(f.origin+'/v1/import-center/provider-sync-proposals/'+id+'/reconciliation');
  assert.equal(missing.status,400);
});

test('Postgres restricts persisted evidence to bounded ordinal classifications with exact inclusion counts',async t=>{
  const f=await setup(t),id=await f.stage(syntheticImportRows(randomUUID(),100)),batch=await f.convert(id,[100,1]);
  const out=await f.get(id,batch);assert.equal(out.status,200);assert.equal(out.body.rows.length,100);
  assert.deepEqual(out.body.rows.filter(r=>r.included).map(r=>r.rowNumber),[1,100]);
  const path='/v1/import-center/provider-sync-proposals/'+id+'/reconciliation?batchId='+batch;
  const response=await fetch(f.origin+path);assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
  const row={rowNumber:1,status:'new_candidate',included:true},two={...row,rowNumber:2};
  for(const shape of [[{...row,private:'synthetic'},two],[{...row,status:'invalid'},two],[row,row],[row],
    [{...row,included:1},two],[{...row,status:null},two],[],[1,2],[row,...Array(100).fill(two)]]) {
    await assert.rejects(admin.query('UPDATE provider_import_review_conversions SET reviewed_rows=$3 WHERE agency_id=$1 AND proposal_id=$2',
      [f.h.agency,id,JSON.stringify(shape)]),{code:'23514'});
  }
  // A structurally valid historical fragment with the wrong proposal length fails closed at the read boundary.
  await admin.query('UPDATE provider_import_review_conversions SET reviewed_rows=$3 WHERE agency_id=$1 AND proposal_id=$2',
    [f.h.agency,id,JSON.stringify([row,two])]);
  const inconsistent=await f.get(id,batch);assert.equal(inconsistent.status,409);assert.equal(Object.hasOwn(inconsistent.body,'rows'),false);
});

test('Captured sensitive rows require current Mortgage visibility; ordinary historical counts carry no row evidence',async t=>{
  const f=await setup(t),rows=syntheticImportRows(randomUUID(),2);
  rows[1].mortgageLenderName='Private synthetic lender';
  const id=await f.stage(rows),batch=await f.convert(id,[1]);
  // The current role catalogue reserves agency.access.manage to Admin. Exercise the same
  // repository query with a hidden policy as well, without granting any synthetic role extra powers.
  const params={agencyId:f.h.agency,proposalId:id,batchId:batch,mortgageVisible:false,
    fail:(status,message)=>Object.assign(Error(message),{status})};
  await assert.rejects(readProviderReconciliation(admin,params),{status:403});
  assert.equal((await f.get(id,batch)).body.rows.length,2);
  const legacy=await readProviderReconciliation(admin,{...params,proposalId:f.legacy.ids[0],batchId:f.legacy.batch});
  assert.equal(legacy.evidence,'counts_only');assert.deepEqual(legacy.rows,[]);
});

async function resolutionFixture(t,{duplicateOrigin=false}={}) {
  const f=await setup(t);
  const rows=syntheticImportRows(randomUUID(),3);
  if(duplicateOrigin)rows[2].sourceRecordId=rows[0].sourceRecordId;
  const proposalId=await f.stage(rows),batchId=await f.convert(proposalId,[2]);
  const path=(row=1,proposal=proposalId,batch=batchId)=>
    'provider-sync-proposals/'+proposal+'/reconciliation/rows/'+row+'/resolution?batchId='+batch;
  async function later(items,selected=[2],checkpoint=4) {
    await admin.query("UPDATE provider_import_source_status SET checkpoint_version=$2 WHERE agency_id=$1 AND source='ClaimWizard'",
      [f.h.agency,checkpoint]);
    const targetProposalId=await f.stage(items,checkpoint),targetBatchId=await f.convert(targetProposalId,selected,checkpoint);
    return {targetProposalId,targetBatchId,targetBatchVersion:3};
  }
  async function approve({targetBatchId}) {
    await f.act(targetBatchId,'submit',{},1);
    await f.act(targetBatchId,'decision',{decision:'approve'},2,f.reviewer);
  }
  async function put(target,actor=f.requester,route=path()) {
    f.h.setActor(actor);
    const response=await fetch(f.origin+'/v1/import-center/'+route,{method:'PUT',headers:{'content-type':'application/json'},
      body:JSON.stringify(target)});
    return {status:response.status,body:await response.json()};
  }
  return {...f,get:f.getPath,rows,proposalId,batchId,path,later,approve,put};
}

test('Explicit resolution follows the stable source identity across reordered rows and preserves the original reviewer after replay and reversal',async t=>{
  const f=await resolutionFixture(t);
  const laterRow={...f.rows[0],sourceVersion:'v2',customerName:'Private updated synthetic name'};
  const distractor=syntheticImportRows(randomUUID(),1)[0];
  const target=await f.later([distractor,laterRow]);
  const unresolved=await f.get(f.path());
  assert.equal(unresolved.status,200,JSON.stringify(unresolved.body));
  assert.equal(unresolved.body.state,'unresolved');
  assert.equal(unresolved.body.resolvedBy,null);
  assert.equal((await f.put({...target,targetBatchVersion:1})).status,409);
  await f.approve(target);
  assert.equal((await f.put({...target,targetBatchVersion:2})).status,412);
  assert.equal((await f.get(f.path())).body.state,'unresolved');

  const [a,b]=await Promise.all([f.put(target),f.put(target)]);
  assert.equal(a.status,200,JSON.stringify(a.body));assert.deepEqual(b,a);
  const receipt=a.body;
  assert.equal(receipt.state,'resolved');
  assert.equal(receipt.proposalId,f.proposalId);assert.equal(receipt.batchId,f.batchId);assert.equal(receipt.rowNumber,1);
  assert.equal(receipt.resolvedBy,f.requester.id);assert.ok(Number.isFinite(Date.parse(receipt.resolvedAt)));
  assert.equal(receipt.targetProposalId,target.targetProposalId);assert.equal(receipt.targetBatchId,target.targetBatchId);
  assert.equal(receipt.targetBatchVersion,3);assert.equal(receipt.targetRowNumber,2);
  assert.equal(receipt.targetCheckpointVersion,4);assert.equal(receipt.targetSnapshotGeneration,2);
  const text=JSON.stringify(receipt);
  for(const value of [laterRow.sourceRecordId,laterRow.claimNumber,laterRow.customerName])assert.ok(!text.includes(value));
  await f.act(target.targetBatchId,'reverse',{reason:'Synthetic target reversal after resolution.'},3);
  assert.deepEqual((await f.get(f.path(),f.reviewer)).body,receipt);
  assert.deepEqual((await f.put(target,f.reviewer)).body,receipt);
  assert.equal((await f.put({...target,targetBatchId:randomUUID()})).status,409);
  assert.equal((await f.get(f.path(),f.h.actors['adjuster-a'])).status,403);
  const records=await admin.query(`SELECT r.row_number,r.target_row_number,r.resolved_by,r.resolved_membership_id,
    a.actor_id,a.changes FROM provider_import_row_resolutions r JOIN audit_events a
    ON a.agency_id=r.agency_id AND a.object_id=r.id AND a.event_type='import_batch.row_resolved'
    WHERE r.agency_id=$1 AND r.proposal_id=$2`,[f.h.agency,f.proposalId]);
  assert.deepEqual(records.rows,[{row_number:1,target_row_number:2,resolved_by:f.requester.id,
    resolved_membership_id:f.requester.membershipId,actor_id:f.requester.id,changes:{}}]);
  const other=await importReadFixture(t,{draftCount:0,recordCount:0});
  assert.equal((await f.get(f.path(),other.requester)).status,404);
  assert.equal((await f.put(target,other.requester)).status,404);
});

test('Resolution rejects an equal revision, same ordinal with another identity, omitted target, and historical counts-only evidence',async t=>{
  const f=await resolutionFixture(t);
  const sameCut=await f.later([syntheticImportRows(randomUUID(),1)[0],f.rows[0]],[2],3);
  await f.approve(sameCut);
  assert.equal((await f.put(sameCut)).status,409);
  await f.act(sameCut.targetBatchId,'reverse',{reason:'Synthetic independent cut.'},3);
  const wrong=await f.later([syntheticImportRows(randomUUID(),1)[0],{...f.rows[0],sourceVersion:'v2'}],[1]);
  await f.approve(wrong);
  assert.equal((await f.put(wrong)).status,409);
  assert.equal((await f.get(f.path())).body.state,'unresolved');
  assert.equal((await f.get(f.path(2))).status,409);
  assert.equal((await f.get(f.path(1,f.proposalId,wrong.targetBatchId))).status,404);
  const unrelated=await f.later(syntheticImportRows(randomUUID(),2),[1],5);await f.approve(unrelated);
  assert.equal((await f.put(unrelated)).status,409);
  await admin.query('UPDATE provider_import_review_conversions SET reviewed_rows=NULL WHERE agency_id=$1 AND proposal_id=$2',
    [f.h.agency,f.proposalId]);
  assert.equal((await f.get(f.path())).status,409);
  assert.equal((await f.put(wrong)).status,409);
});

test('Duplicate original source identities cannot be resolved by selecting an arbitrary occurrence',async t=>{
  const f=await resolutionFixture(t,{duplicateOrigin:true});
  const target=await f.later([syntheticImportRows(randomUUID(),1)[0],f.rows[0]]);
  await f.approve(target);
  assert.equal((await f.put(target)).status,409);
  assert.equal((await f.put(target,f.requester,f.path(3))).status,409);
});

test('A concurrent reversal waits for the applied-row observation and the resolution audit to commit together',async t=>{
  const f=await resolutionFixture(t);
  const target=await f.later([syntheticImportRows(randomUUID(),1)[0],f.rows[0]]);
  await f.approve(target);
  const pause=f.h.hold('INSERT INTO public.provider_import_row_resolutions');
  const resolution=f.put(target,f.reviewer);
  const guard=AbortSignal.timeout(7000);
  const interrupted=new Promise((_,reject)=>guard.addEventListener('abort',()=>reject(guard.reason),{once:true}));
  let reversal;
  try {
    await Promise.race([pause.ready,interrupted]);
    // The historical receipt is still invisible to another session before the transaction commits.
    assert.equal((await f.get(f.path())).body.state,'unresolved');
    const holder=f.h.pid;
    reversal=f.produce('POST','batches/'+target.targetBatchId+'/reverse',{reason:'Synthetic concurrent reversal.'},3,f.requester);
    let blocked=false;
    while(!guard.aborted&&!blocked){
      const r=await admin.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity p
        WHERE p.datname=current_database() AND $1::int=ANY(pg_blocking_pids(p.pid))) AS blocked`,[holder]);
      blocked=r.rows[0].blocked;
      if(!blocked)await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.ok(blocked,'The batch change must wait for the transaction validating its applied version.');
  } finally {
    pause.release();
    await Promise.allSettled([resolution,reversal]);
  }
  const written=await resolution,reversed=await reversal;
  assert.equal(written.status,200,JSON.stringify(written.body));
  assert.equal(reversed.status,200,JSON.stringify(reversed.body));
  assert.equal(reversed.body.status,'reversed');
  assert.deepEqual((await f.get(f.path())).body,written.body);
});

test('Target batch lookup is tenant bound and Mortgage retirement hides a previously registered target',async t=>{
  const f=await resolutionFixture(t),g=await resolutionFixture(t);
  const other=await g.later([syntheticImportRows(randomUUID(),1)[0],g.rows[0]]);
  await g.approve(other);
  assert.equal((await f.put(other)).status,404);
  assert.equal((await f.get(f.path())).body.state,'unresolved');
  const sensitive={...f.rows[0],mortgageLenderName:'Synthetic private lender'};
  const target=await f.later([syntheticImportRows(randomUUID(),1)[0],sensitive]);
  await f.approve(target);
  const origin={proposalId:f.proposalId,batchId:f.batchId,rowNumber:1};
  const options={actor:f.requester,origin,mortgageVisible:false,fail:(status,msg)=>Object.assign(Error(msg),{status})};
  // The live catalogue restricts agency administration to agency_admin. Exercise the
  // hidden Mortgage policy directly as well without broadening any live role.
  const db=await admin.connect();
  try{
    await db.query('BEGIN');
    assert.equal((await providerRowResolution(db,options)).state,'unresolved');
    await assert.rejects(providerRowResolution(db,{...options,decision:target}),{status:403});
  } finally {await db.query('ROLLBACK');db.release();}
  const saved=await f.put(target);assert.equal(saved.status,200,JSON.stringify(saved.body));
  await assert.rejects(providerRowResolution(admin,options),{status:403});
});
