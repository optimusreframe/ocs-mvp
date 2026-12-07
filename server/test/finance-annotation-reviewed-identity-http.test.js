import test from 'node:test';import assert from 'node:assert/strict';import{createHash,randomUUID}from'node:crypto';import{fixture,admin}from'./staff-shared-view-api-fixture.js';
async function setup(t,sourceRowId=randomUUID()){const h=await fixture(t,{seedViews:false});h.setActor(h.actors['admin-a']);await admin.query("INSERT INTO finance_source_rows(id,agency_id,source_snapshot_id,source_sheet,source_reference,source_version,source_date,customer_label,entry_type,description,amount_cents,source_match)VALUES($1,$2,'t2364-synthetic','Transactions',$3,'v1','2026-11-20','Synthetic reviewed identity','carrier-payment','Synthetic readonly source',100,'review')",[sourceRowId,h.agency,randomUUID()]);const origin=await h.app.listen({host:'127.0.0.1',port:0}),base='/v1/finance/source-rows/'+sourceRowId+'/annotation',body={sourceVersion:'v1',claimId:null,note:'PRIVATE original A',status:'review'};async function http(method,{version=0,key=randomUUID(),identity,fields=body}={}){const r=await fetch(origin+base,{method,headers:{'idempotency-key':key,'if-match':'"'+version+'"',...(identity!==undefined?{'if-ocs-finance-annotation-id':identity}:{}),...(method==='PUT'?{'content-type':'application/json'}:{})},...(method==='PUT'?{body:JSON.stringify(fields)}:{})});return{status:r.status,body:await r.json()};}const current=async()=>(await admin.query('SELECT id,version,note FROM finance_reconciliation_annotations WHERE agency_id=$1 AND source_row_id=$2',[h.agency,sourceRowId])).rows;return{h,http,current,base,origin,sourceRowId,body};}
for(const kind of ['PUT','DELETE'])test('Fresh financial '+kind+' rejects reviewed A after delete/recreate B reuses the same version',async t=>{const f=await setup(t),a=await f.http('PUT');assert.equal(a.status,201);assert.equal((await f.http('DELETE',{version:1,identity:a.body.id})).status,200);const b=await f.http('PUT',{fields:{...f.body,note:'PRIVATE replacement B'}});assert.equal(b.status,201);assert.notEqual(a.body.id,b.body.id);assert.equal(b.body.version,1);const before=await f.current(),stale=await f.http(kind,{version:1,identity:a.body.id,fields:{...f.body,note:'PRIVATE stale reviewed A'}});assert.equal(stale.status,412);assert.deepEqual(await f.current(),before);});
async function ledger(f){return{intents:(await admin.query('SELECT * FROM finance_annotation_write_intents WHERE agency_id=$1 ORDER BY id',[f.h.agency])).rows,audits:(await admin.query("SELECT * FROM audit_events WHERE agency_id=$1 AND event_type LIKE 'finance.annotation.%' ORDER BY id",[f.h.agency])).rows,annotations:await f.current()};}
for(const kind of['PUT','DELETE'])test('A new existing-version '+kind+' cannot omit the reviewed identity or use malformed/absence identity',async t=>{const f=await setup(t),created=await f.http('PUT');assert.equal(created.status,201);const before=await ledger(f);for(const identity of[undefined,'not-uuid','*'])assert.equal((await f.http(kind,{version:1,identity})).status,400);assert.deepEqual(await ledger(f),before);});
test('Reviewed identity is part of the original digest and UUID case is canonical',async t=>{const f=await setup(t),created=await f.http('PUT'),key=randomUUID(),options={version:1,key,identity:created.body.id.toUpperCase(),fields:{...f.body,note:'PRIVATE reviewed update'}};assert.equal((await f.http('PUT',options)).status,200);const before=await ledger(f);assert.equal((await f.http('PUT',{...options,identity:created.body.id})).status,200);assert.equal((await f.http('PUT',{...options,identity:undefined})).status,409);assert.equal((await f.http('PUT',{...options,identity:randomUUID()})).status,409);assert.deepEqual(await ledger(f),before);});
test('Reviewed absence create cannot claim an existing UUID and still requires absence at admission',async t=>{const f=await setup(t);assert.equal((await f.http('PUT',{identity:randomUUID()})).status,400);const created=await f.http('PUT',{identity:'*'});assert.equal(created.status,201);assert.equal((await f.http('PUT',{identity:'*'})).status,409);assert.equal((await f.current())[0].id,created.body.id);});
test('Admitted guarded upsert/delete preserve historical replay after replacement and snapshot purge',async t=>{const f=await setup(t),a=await f.http('PUT'),upKey=randomUUID(),deleteKey=randomUUID(),update={version:1,key:upKey,identity:a.body.id,fields:{...f.body,note:'PRIVATE original reviewed A'}};assert.equal((await f.http('PUT',update)).status,200);assert.equal((await f.http('DELETE',{version:2,key:deleteKey,identity:a.body.id})).status,200);const b=await f.http('PUT');assert.notEqual(a.body.id,b.body.id);await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[f.h.agency]);const before=await ledger(f);assert.equal((await f.http('PUT',update)).status,404);assert.equal((await f.http('DELETE',{version:2,key:deleteKey,identity:a.body.id})).status,200);assert.deepEqual(await ledger(f),before);});
// Captured from the unguarded financial PUT in release f2f3db93001443e968ba.
// The request hash includes this source row, If-Match and body, and excludes the random operator and response IDs.
const legacySourceRow='a2364000-0000-4000-8000-000000000027';
const legacyRequestHash='f26f8a1216a7f85a0f053a98ad7eb6152f6853c94fb98c0ae4b5b23572b51dac';
async function historicalUpdate(t){
  const f=await setup(t,legacySourceRow),created=await f.http('PUT');
  assert.equal(created.status,201);
  const annotationId=created.body.id,key=randomUUID(),keyHash=createHash('sha256').update(key).digest('hex');
  const body={sourceVersion:'v1',claimId:null,note:'PRIVATE legacy already admitted',status:'review'};
  // Materialize a genuine update, including its audit. Restore the two archived storage projections
  // under that same command key so ordinary HTTP can exercise replay against durable legacy data.
  const update=await f.http('PUT',{version:1,key,identity:annotationId,fields:body});
  assert.equal(update.status,200);assert.equal(update.body.version,2);
  const actor=f.h.actors['admin-a'];
  const common=[legacyRequestHash,f.h.agency,actor.id,keyHash];
  const snapshot=await admin.query(`UPDATE idempotency_records SET request_hash=$1
    WHERE agency_id=$2 AND actor_id=$3 AND idempotency_key=$4 AND operation='finance.annotation.upsert'
    RETURNING response_status,response_body`,common);
  assert.deepEqual(snapshot.rows,[{response_status:200,response_body:{id:annotationId}}]);
  const fact=await admin.query(`UPDATE finance_annotation_write_intents SET request_hash=$1
    WHERE agency_id=$2 AND actor_id=$3 AND key_hash=$4
    RETURNING owner_membership_id,kind,state,source_row_id,source_version,expected_annotation_version,annotation_id,response_status`,common);
  assert.deepEqual(fact.rows,[{owner_membership_id:actor.membershipId,kind:'upsert',state:'committed',source_row_id:legacySourceRow,
    source_version:'v1',expected_annotation_version:1,annotation_id:annotationId,response_status:200}]);
  return {f,key,keyHash,body,annotationId};
}
test('Admitted unguarded legacy commands recover under the current API without admitting new blind changes',async t=>{
  const {f,key,keyHash,body,annotationId}=await historicalUpdate(t);
  const removed=await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1 AND idempotency_key=$2',[f.h.agency,keyHash]);
  assert.equal(removed.rowCount,1);
  const before=await ledger(f);
  assert.equal((await f.http('PUT',{key,version:1,fields:{...body,note:'different command'}})).status,409);
  assert.equal((await f.http('PUT',{key,version:1,fields:body})).status,200);
  assert.deepEqual(await ledger(f),before);
  assert.equal((await f.http('PUT',{version:2,fields:body})).status,400);
  assert.equal((await f.current())[0].id,annotationId);
});
test('A legacy response snapshot can be upgraded by exact replay without manufacturing a new business change',async t=>{
  const {f,key,keyHash,body}=await historicalUpdate(t);
  const removed=await admin.query('DELETE FROM finance_annotation_write_intents WHERE agency_id=$1 AND key_hash=$2',[f.h.agency,keyHash]);
  assert.equal(removed.rowCount,1);
  const before=await ledger(f);
  assert.equal((await f.http('PUT',{key,version:1,fields:body})).status,200);
  const after=await ledger(f);
  assert.deepEqual(after.annotations,before.annotations);assert.deepEqual(after.audits,before.audits);
  assert.equal(after.intents.length,before.intents.length+1);
  assert.equal(after.intents.find(item=>item.key_hash===keyHash).request_hash,legacyRequestHash);
});
test('Original DELETE lookup cannot confirm a different reviewed identity without reconstructing its private command',async t=>{const f=await setup(t),a=await f.http('PUT'),key=randomUUID();assert.equal((await f.http('DELETE',{key,version:1,identity:a.body.id})).status,200);const r=await fetch(f.origin+'/v1/finance/source-rows/'+f.sourceRowId+'/annotation-write-intents/delete?sourceVersion=v1&annotationVersion=1',{headers:{'idempotency-key':key,'if-ocs-finance-annotation-id':randomUUID()}});await r.arrayBuffer();assert.equal(r.status,409);});
for(const kind of ['PUT','DELETE'])test('Reviewed '+kind+' holds the identity lock through its effect before concurrent replacement',async t=>{
 const f=await setup(t),a=await f.http('PUT'),original=(await admin.query('SELECT * FROM finance_reconciliation_annotations WHERE id=$1',[a.body.id])).rows[0],hold=f.h.hold(kind==='PUT'?'FROM finance_reconciliation_annotations a WHERE':'FOR UPDATE OF a');
 const change=f.http(kind,{version:1,identity:a.body.id,fields:{...f.body,note:'PRIVATE locked A'}});await hold.ready;
 const db=await admin.connect();let replacement;try{await db.query('BEGIN');const pid=(await db.query('SELECT pg_backend_pid() pid')).rows[0].pid;replacement=db.query('DELETE FROM finance_reconciliation_annotations WHERE id=$1',[a.body.id]);const deadline=Date.now()+3000;let blocked=false;while(Date.now()<deadline){if((await admin.query('SELECT cardinality(pg_blocking_pids($1)) n',[pid])).rows[0].n>0){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true,'replacement must wait for the reviewed row lock');hold.release();assert.equal((await change).status,200);await replacement;const b={...original,id:randomUUID(),version:1,note:'PRIVATE replacement B'};await db.query('INSERT INTO finance_reconciliation_annotations SELECT * FROM json_populate_record(NULL::finance_reconciliation_annotations,$1::json)',[JSON.stringify(b)]);await db.query('COMMIT');const before=await ledger(f);assert.equal((await f.http(kind,{version:1,identity:a.body.id})).status,412);assert.deepEqual(await ledger(f),before);assert.equal((await f.current())[0].id,b.id);
 }finally{hold.release();await replacement?.catch(()=>{});await db.query('ROLLBACK');db.release();await change;}
});
test('DELETE recovery attests its original identity after replacement and snapshot purge; legacy unknown identity stays unknown',async t=>{
 const f=await setup(t),a=await f.http('PUT'),key=randomUUID();assert.equal((await f.http('DELETE',{key,version:1,identity:a.body.id})).status,200);const b=await f.http('PUT');await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1',[f.h.agency]);
 const lookup=async identity=>{const r=await fetch(f.origin+'/v1/finance/source-rows/'+f.sourceRowId+'/annotation-write-intents/delete?sourceVersion=v1&annotationVersion=1',{headers:{'idempotency-key':key,...(identity!==undefined?{'if-ocs-finance-annotation-id':identity}:{})}});return{status:r.status,body:await r.json()};};
 const before=await ledger(f),correct=await lookup(a.body.id);assert.equal(correct.status,200);assert.equal(correct.body.reviewedAnnotationId,a.body.id);assert.equal(correct.body.annotationId,null);assert.equal((await lookup(b.body.id)).status,409);assert.deepEqual(await ledger(f),before);
 // Simulate only the historical absence of retained DELETE identity, never infer replacement B.
 await admin.query("UPDATE finance_annotation_write_intents SET annotation_id=NULL WHERE agency_id=$1 AND kind='delete'",[f.h.agency]);assert.equal((await lookup(a.body.id)).status,409);const legacy=await lookup();assert.equal(legacy.status,200);assert.equal(Object.hasOwn(legacy.body,'reviewedAnnotationId'),false);assert.equal(legacy.body.state,'committed');assert.equal((await f.current())[0].id,b.body.id);
});
