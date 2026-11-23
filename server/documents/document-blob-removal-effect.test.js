import test from 'node:test';
import assert from 'node:assert/strict';
import { runDocumentBlobRemovalEffect } from './document-blob-removal-effect.js';

const ids={agencyId:'11111111-1111-4111-8111-111111111111',intentId:'22222222-2222-4222-8222-222222222222',
  leaseToken:'33333333-3333-4333-8333-333333333333',workerActorId:'00000000-0000-4000-8000-000000000019',leaseFence:'7'};
const object={storageKey:'synthetic/agency/blob.pdf',objectVersion:'version-7',contentSha256:'a'.repeat(64),byteSize:12};
const candidate={intent_id:ids.intentId,lease_token:ids.leaseToken,lease_fence:ids.leaseFence,
  storage_key:object.storageKey,object_version:object.objectVersion,content_sha256:object.contentSha256,byte_size:object.byteSize};

function transactionDatabase({candidateRow=candidate,finishResult,events,onBegin=async()=>{},onFinish=async()=>{}}={}){
  return {
    async withTransaction(context,work){
      events.push(['begin',context]);
      try{
        const result=await work({
          async beginDocumentBlobRemovalEffect(input){events.push(['effect_begin',input]);await onBegin();return candidateRow;},
          async finishDocumentBlobRemovalEffect(input){events.push(['effect_finish',input]);await onFinish();return finishResult===null?null:finishResult??{status:input.outcome,removal_receipt:input.receipt??null};},
        });
        events.push(['commit']);return result;
      }catch(error){events.push(['rollback']);throw error;}
    },
  };
}

function createStorage({failAfterDelete=false}={}){
  let current={...object};const receipts=new Map();
  const adapter={
    kind:'synthetic-versioned-private-storage',
    supportsAbortSignal:true,
    async inspect({storageKey}){return current?.storageKey===storageKey?{objectVersion:current.objectVersion,contentSha256:current.contentSha256,byteSize:current.byteSize}:null;},
    async removeIfUnchanged(input){
      if(!current||input.storageKey!==current.storageKey||input.objectVersion!==current.objectVersion||input.contentSha256!==current.contentSha256||input.byteSize!==current.byteSize)return{status:'changed'};
      const receipt={...input,deleted:true,receiptId:'synthetic-receipt-1',deletedAt:'2026-11-02T15:00:00.000Z'};current=null;receipts.set(input.intentId,receipt);
      if(failAfterDelete)throw new Error('synthetic lost response');
      return{status:'deleted',receipt};
    },
    async getRemovalReceipt({intentId}){return receipts.get(intentId)??null;},
  };
  return {adapter,replace(next){current={...next};},get current(){return current;}};
}

test('effect wrapper keeps the transaction open across the versioned CAS and durable receipt',async()=>{
  const events=[];const storage=createStorage();
  const database=transactionDatabase({events,
    async onBegin(){assert.equal(storage.current.objectVersion,object.objectVersion);},
    async onFinish(){assert.equal(storage.current,null,'the exact synthetic object is removed before its receipt is committed');},
  });
  const result=await runDocumentBlobRemovalEffect({database,storageAdapter:storage.adapter,...ids});
  assert.equal(result.status,'bytes_removed');assert.equal(result.receiptId,'synthetic-receipt-1');
  assert.deepEqual(events.map(([name])=>name),['begin','effect_begin','effect_finish','commit']);
  assert.deepEqual(events[0][1],{agencyId:ids.agencyId,actorId:ids.workerActorId});
  assert.equal(events[2][1].outcome,'bytes_removed');
  assert.equal(events[2][1].receipt.objectVersion,object.objectVersion);
});

test('an ineligible lease never calls storage or records an outcome',async()=>{
  const events=[];const storage=createStorage();
  const result=await runDocumentBlobRemovalEffect({database:transactionDatabase({candidateRow:null,events}),storageAdapter:storage.adapter,...ids});
  assert.deepEqual(result,{status:'not_eligible'});assert.notEqual(storage.current,null);
  assert.deepEqual(events.map(([name])=>name),['begin','effect_begin','commit']);
});

test('an object replacement records reconciliation and leaves replacement bytes untouched',async()=>{
  const events=[];const storage=createStorage();
  storage.replace({...object,objectVersion:'version-8'});
  const result=await runDocumentBlobRemovalEffect({database:transactionDatabase({events}),storageAdapter:storage.adapter,...ids});
  assert.deepEqual(result,{status:'reconcile_required'});assert.equal(storage.current.objectVersion,'version-8');
  assert.equal(events.find(([name])=>name==='effect_finish')[1].reason,'object_changed');
});

