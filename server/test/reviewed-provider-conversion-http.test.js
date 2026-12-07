import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {fixture,admin} from './staff-shared-view-api-fixture.js';
import {seedClaimWizardSummaries} from './claimwizard-proposal-summary-fixture.js';

async function setup(t) {
  const f=await fixture(t,{seedViews:false});
  const owner=f.actors['admin-a'];
  f.setActor(owner);
  const origin=await f.app.listen({host:'127.0.0.1',port:0});
  const seed=await seedClaimWizardSummaries(admin,f.agency,owner.id,2);
  async function stage(items,checkpoint=3) {
    const id=randomUUID(),content=JSON.stringify(items);
    await admin.query(`INSERT INTO provider_import_review_proposals(agency_id,source,id,page_key,checkpoint_version,snapshot_generation,
      worker_runtime_id,items,item_count,payload_hash) VALUES($1,'ClaimWizard',$2,$3,$4,2,$5,$6,$7,$8)`,
      [f.agency,id,createHash('sha256').update(id).digest('hex'),checkpoint,seed.worker,content,items.length,createHash('sha256').update(content).digest()]);
    return id;
  }
  async function call(id,key,body,checkpoint=body?.checkpointVersion) {
    const cancel=body==='cancel',method=body?'POST':'GET',suffix=cancel?'conversion-intent/cancel':body?'convert-reviewed':'conversion-intent';
    const response=await fetch(origin+'/v1/import-center/provider-sync-proposals/'+id+'/'+suffix,{method,
      headers:{'idempotency-key':key,...(body?{'content-type':'application/json'}:{}),...(body && !cancel?{'if-match':'"'+checkpoint+'"'}:{})},
      ...(body?{body:JSON.stringify(cancel?{}:body)}:{})});
    return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
  }
  return {f,owner,stage,call,legacy:seed.ids[0]};
}
const candidate=()=>({sourceRecordId:randomUUID(),claimNumber:randomUUID(),customerName:'Private synthetic name',
  lossDate:'2026-08-11',lossType:'water',propertyAddress:'Private synthetic address',propertyCity:'Orlando',propertyRegion:'FL',propertyPostalCode:'32801'});
const create=rowNumber=>({rowNumber,clientDecision:'create_new'});
const command=(...rows)=>({checkpointVersion:3,snapshotGeneration:2,mappingVersion:1,rows});
const unknown=proposalId=>({proposalId,state:'unknown',batchId:null,checkpointVersion:null,snapshotGeneration:null,mappingVersion:null,itemCount:null});

test('Reviewed conversion returns the original scoped receipt after another batch state and rejects reusing a reviewed identity',async t=>{
  const {f,owner,call,stage,legacy}=await setup(t);
  const [one,two]=[candidate(),candidate()],id=await stage([one,two]),other=await stage([candidate()]),key=randomUUID();
  const clientId=randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'Synthetic match','active',$3)",[clientId,f.agency,owner.id]);
  const match={rowNumber:2,clientDecision:'match_existing',clientId,clientVersion:1};
  const body=command(match,create(1));
  assert.deepEqual((await call(id,key)).body,unknown(id));
  assert.equal((await call(legacy,key,body)).status,409);
  assert.deepEqual((await call(legacy,key)).body,unknown(legacy));
  assert.equal((await call(id,key,command({...match,clientVersion:9}))).status,412);
  assert.equal((await call(id,key,command({...match,clientId:randomUUID()}))).status,404);
  const pair=await Promise.all([call(id,key,body),call(id,key,body)]);
  for(const r of pair)assert.equal(r.status,201,JSON.stringify(r));
  assert.deepEqual(pair[0],pair[1]);
  const receipt=pair[0].body,batch=receipt.batchId;
  assert.match(batch,/^[0-9a-f-]{36}$/);assert.deepEqual(receipt,{proposalId:id,state:'created',batchId:batch,
    checkpointVersion:3,snapshotGeneration:2,mappingVersion:1,itemCount:2});
  const db=await admin.query('SELECT source_mode,status,items FROM import_batches WHERE agency_id=$1 AND id=$2',[f.agency,batch]);
  assert.equal(db.rows[0].status,'draft');assert.equal(db.rows[0].source_mode,'provider_sync_review');
  assert.deepEqual(db.rows[0].items.map(row=>[row.sourceRecordId,row.clientDecision,row.clientMatch]),[
    [two.sourceRecordId,'match_existing',{id:clientId,version:1}],[one.sourceRecordId,'create_new',null]]);
  assert.equal((await call(id,key,command(create(1)))).status,409);
  assert.equal((await call(other,key,command(create(1)))).status,409);
  assert.deepEqual((await call(other,key)).body,unknown(other));assert.deepEqual((await call(id,randomUUID())).body,unknown(id));
  assert.equal((await call(id,randomUUID(),body)).status,409);
  await admin.query("UPDATE import_batches SET status='cancelled',items='[]',version=2 WHERE agency_id=$1 AND id=$2",[f.agency,batch]);
  await admin.query('UPDATE provider_import_source_status SET snapshot_generation=3 WHERE agency_id=$1',[f.agency]);
  const history=await call(id,key);assert.equal(history.status,200);assert.match(history.cache,/no-store/);assert.deepEqual(history.body,receipt);
  assert.deepEqual((await call(id,key,body)).body,receipt);
  f.setActor(f.actors['adjuster-a']);assert.equal((await call(id,key)).status,403);
});

