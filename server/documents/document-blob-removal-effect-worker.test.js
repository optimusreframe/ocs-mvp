import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentBlobRemovalEffectWorker} from './document-blob-removal-effect-worker.js';
import {createSignedTenantStorageBinding} from '../test/fixtures/signed-tenant-storage-binding.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const workerActorId='00000000-0000-4000-8000-000000000019';
const tenantStorageBinding=createSignedTenantStorageBinding({agencyId,resourceId:'objects:synthetic-agency-a'});
const storageAdapter=Object.freeze({kind:'synthetic-abortable-storage',supportsAbortSignal:true,resourceId:tenantStorageBinding.resourceId,
  retentionCapabilities:Object.freeze({scope:'tenant-private',versionedConditionalDelete:true,durableRemovalReceipts:true,abortSignal:true}),
  async inspect(){return null;},async removeIfUnchanged(){return{status:'changed'};},async getRemovalReceipt(){return null;}});
function createWorker(options={}){return createDocumentBlobRemovalEffectWorker({pool:null,storageAdapter,tenantStorageBinding,agencyId,workerActorId,...options});}

function poolFixture({failLease=false,failRollback=false,leaseRows=[]}={}){
  const calls=[];const client={
    async query(sql,values){calls.push({sql,values});
      if(sql==='ROLLBACK'&&failRollback)throw new Error('synthetic rollback failure');
      if(sql.includes('app_lease_document_blob_deletion_intent')){
        if(failLease)throw new Error('private database detail');
        return{rows:leaseRows};
      }
      return{rows:[]};
    },
    release(destroy=false){calls.push({sql:destroy?'DESTROY':'RELEASE'});},
  };
  return{calls,pool:{async connect(){calls.push({sql:'CONNECT'});return client;}}};
}

function effectPoolFixture({held=false}={}){
  const calls=[];
  const intentId='22222222-2222-4222-8222-222222222222';
  const leaseToken='33333333-3333-4333-8333-333333333333';
  const storageKey='agencies/11111111-1111-4111-8111-111111111111/claims/44444444-4444-4444-8444-444444444444/documents/55555555-5555-4555-8555-555555555555';
  const candidate={intent_id:intentId,lease_token:leaseToken,lease_fence:'1',storage_key:storageKey,
    object_version:'demo-v1',content_sha256:'a'.repeat(64),byte_size:4};
  let effectCompleted=false;
  const pool={async connect(){
    calls.push({sql:'CONNECT'});
    return{
      async query(sql,values){
        calls.push({sql,values});
        if(sql.includes('app_lease_document_blob_deletion_intent'))return{rows:[{intent_id:intentId,lease_token:leaseToken,lease_fence:'1'}]};
        if(sql.includes('app_begin_document_blob_removal_effect'))return{rows:held||effectCompleted?[]:[candidate]};
        if(sql.includes('app_finish_document_blob_removal_effect')){
          effectCompleted=true;
          const receipt=values[5]===null?null:JSON.parse(values[5]);
          return{rows:[{status:values[4],removal_receipt:receipt?{receiptId:receipt.receiptId}:null}]};
        }
        return{rows:[]};
      },
      release(destroy=false){calls.push({sql:destroy?'DESTROY':'RELEASE'});},
    };
  }};
  return{pool,calls,candidate};
}

test('worker leases inside the NOLOGIN role and returns idle when no candidate is available',async()=>{
  const {pool,calls}=poolFixture();const worker=createWorker({pool});
  assert.deepEqual(await worker.processOne(),{status:'idle'});
  assert.deepEqual(calls.map(call=>call.sql),['CONNECT','BEGIN',
    "SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",
    'SET LOCAL ROLE ocs_document_blob_retention_worker',
    'SELECT * FROM public.app_lease_document_blob_deletion_intent($1,$2)','COMMIT','RELEASE']);
  assert.deepEqual(calls[4].values,[agencyId,120]);
});

test('worker skips database access after shutdown and closes the polling loop cleanly',async()=>{
  const {pool,calls}=poolFixture();const worker=createWorker({pool});
  const alreadyStopped=new AbortController();alreadyStopped.abort();
  assert.deepEqual(await worker.processOne({signal:alreadyStopped.signal}),{status:'interrupted'});
  assert.equal(calls.length,0,'a pre-aborted worker does not connect to PostgreSQL');
  const controller=new AbortController();
  assert.deepEqual(await worker.run({signal:controller.signal,onResult:()=>{controller.abort();throw new Error('synthetic observer failure');}}),{status:'stopped',processed:0});
  assert.equal(calls.filter(call=>call.sql==='CONNECT').length,1,'the running worker performs one bounded lease poll before shutdown');
});

test('worker lease errors are sanitized, rolled back, and released',async()=>{
  const {pool,calls}=poolFixture({failLease:true});const worker=createWorker({pool});
  await assert.rejects(worker.processOne(),error=>error.code==='DOCUMENT_BLOB_LEASE_FAILED'&&!error.message.includes('private database detail'));
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','RELEASE']);
});

test('worker lease connection is destroyed when rollback cannot be confirmed',async()=>{
  const {pool,calls}=poolFixture({failLease:true,failRollback:true});const worker=createWorker({pool});
  await assert.rejects(worker.processOne(),error=>error.code==='DOCUMENT_BLOB_LEASE_FAILED');
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','DESTROY']);
});

