import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalPrivateStorageAdapter } from './private-storage.js';
import { createSignedTenantStorageBinding } from '../test/fixtures/signed-tenant-storage-binding.js';
import { assertDocumentBlobLifecycleStorageAdapter, assertDocumentBlobRemovalWorkerStorageAdapter, inspectDocumentBlobObject, readDocumentBlobRemovalReceipt, removeDocumentBlobIfUnchanged } from './document-blob-storage-lifecycle.js';

const object={storageKey:'agency/document/blob.pdf',objectVersion:'version-1',contentSha256:'a'.repeat(64),byteSize:120};
function createAdapter({failAfterDelete=false}={}){
  let current={...object};const receipts=new Map();
  return {
    kind:'synthetic-versioned-private-storage',
    async inspect({storageKey}){return current?.storageKey===storageKey?{objectVersion:current.objectVersion,contentSha256:current.contentSha256,byteSize:current.byteSize}:null},
    async removeIfUnchanged(input){
      if(!current||input.storageKey!==current.storageKey||input.objectVersion!==current.objectVersion||input.contentSha256!==current.contentSha256||input.byteSize!==current.byteSize)return{status:'changed'};
      const receipt={...input,deleted:true,receiptId:'receipt_1',deletedAt:'2026-01-01T00:00:00.000Z'};current=null;receipts.set(input.intentId,receipt);
      if(failAfterDelete)throw new Error('synthetic response lost after commit');
      return{status:'deleted',receipt};
    },
    async getRemovalReceipt({intentId}){return receipts.get(intentId)||null},
    replace(next){current={...next}},
  };
}

test('retention adapter contract rejects legacy storage and inspects an exact hash/size/version snapshot',async()=>{
  assert.throws(()=>assertDocumentBlobLifecycleStorageAdapter({kind:'legacy-private-storage',write(){},read(){},remove(){}}),/versioned conditional-delete/);
  const localAdapter=createLocalPrivateStorageAdapter({root:'/tmp/ocs-document-storage'});
  assert.throws(()=>assertDocumentBlobLifecycleStorageAdapter(localAdapter),/versioned conditional-delete/,
    'the regular local file adapter has no conditional object version or durable removal receipt and cannot enter retention deletion');
  const adapter=createAdapter();assert.equal(assertDocumentBlobLifecycleStorageAdapter(adapter),adapter);
  const firstInspection=await inspectDocumentBlobObject(adapter,object);
  assert.deepEqual(firstInspection,{status:'matched',...object});
  assert.deepEqual(await inspectDocumentBlobObject(adapter,firstInspection),firstInspection);
  assert.deepEqual(await inspectDocumentBlobObject(adapter,{...object,contentSha256:'b'.repeat(64)}),{status:'changed'});
  adapter.replace({...object,objectVersion:'version-2'});
  assert.deepEqual(await inspectDocumentBlobObject(adapter,firstInspection),{status:'changed'});
});

test('destructive worker storage gate requires immutable capabilities and the exact tenant resource binding',()=>{
  const resourceId='objects:synthetic-agency-a';
  const agencyId='11111111-1111-4111-8111-111111111111';
  const tenantStorageBinding=createSignedTenantStorageBinding({agencyId,resourceId});
  const capabilities=Object.freeze({scope:'tenant-private',versionedConditionalDelete:true,durableRemovalReceipts:true,abortSignal:true});
  const adapter=Object.freeze({...createAdapter(),resourceId,supportsAbortSignal:true,retentionCapabilities:capabilities});
  assert.equal(assertDocumentBlobRemovalWorkerStorageAdapter(adapter,{tenantStorageBinding,agencyId}),adapter);
  assert.throws(()=>assertDocumentBlobRemovalWorkerStorageAdapter(adapter,{tenantStorageBinding,agencyId:'22222222-2222-4222-8222-222222222222'}),/Tenant deployment manifest is invalid/);
  assert.throws(()=>assertDocumentBlobRemovalWorkerStorageAdapter(Object.freeze({...adapter,supportsAbortSignal:false}),{tenantStorageBinding,agencyId}),/tenant-bound retention capabilities/);
  assert.throws(()=>assertDocumentBlobRemovalWorkerStorageAdapter(Object.freeze({...adapter,retentionCapabilities:Object.freeze({...capabilities,durableRemovalReceipts:false})}),{tenantStorageBinding,agencyId}),/tenant-bound retention capabilities/);
  assert.throws(()=>assertDocumentBlobRemovalWorkerStorageAdapter({...adapter},{tenantStorageBinding,agencyId}),/tenant-bound retention capabilities/);
});