test('Reviewed conversion recomputes the full proposal and rejects conflicting, stale, incomplete or ambiguous decisions atomically',async t=>{
  const {f,call,stage}=await setup(t);
  const first=candidate(),last=candidate(),rows=[first,{...candidate(),claimNumber:first.claimNumber},last],id=await stage(rows);
  for(const [payload,status] of [[command(create(1)),409],[command(create(2)),409],[command(create(4)),422],
    [command(create(3),create(3)),422],[{...command(create(3)),snapshotGeneration:1},412],[{...command(create(3)),mappingVersion:2},412],
    [command({rowNumber:3,clientDecision:'match_existing'}),400],[command({...create(3),clientId:randomUUID()}),400]]) {
    const key=randomUUID(),result=await call(id,key,payload);assert.equal(result.status,status,JSON.stringify(result));
    assert.deepEqual((await call(id,key)).body,unknown(id));
  }
  assert.equal((await call(id,randomUUID(),command(create(3)),1)).status,400);
  assert.equal((await call(randomUUID(),randomUUID())).status,404);
  const key=randomUUID(),result=await call(id,key,command(create(3)));assert.equal(result.status,201,JSON.stringify(result));
  assert.equal(result.body.itemCount,1);
  const count=await admin.query('SELECT count(*)::int AS count FROM provider_import_review_conversions WHERE agency_id=$1 AND proposal_id=$2',[f.agency,id]);
  assert.equal(count.rows[0].count,1);
});

test('Receipt lookup binds the original principal, membership and agency and withdraws access after a role change',async t=>{
  const {f,owner,call,stage}=await setup(t);
  const id=await stage([candidate(),{...candidate(),mortgageLenderName:'Private synthetic servicer'}]),key=randomUUID(),body=command(create(1));
  const result=await call(id,key,body);assert.equal(result.status,201,JSON.stringify(result));
  assert.equal((await admin.query('SELECT reviewed_has_mortgage FROM provider_import_review_conversions WHERE agency_id=$1 AND proposal_id=$2',[f.agency,id])).rows[0].reviewed_has_mortgage,true);
  const second={...owner,id:randomUUID(),membershipId:randomUUID()};
  await admin.query('INSERT INTO auth_principals(id) VALUES($1)',[second.id]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status) VALUES($1,$2,$3,'agency_admin','active')",[second.membershipId,f.agency,second.id]);
  f.setActor(second);assert.deepEqual((await call(id,key)).body,unknown(id));assert.equal((await call(id,key,body)).status,409);

  // agency.access.manage is reserved to Admin in the role catalogue. An ordinary
  // adjuster cannot read the receipt even when they previously created it as Admin.
  await admin.query("UPDATE memberships SET role='adjuster' WHERE agency_id=$1 AND id=$2",[f.agency,owner.membershipId]);
  f.setActor({...owner,role:'adjuster'});assert.equal((await call(id,key)).status,403);assert.equal((await call(id,key,body)).status,403);
  const retiredUser=randomUUID(),newMembership=randomUUID();
  await admin.query('INSERT INTO auth_principals(id) VALUES($1)',[retiredUser]);
  await admin.query("UPDATE memberships SET user_id=$3,status='revoked' WHERE agency_id=$1 AND id=$2",[f.agency,owner.membershipId,retiredUser]);
  await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status) VALUES($1,$2,$3,'agency_admin','active')",[newMembership,f.agency,owner.id]);
  f.setActor({...owner,membershipId:newMembership});assert.deepEqual((await call(id,key)).body,unknown(id));assert.equal((await call(id,key,body)).status,409);
  const otherAgency=await fixture(t,{seedViews:false});
  f.setActor(otherAgency.actors['admin-a']);assert.equal((await call(id,key)).status,404);assert.equal((await call(id,key,body)).status,404);
});

