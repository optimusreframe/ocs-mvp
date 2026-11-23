import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {runPrivateDocumentFamilyJobWorker} from './document-family-job-supervised-run.js';import {signedContext} from './document-family-job-candidate-test-fixture.js';
const flags={private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,productionEvidence:false};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
function setup({save,renew}={}){const {context}=signedContext({ttlMs:900,heartbeatMs:200}),controller=new AbortController(),calls=[],entered=deferred();let active;
 const provider={async acquire(v){return active={...v,leaseId:randomUUID(),generation:1};},async assertCurrent(v){return v.generation===active?.generation;},async renew(v){calls.push('renew-start');entered.resolve();const value=renew?await renew(v):{...v,generation:v.generation+1};active=value;calls.push('renew-end');return value;},async release(v){calls.push('release:'+v.generation);return{released:true};}};
 const candidate={kind:'ocs-document-family-job-worker-candidate',runtime:'production',agencyId:context.agencyId,...flags,async processBatch(r){calls.push('batch');return{kind:'ocs-document-family-scheduler-batch-v1',...flags,agencyId:context.agencyId,mode:r.mode,visited:0,wrapped:true,items:[],cursor:{kind:'ocs-family-scheduler-cursor-v1',agencyId:context.agencyId,mode:r.mode,afterId:null,round:(r.cursor?.round??0)+1}};},async close(){calls.push('candidate-close');}};
 const checkpoint={load:async()=>null,async save(v,o){calls.push('checkpoint-start:'+v.runtimeLease.generation);const result=await save(v,{...o,provider,calls,entered});calls.push('checkpoint-end');return result;},async close(){calls.push('checkpoint-close');}};
 return{controller,calls,provider,entered,config:{context,prepareCandidate:async()=>candidate,leaseProvider:provider,checkpoint,signal:controller.signal,mode:'reconcile',limit:1,maxObjects:1,batchIntervalMs:100,maxBatches:1,startupTimeoutMs:500,checkpointTimeoutMs:700,shutdownTimeoutMs:400,onResult:()=>calls.push('observed')}};}
test('Own heartbeat cannot invalidate a checkpoint that spans its renewal interval',async()=>{
 const f=setup({save:async(v,{provider,calls})=>{await new Promise(r=>setTimeout(r,310));assert.equal(await provider.assertCurrent(v.runtimeLease),true,'Own renewal changed the pinned checkpoint generation before its final probe');calls.push('checkpoint-committed');return true;}});
 const result=await runPrivateDocumentFamilyJobWorker(f.config);assert.equal(result.confirmedCheckpoints,1);assert.ok(!f.calls.includes('renew-start')||f.calls.indexOf('renew-start')>f.calls.indexOf('checkpoint-committed'));assert.equal(f.calls.filter(x=>x==='observed').length,1);assert.equal(result.leaseReleased,true);
});
test('Renewal already in flight completes before a checkpoint captures its generation',async()=>{
 const hold=deferred(),f=setup({renew:async v=>{await hold.promise;return{...v,generation:v.generation+1};},save:async(v,{provider})=>{assert.equal(v.runtimeLease.generation,2);assert.equal(await provider.assertCurrent(v.runtimeLease),true);return true;}});
 const original=f.config.prepareCandidate;f.config.prepareCandidate=async()=>{const candidate=await original();const batch=candidate.processBatch;candidate.processBatch=async r=>{await f.entered.promise;setTimeout(()=>hold.resolve(),20);return batch(r);};return candidate;};
 const out=await runPrivateDocumentFamilyJobWorker(f.config);assert.equal(out.confirmedCheckpoints,1);assert.ok(f.calls.indexOf('renew-end')<f.calls.indexOf('checkpoint-start:2'));assert.equal(out.leaseReleased,true);
});
test('Unknown checkpoint deadline cancels a queued heartbeat and never renews after late completion',async()=>{
 const held=deferred(),started=deferred(),f=setup({save:async()=>{started.resolve();await held.promise;return true;}});f.config.checkpointTimeoutMs=300;f.config.checkpoint.close=async()=>{f.calls.push('checkpoint-close');held.resolve();};
 await assert.rejects(runPrivateDocumentFamilyJobWorker(f.config),e=>e.code==='DOCUMENT_FAMILY_RUN_TIMEOUT');await new Promise(r=>setImmediate(r));assert.equal(f.calls.filter(x=>x==='renew-start').length,0);assert.equal(f.calls.filter(x=>x==='observed').length,0);assert.ok(f.calls.indexOf('checkpoint-close')<f.calls.indexOf('candidate-close'));
});
test('Unknown own renewal closes the lane before a queued checkpoint can start',async()=>{
 const hold=deferred(),f=setup({renew:async()=>{await hold.promise;throw Error('PRIVATE renewal ACK unknown');},save:async()=>{assert.fail('A checkpoint ran after unknown renewal');}});
 const original=f.config.prepareCandidate;f.config.prepareCandidate=async()=>{const candidate=await original(),batch=candidate.processBatch;candidate.processBatch=async r=>{await f.entered.promise;setTimeout(()=>hold.resolve(),20);return batch(r);};return candidate;};
 const [result]=await Promise.allSettled([runPrivateDocumentFamilyJobWorker(f.config)]);if(result.status==='fulfilled')assert.equal(result.value.status,'lease-lost');else assert.equal(result.reason.code,'DOCUMENT_FAMILY_RUN_ABORTED');assert.equal(f.calls.filter(x=>x.startsWith('checkpoint-start:')).length,0);assert.equal(f.calls.filter(x=>x==='observed').length,0);assert.equal(f.calls.filter(x=>x==='candidate-close').length,1);
});