test('an ambiguous adapter failure records reconciliation without leaking the exception',async()=>{
  const events=[];const storage=createStorage();
  storage.adapter.removeIfUnchanged=async()=>{throw new Error('synthetic private adapter detail');};
  const result=await runDocumentBlobRemovalEffect({database:transactionDatabase({events}),storageAdapter:storage.adapter,...ids});
  assert.deepEqual(result,{status:'reconcile_required'});
  const finish=events.find(([name])=>name==='effect_finish')[1];
  assert.equal(finish.reason,'ambiguous_storage_result');assert.equal(JSON.stringify(finish).includes('synthetic private adapter detail'),false);
});

test('storage timeout aborts delete and receipt lookups before recording ambiguity and releasing the transaction',async()=>{
  const events=[];const storage=createStorage();let observedSignal,receiptSignals=[];
  const readReceipt=storage.adapter.getRemovalReceipt;
  storage.adapter.getRemovalReceipt=async(input,options={})=>{receiptSignals.push(options.signal);return readReceipt(input);};
  storage.adapter.removeIfUnchanged=async(input,{signal}={})=>new Promise((resolve,reject)=>{
    observedSignal=signal;
    signal.addEventListener('abort',()=>reject(signal.reason??new Error('aborted')),{once:true});
  });
  const database=transactionDatabase({events,onFinish:async()=>assert.equal(observedSignal.aborted,true)});
  const result=await runDocumentBlobRemovalEffect({database,storageAdapter:storage.adapter,...ids,storageTimeoutMs:100});
  assert.deepEqual(result,{status:'reconcile_required'});
  assert.equal(events.find(([name])=>name==='effect_finish')[1].reason,'ambiguous_storage_result');
  assert.deepEqual(events.map(([name])=>name),['begin','effect_begin','effect_finish','commit']);
  assert.equal(receiptSignals.length,1,'aborted removal does not start a second unbounded receipt lookup');
  assert.equal(receiptSignals[0],observedSignal,'the preflight receipt lookup shares the bounded abort signal');
  assert.notEqual(storage.current,null,'an aborted synthetic request without a receipt does not claim the object was removed');
});

test('a lost deletion response resolves from the durable receipt before the finish transaction commits',async()=>{
  const events=[];const storage=createStorage({failAfterDelete:true});
  const result=await runDocumentBlobRemovalEffect({database:transactionDatabase({events}),storageAdapter:storage.adapter,...ids});
  assert.deepEqual(result,{status:'bytes_removed',receiptId:'synthetic-receipt-1'});
  assert.deepEqual(events.map(([name])=>name),['begin','effect_begin','effect_finish','commit']);
});

test('a failed receipt commit rolls back and leaves provider receipt available for a fenced retry',async()=>{
  const events=[];const storage=createStorage();
  await assert.rejects(runDocumentBlobRemovalEffect({
    database:transactionDatabase({events,finishResult:null}),storageAdapter:storage.adapter,...ids,
  }),/current lease fence/);
  assert.deepEqual(events.map(([name])=>name),['begin','effect_begin','effect_finish','rollback']);
  assert.equal(storage.current,null);
  const recovered=await storage.adapter.getRemovalReceipt({intentId:ids.intentId});assert.equal(recovered?.receiptId,'synthetic-receipt-1');
});

test('request validation rejects weak lease fences and missing transaction composition',async()=>{
  const storage=createStorage();const events=[];
  await assert.rejects(runDocumentBlobRemovalEffect({database:transactionDatabase({events}),storageAdapter:storage.adapter,...ids,leaseFence:'0'}),/fenced lease/);
  await assert.rejects(runDocumentBlobRemovalEffect({database:{},storageAdapter:storage.adapter,...ids}),/transaction-scoped/);
  await assert.rejects(runDocumentBlobRemovalEffect({database:transactionDatabase({events}),storageAdapter:storage.adapter,...ids,storageTimeoutMs:99}),/between 100 and 30000/);
  await assert.rejects(runDocumentBlobRemovalEffect({database:transactionDatabase({events}),storageAdapter:{...storage.adapter,supportsAbortSignal:false},...ids}),/abortable conditional deletion/);
  assert.deepEqual(events,[]);
});