test('Cancellation and conversion serialize both arrival orders; a different attempt cannot cancel someone else’s batch',async t=>{
  const {f,call,stage}=await setup(t);
  for(const first of ['cancel','convert']) {
    const id=await stage([candidate()]),key=randomUUID(),body=command(create(1));
    const lock=f.hold('pg_advisory_xact_lock');
    const firstReply=call(id,key,first==='cancel'?'cancel':body);
    await lock.ready;
    let otherReply;
    try {otherReply=call(id,key,first==='convert'?'cancel':body);}
    finally {lock.release();}
    const [a,b]=await Promise.all([firstReply,otherReply]);
    const lookup=await call(id,key);
    if(first==='cancel'){
      assert.equal(a.status,200,JSON.stringify(a));assert.equal(b.status,409);
      assert.deepEqual(lookup.body,{...unknown(id),state:'cancelled'});
      assert.deepEqual((await call(id,key,'cancel')).body,lookup.body);
      const otherId=await stage([candidate()]);
      assert.deepEqual((await call(otherId,key)).body,unknown(otherId));
      const created=await call(id,randomUUID(),body);
      assert.equal(created.status,201,JSON.stringify(created));
      assert.deepEqual((await call(id,key)).body,lookup.body);
    }else{
      assert.equal(a.status,201,JSON.stringify(a));assert.equal(b.status,200);
      assert.deepEqual(b.body,a.body);assert.deepEqual(lookup.body,a.body);
      const unknownKey=randomUUID(),foreignFence=await call(id,unknownKey,'cancel');
      assert.deepEqual(foreignFence.body,{...unknown(id),state:'cancelled'});
      assert.deepEqual((await call(id,key)).body,lookup.body);
    }
    const {rows:[{count}]}=await admin.query('SELECT count(*)::int AS count FROM provider_import_review_conversions WHERE agency_id=$1 AND proposal_id=$2',[f.agency,id]);
    assert.equal(count,1);
    const legacy=await f.app.inject({method:'GET',url:'/v1/import-center/batch-creation-intent?source=ClaimWizard',headers:{'idempotency-key':key}});
    assert.equal(legacy.statusCode,200,legacy.body);assert.equal(legacy.json().state,'unknown');
  }
});

test('A reviewed mapping, matching client version and source generation remain pinned through commit',async t=>{
  const {f,owner,call,stage}=await setup(t);
  const client=randomUUID();
  await admin.query("INSERT INTO clients(id,agency_id,display_name,status,created_by) VALUES($1,$2,'Synthetic match','active',$3)",[client,f.agency,owner.id]);
  const applyMapping=()=>f.app.inject({method:'PUT',url:'/v1/agency/provider-import-mappings',
    headers:{'idempotency-key':randomUUID(),'if-match':'"1"'},payload:{source:'ClaimWizard',mappings:[]}});
  const id=await stage([candidate()]),selection={rowNumber:1,clientDecision:'match_existing',clientId:client,clientVersion:1};
  const lock=f.hold('INSERT INTO import_batches(id,agency_id,source,source_mode,status,items,item_count,created_by)');
  const converting=call(id,randomUUID(),command(selection));
  await lock.ready;
  const db=await admin.connect();
  try{
    const mappingLock=await db.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',['ocs-provider-import-mapping:'+f.agency+':ClaimWizard']);
    assert.equal(mappingLock.rows[0].acquired,false);
    for(const [statement,values] of [
      ['SELECT id FROM clients WHERE agency_id=$1 AND id=$2 FOR UPDATE NOWAIT',[f.agency,client]],
      ["SELECT status FROM provider_import_source_status WHERE agency_id=$1 AND source='ClaimWizard' FOR UPDATE NOWAIT",[f.agency]],
    ])await assert.rejects(db.query(statement,values),{code:'55P03'});
  }finally{db.release();lock.release();}
  assert.equal((await converting).status,201);

  const stale=await stage([candidate()]);
  const changed=await applyMapping();assert.equal(changed.statusCode,200,changed.body);assert.equal(changed.json().version,2);
  const key=randomUUID();assert.equal((await call(stale,key,command(create(1)))).status,412);
  assert.deepEqual((await call(stale,key)).body,unknown(stale));
  assert.equal((await call(stale,key,{...command(create(1)),mappingVersion:2})).status,412,'staged metadata from the older mapping cannot be converted as version 2');

  const rows=Array.from({length:100},()=>({...candidate(),mappedFieldVersions:[],mappingVersion:2,customFields:{client:{},claim:{}}}));
  const wide=await stage(rows),body={...command(...rows.map((_,i)=>create(i+1))),mappingVersion:2};
  assert.equal((await call(wide,randomUUID(),{...body,rows:[...body.rows,create(1)]})).status,400);
  const result=await call(wide,randomUUID(),body);assert.equal(result.status,201,JSON.stringify(result));assert.equal(result.body.itemCount,100);
});
