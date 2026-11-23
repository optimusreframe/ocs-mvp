import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {signedContext} from './document-family-job-candidate-test-fixture.js';
import {runPrivateDocumentFamilyJobWorker} from './document-family-job-supervised-run.js';
const flags={private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,productionEvidence:false};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
function fixture(process,{renew}={}){
 const {context}=signedContext({ttlMs:900,heartbeatMs:200}),stop=new AbortController(),calls=[],renewing=deferred();let pin,active;
 const provider={async acquire(v){return active={...v,leaseId:randomUUID(),generation:1};},async assertCurrent(v){return active?.generation===v.generation;},async renew(v){calls.push('renew-start');renewing.resolve();if(renew)await renew();active={...v,generation:v.generation+1};calls.push('renew-end');return active;},async release(v){calls.push('release');return{released:true};}};
 const batch=r=>({kind:'ocs-document-family-scheduler-batch-v1',...flags,agencyId:context.agencyId,mode:r.mode,visited:0,wrapped:true,items:[],cursor:{kind:'ocs-family-scheduler-cursor-v1',agencyId:context.agencyId,mode:r.mode,afterId:null,round:(r.cursor?.round??0)+1}});
 const config={context,prepareCandidate:async p=>{pin=p;return{kind:'ocs-document-family-job-worker-candidate',runtime:'production',...flags,agencyId:context.agencyId,async processBatch(r){await process({r,pin,calls,provider,renewing});return batch(r);},async close(){calls.push('close');}};},leaseProvider:provider,checkpoint:{load:async()=>null,save:async()=>true,close:async()=>{}},signal:stop.signal,mode:'execute',limit:1,maxObjects:1,batchIntervalMs:100,maxBatches:1,startupTimeoutMs:500,checkpointTimeoutMs:400,shutdownTimeoutMs:500};
 return{config,stop,calls};
}
test('Own renewal waits for one object execution but remains free during the rest of the batch',async()=>{
 const f=fixture(async({r,pin,calls,provider,renewing})=>{
  assert.equal(typeof pin.withObjectLease,'function');
  await pin.withObjectLease(r.runtimeLease,async lease=>{calls.push('effect-start');await delay(310);assert.equal(await provider.assertCurrent(lease),true);calls.push('effect-end');},{signal:r.signal});
  await renewing.promise;
  calls.push('rest-of-batch');
 });
 const out=await runPrivateDocumentFamilyJobWorker(f.config);assert.equal(out.leaseReleased,true);assert.ok(f.calls.indexOf('renew-start')>f.calls.indexOf('effect-end'));assert.ok(f.calls.indexOf('renew-start')<f.calls.indexOf('rest-of-batch'));
});
test('Object entering after an in-flight renewal pins its latest generation without changing the original batch lease',async()=>{
 const held=deferred(),f=fixture(async({r,pin,provider,renewing})=>{
  assert.equal(typeof pin.withObjectLease,'function');await renewing.promise;setTimeout(()=>held.resolve(),20);
  await pin.withObjectLease(r.runtimeLease,async lease=>{assert.equal(lease.generation,2);assert.equal(r.runtimeLease.generation,1);assert.equal(await provider.assertCurrent(lease),true);assert.ok(Object.isFrozen(lease));},{signal:r.signal});
 },{renew:()=>held.promise});
 assert.equal((await runPrivateDocumentFamilyJobWorker(f.config)).leaseReleased,true);
});
test('An aborted queued object never enters after the real preceding effect settles',async()=>{
 const held=deferred(),f=fixture(async({r,pin,calls})=>{
  assert.equal(typeof pin.withObjectLease,'function');const queuedStop=new AbortController();
  const first=pin.withObjectLease(r.runtimeLease,async()=>{calls.push('first');await held.promise;},{signal:r.signal});
  const second=pin.withObjectLease(r.runtimeLease,async()=>calls.push('late-effect'),{signal:queuedStop.signal});const denied=assert.rejects(second,e=>e.code==='DOCUMENT_FAMILY_RUN_ABORTED');
  await delay(20);queuedStop.abort();held.resolve();await first;await denied;
 });
 await runPrivateDocumentFamilyJobWorker(f.config);assert.ok(!f.calls.includes('late-effect'));
});
test('A foreign lease cannot enter the local object lane',async()=>{
 const f=fixture(async({r,pin,calls})=>{
  assert.equal(typeof pin.withObjectLease,'function');await assert.rejects(pin.withObjectLease({...r.runtimeLease,leaseId:randomUUID()},async()=>calls.push('foreign-effect'),{signal:r.signal}),e=>e.code==='DOCUMENT_FAMILY_RUN_LEASE_CHANGED');
 });
 await runPrivateDocumentFamilyJobWorker(f.config);assert.ok(!f.calls.includes('foreign-effect'));
});
test('Expiry while an effect is still settling cancels the queued renewal and cannot publish a checkpoint',async()=>{
 const held=deferred();let settling;
 const f=fixture(async({r,pin,calls})=>{
  settling=pin.withObjectLease(r.runtimeLease,async()=>{calls.push('held-effect');await held.promise;calls.push('settled-effect');},{signal:r.signal});
  await new Promise(resolve=>r.signal.addEventListener('abort',resolve,{once:true}));
 });
 const prepare=f.config.prepareCandidate;
 f.config.prepareCandidate=async p=>{const candidate=await prepare(p),close=candidate.close;candidate.close=async()=>{await close();held.resolve();await settling;};return candidate;};
 const out=await runPrivateDocumentFamilyJobWorker(f.config);
 assert.equal(out.status,'lease-lost');assert.equal(out.confirmedCheckpoints,0);assert.equal(out.leaseReleased,true);
 assert.equal(f.calls.filter(c=>c==='renew-start').length,0);assert.equal(f.calls.filter(c=>c==='held-effect').length,1);
 assert.ok(f.calls.indexOf('close')<f.calls.indexOf('settled-effect'));
});
