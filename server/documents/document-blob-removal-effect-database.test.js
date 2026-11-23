import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentBlobRemovalEffectDatabase} from './document-blob-removal-effect-database.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const actorId='00000000-0000-4000-8000-000000000019';
const lease={agencyId,intentId:'22222222-2222-4222-8222-222222222222',leaseToken:'33333333-3333-4333-8333-333333333333',leaseFence:'7'};

function fixture({failAt=null}={}){
  const calls=[];const client={
    async query(sql,values){calls.push({sql,values});if(sql===failAt)throw new Error(sql==='ROLLBACK'?'synthetic rollback failure':'synthetic query failure');
      if(sql.includes('app_begin_document_blob_removal_effect'))return{rows:[{intent_id:lease.intentId}]};
      if(sql.includes('app_finish_document_blob_removal_effect'))return{rows:[{status:values[4]}]};
      return{rows:[]};},
    release(destroy=false){calls.push({sql:destroy?'DESTROY':'RELEASE'});},
  };
  return{calls,pool:{async connect(){calls.push({sql:'CONNECT'});return client;}}};
}

test('PostgreSQL adapter keeps worker role, effect guard and receipt in one transaction',async()=>{
  const {pool,calls}=fixture();const database=createDocumentBlobRemovalEffectDatabase(pool);let tx;
  const result=await database.withTransaction({agencyId,actorId},async transaction=>{
    tx=transaction;
    await transaction.beginDocumentBlobRemovalEffect(lease);
    await transaction.finishDocumentBlobRemovalEffect({...lease,outcome:'bytes_removed',receipt:{receiptId:'receipt-1'}});
    return 'committed';
  });
  assert.equal(result,'committed');
  assert.deepEqual(calls.map(call=>call.sql),['CONNECT','BEGIN',"SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",'SET LOCAL ROLE ocs_document_blob_retention_worker',
    'SELECT * FROM public.app_begin_document_blob_removal_effect($1,$2,$3,$4)',
    'SELECT * FROM public.app_finish_document_blob_removal_effect($1,$2,$3,$4,$5,$6::jsonb,$7,$8)','COMMIT','RELEASE']);
  assert.equal(calls[5].values[5],JSON.stringify({receiptId:'receipt-1'}));
  await assert.rejects(tx.beginDocumentBlobRemovalEffect({...lease,agencyId:'44444444-4444-4444-8444-444444444444'}),/scoped lease/);
});

test('PostgreSQL adapter rolls back on callback failure and releases the client',async()=>{
  const {pool,calls}=fixture();const database=createDocumentBlobRemovalEffectDatabase(pool);
  await assert.rejects(database.withTransaction({agencyId,actorId},async()=>{throw new Error('synthetic storage outcome failure');}),/storage outcome failure/);
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','RELEASE']);
  assert.equal(calls.some(call=>call.sql==='COMMIT'),false);
});

test('PostgreSQL adapter rolls back if a fenced SQL transition fails',async()=>{
  const {pool,calls}=fixture({failAt:'SELECT * FROM public.app_finish_document_blob_removal_effect($1,$2,$3,$4,$5,$6::jsonb,$7,$8)'});
  const database=createDocumentBlobRemovalEffectDatabase(pool);
  await assert.rejects(database.withTransaction({agencyId,actorId},tx=>tx.finishDocumentBlobRemovalEffect({...lease,outcome:'reconcile_required',reason:'object_changed'})),/query failure/);
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','RELEASE']);
});

test('PostgreSQL adapter destroys a pooled client when rollback cannot be confirmed',async()=>{
  const {pool,calls}=fixture({failAt:'ROLLBACK'});const database=createDocumentBlobRemovalEffectDatabase(pool);
  await assert.rejects(database.withTransaction({agencyId,actorId},async()=>{throw new Error('synthetic callback failure');}),/callback failure/);
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','DESTROY']);
});
