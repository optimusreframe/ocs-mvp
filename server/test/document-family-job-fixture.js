import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {consentFixture} from './document-family-consent-fixture.js';
import {createDocumentFamilyJobService,createDocumentFamilyJobRepository} from '../documents/document-family-job.js';
import {createDocumentFamilyObjectJournal} from '../documents/document-family-object-journal.js';
import {clockFor,runtime} from '../documents/document-family-effect-preparation-test-fixture.js';import {createSignedTenantStorageBinding} from './fixtures/signed-tenant-storage-binding.js';
export async function familyJobFixture(t,{objects=true,consumed=true,timeout=10000,baseFixture=null}={}){
 const f=await consentFixture(t,{physicalObject:objects,historicalObject:objects,baseFixture}),terms=await f.repo.preview(f.requester,f.selectors),requestId=randomUUID();await f.repo.request(f.requester,{...f.selectors,requestId,termsFingerprint:terms.termsFingerprint});await f.repo.decide(f.reviewer,{documentId:f.document,requestId,decisionId:randomUUID(),result:'approve'});
 let active=true,runtimeActive=true,uncertain=false;const receipts=new Map(),removed=new Set(),io={remove:0,receipt:0,inspect:0};
 const adapter=Object.freeze({...f.adapter,async inspect(s,o){io.inspect++;return removed.has(s.storageKey)?null:f.adapter.inspect(s,o);},async removeIfUnchanged(s){io.remove++;removed.add(s.storageKey);const receipt={...s,deleted:true,receiptId:'synthetic-job-'+randomUUID(),deletedAt:'2026-11-18T00:00:00.123456Z'};if(uncertain)throw Error('synthetic unknown outcome');receipts.set(s.intentId,receipt);return {status:'deleted',receipt};},async getRemovalReceipt(s){io.receipt++;return receipts.get(s.intentId)??null;}});
 const clock=clockFor(f.agency),config={pool:f.workers,agencyId:f.agency,current:()=>active,runtimeCurrent:async()=>runtimeActive,storageAdapter:adapter,tenantStorageBinding:createSignedTenantStorageBinding({agencyId:f.agency,resourceId:f.resourceId}),clock,totalTimeoutMs:timeout,pageSize:1},instances=[];
 const make=(overrides={})=>{const v=createDocumentFamilyJobService({...config,...overrides});instances.push(v);return v;},job=make(),reservationId=randomUUID(),leaseEventId=randomUUID(),leaseToken=randomUUID(),consumeEventId=randomUUID();
 await job.enqueue({documentId:f.document,consentRequestId:requestId,reservationId,termsFingerprint:terms.termsFingerprint});
 async function consume(){const lease=await job.lease({reservationId,eventId:leaseEventId,leaseToken,leaseSeconds:30});return job.consume({reservationId,eventId:consumeEventId,leaseToken,leaseFence:lease.lastEvent.leaseFence});}if(consumed)await consume();
 const journal=createDocumentFamilyObjectJournal(config),repo=createDocumentFamilyJobRepository(config),request={reservationId,mode:'execute',maxObjects:100,afterOrdinal:0,runtimeLease:runtime(f.agency)};
 t.after(()=>{instances.forEach(x=>x.dispose());clock.dispose();});return {...f,consentRepo:f.repo,terms,consentRequestId:requestId,io,receipts,removed,adapter,config,job,repo,journal,request,consume,make,retire(){active=false;},retireRuntime(){runtimeActive=false;},uncertain(){uncertain=true;}};
}