test('A committed own renewal not yet returned is settled before classifying a stale batch',async()=>{
 const committed=deferred(),publication=deferred(),events=[];let batches=0;
 const f=setup({renew:async prior=>{committed.resolve();await publication.promise;return{...prior,generation:prior.generation+1};},save:async v=>{assert.equal(v.runtimeLease.generation,2);return true;}});const prepare=f.config.prepareCandidate;
 f.config.prepareCandidate=async()=>{const candidate=await prepare(),batch=candidate.processBatch;candidate.processBatch=async r=>{if(++batches===1){await committed.promise;setImmediate(()=>publication.resolve());throw Error('PRIVATE stale generation after native commit');}return batch(r);};return candidate;};f.config.maxBatches=2;f.config.onEvent=e=>events.push(e.code);
 const out=await runPrivateDocumentFamilyJobWorker(f.config);assert.equal(out.status,'stopped');assert.equal(out.batches,2);assert.equal(out.confirmedCheckpoints,1);assert.equal(out.leaseReleased,true);assert.deepEqual(f.calls.filter(x=>x.startsWith('checkpoint-start:')),['checkpoint-start:2']);assert.equal(f.calls.filter(x=>x==='observed').length,1);assert.ok(events.includes('batch_lease_advanced_outcome_unknown'));assert.equal(f.calls.at(-1),'release:2');
});
test('Parent abort during a pending own-renewal publication does not publish or resume the failed batch',async()=>{
 const committed=deferred(),publication=deferred(),f=setup({renew:async prior=>{committed.resolve();await publication.promise;return{...prior,generation:prior.generation+1};},save:async()=>assert.fail('Aborted failed batch may not checkpoint')});const prepare=f.config.prepareCandidate;
 f.config.prepareCandidate=async()=>{const candidate=await prepare();candidate.processBatch=async()=>{await committed.promise;setImmediate(()=>{f.controller.abort();setImmediate(()=>publication.resolve());});throw Error('PRIVATE stale probe before abort');};return candidate;};f.config.maxBatches=2;
 const out=await runPrivateDocumentFamilyJobWorker(f.config);assert.equal(out.status,'stopped');assert.equal(out.batches,1);assert.equal(out.confirmedCheckpoints,0);assert.equal(out.leaseReleased,true);assert.equal(f.calls.filter(x=>x==='batch').length,0);assert.ok(!f.calls.some(x=>x.startsWith('checkpoint-start:')));assert.ok(!f.calls.includes('observed'));assert.equal(f.calls.filter(x=>x==='candidate-close').length,1);assert.equal(f.calls.at(-1),'release:2');
});