test('worker composition rejects unbounded leases and non-abortable providers',async()=>{
  const {pool,calls}=poolFixture();
  assert.throws(()=>createWorker({pool,leaseSeconds:30,storageTimeoutMs:30_000}),/bounds are invalid/);
  assert.throws(()=>createWorker({pool,storageAdapter:Object.freeze({...storageAdapter,supportsAbortSignal:false})}),/tenant-bound retention capabilities/);
  assert.throws(()=>createWorker({pool,storageAdapter:Object.freeze({...storageAdapter,resourceId:'objects:other-agency'})}),/tenant-bound retention capabilities/);
  const forgedBinding=Object.freeze({...tenantStorageBinding,resourceId:'objects:environment-override'});
  assert.throws(()=>createWorker({pool,tenantStorageBinding:forgedBinding}),/Tenant deployment manifest is invalid/);
  assert.throws(()=>createWorker({pool,storageAdapter:Object.freeze({...storageAdapter,retentionCapabilities:Object.freeze({...storageAdapter.retentionCapabilities,durableRemovalReceipts:false})})}),/tenant-bound retention capabilities/);
  assert.throws(()=>createWorker({pool,storageAdapter:{...storageAdapter}}),/tenant-bound retention capabilities/);
  assert.throws(()=>createWorker({pool,storageAdapter:Object.freeze({...storageAdapter,retentionCapabilities:Object.freeze({...storageAdapter.retentionCapabilities,versionedConditionalDelete:false})})}),/tenant-bound retention capabilities/);
  assert.throws(()=>createWorker({pool,storageAdapter:Object.freeze({...storageAdapter,retentionCapabilities:Object.freeze({...storageAdapter.retentionCapabilities,scope:'global'})})}),/tenant-bound retention capabilities/);
  const savedOverride=process.env.OCS_OBJECT_STORAGE_RESOURCE_ID;
  process.env.OCS_OBJECT_STORAGE_RESOURCE_ID='objects:environment-override';
  try{assert.doesNotThrow(()=>createWorker({pool}),'runtime selection derives from the signed binding and ignores environment substitution');}
  finally{if(savedOverride===undefined)delete process.env.OCS_OBJECT_STORAGE_RESOURCE_ID;else process.env.OCS_OBJECT_STORAGE_RESOURCE_ID=savedOverride;}
  assert.deepEqual(calls,[],'invalid storage composition is rejected synchronously before any worker lease');
});

test('worker removes only the leased synthetic object through the guarded effect and is idempotent',async()=>{
  const {pool,calls,candidate}=effectPoolFixture();
  const removed=[];
  const adapter=Object.freeze({...storageAdapter,
    async getRemovalReceipt(){return null;},
    async removeIfUnchanged(snapshot){
      removed.push(snapshot);
      return{status:'deleted',receipt:{...snapshot,deleted:true,receiptId:'receipt-demo-1',deletedAt:'2026-11-11T12:00:00.000Z'}};
    },
  });
  const worker=createDocumentBlobRemovalEffectWorker({pool,storageAdapter:adapter,tenantStorageBinding,agencyId,workerActorId});

  assert.deepEqual(await worker.processOne(),{status:'bytes_removed'});
  assert.deepEqual(await worker.processOne(),{status:'not_eligible'},'a completed intent cannot cause a second storage deletion');
  assert.equal(removed.length,1);
  assert.deepEqual(removed[0],{intentId:candidate.intent_id,storageKey:candidate.storage_key,objectVersion:'demo-v1',contentSha256:'a'.repeat(64),byteSize:4});
  assert.equal(calls.filter(({sql})=>sql.includes('app_begin_document_blob_removal_effect')).length,2);
  assert.equal(calls.filter(({sql})=>sql.includes('app_finish_document_blob_removal_effect')).length,1);
});

test('worker does not call storage when the guarded database operation sees a retention hold',async()=>{
  const {pool,calls}=effectPoolFixture({held:true});
  let storageCalls=0;
  const adapter=Object.freeze({...storageAdapter,async getRemovalReceipt(){storageCalls+=1;return null;},
    async removeIfUnchanged(){storageCalls+=1;return{status:'changed'};}});
  const worker=createDocumentBlobRemovalEffectWorker({pool,storageAdapter:adapter,tenantStorageBinding,agencyId,workerActorId});
  assert.deepEqual(await worker.processOne(),{status:'not_eligible'});
  assert.equal(storageCalls,0,'a database hold check is required before any storage request');
  assert.equal(calls.filter(({sql})=>sql.includes('app_finish_document_blob_removal_effect')).length,0);
});

test('worker reconciles a changed synthetic object and records no deletion receipt',async()=>{
  const {pool,calls}=effectPoolFixture();
  const adapter=Object.freeze({...storageAdapter,async getRemovalReceipt(){return null;},
    async removeIfUnchanged(){return{status:'changed'};}});
  const worker=createDocumentBlobRemovalEffectWorker({pool,storageAdapter:adapter,tenantStorageBinding,agencyId,workerActorId});
  assert.deepEqual(await worker.processOne(),{status:'reconcile_required'});
  const finish=calls.find(({sql})=>sql.includes('app_finish_document_blob_removal_effect'));
  assert.equal(finish.values[4],'reconcile_required');
  assert.equal(finish.values[5],null);
});