test('conditional delete pins storage key, version, hash and size and returns a bounded receipt',async()=>{
  const adapter=createAdapter();const request={...object,intentId:'intent_1'};
  const removed=await removeDocumentBlobIfUnchanged(adapter,request);
  assert.equal(removed.status,'deleted');assert.equal(removed.recoveredAfterAmbiguousResponse,false);
  assert.deepEqual(removed.receipt,{...request,deleted:true,receiptId:'receipt_1',deletedAt:'2026-01-01T00:00:00.000Z'});
  assert.equal(await readDocumentBlobRemovalReceipt(adapter,request).then(Boolean),true);
  assert.equal((await removeDocumentBlobIfUnchanged(adapter,request)).recoveredAfterAmbiguousResponse,true,'same intent retries return the durable receipt');
});

test('a lost delete response is recovered by the durable intent receipt, while absent/mismatched objects never claim deletion',async()=>{
  const adapter=createAdapter({failAfterDelete:true});const request={...object,intentId:'intent_2'};
  const recovered=await removeDocumentBlobIfUnchanged(adapter,request);
  assert.equal(recovered.status,'deleted');assert.equal(recovered.recoveredAfterAmbiguousResponse,true);
  assert.equal((await removeDocumentBlobIfUnchanged(adapter,request)).status,'deleted');
  const changed=await removeDocumentBlobIfUnchanged(adapter,{...request,intentId:'intent_3'});
  assert.deepEqual(changed,{status:'changed'});
});

test('receipt claims with altered intent or object identity fail closed',async()=>{
  const adapter=createAdapter();const request={...object,intentId:'intent_4'};
  const original=adapter.removeIfUnchanged;
  adapter.removeIfUnchanged=async input=>{const output=await original(input);return{...output,receipt:{...output.receipt,contentSha256:'b'.repeat(64)}}};
  await assert.rejects(removeDocumentBlobIfUnchanged(adapter,request),/versioned conditional-delete/);
});

test('inspection forwards native cancellation, rejects unsupported/forged signals and discards late metadata',async()=>{const controller=new AbortController();let calls=0,release;const adapter={...createAdapter(),supportsAbortSignal:true,inspect:async(_,options)=>{calls++;assert.equal(options.signal,controller.signal);return new Promise(r=>release=r)}};const reading=inspectDocumentBlobObject(adapter,object,{signal:controller.signal});controller.abort();release({...object});await assert.rejects(reading,e=>e.code==='DOCUMENT_BLOB_INSPECTION_ABORTED');assert.equal(calls,1);await assert.rejects(inspectDocumentBlobObject(adapter,object,{signal:controller.signal}),e=>e.code==='DOCUMENT_BLOB_INSPECTION_ABORTED');assert.equal(calls,1);await assert.rejects(inspectDocumentBlobObject(createAdapter(),object,{signal:new AbortController().signal}),TypeError);await assert.rejects(inspectDocumentBlobObject(adapter,object,{signal:{aborted:false}}),TypeError)});
test('provider inspection fields are captured once and non-string/coercible versions are rejected',async()=>{let versionReads=0,shaReads=0,sizeReads=0;const adapter={...createAdapter(),inspect:async()=>({get objectVersion(){versionReads++;return versionReads===1?'version-1':'PRIVATE-late'},get contentSha256(){shaReads++;return object.contentSha256},get byteSize(){sizeReads++;return object.byteSize}})};const r=await inspectDocumentBlobObject(adapter,object);assert.equal(r.objectVersion,'version-1');assert.deepEqual([versionReads,shaReads,sizeReads],[1,1,1]);for(const version of[true,42,{toString:()=> 'version-1'}]){const bad={...createAdapter(),inspect:async()=>({...object,objectVersion:version})};assert.deepEqual(await inspectDocumentBlobObject(bad,object),{status:'changed'})}});
