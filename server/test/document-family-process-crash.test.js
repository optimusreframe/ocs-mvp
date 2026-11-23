import './family-dedicated-test-database.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
const apiEvidenceRoot=apiTestEvidenceDirectory(import.meta.url);
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,rm,stat,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {admin} from './staff-shared-view-api-fixture.js';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {familyCandidateFixture} from './document-family-job-candidate-fixture.js';
import {realControlPlaneFixture} from './family-real-control-plane-fixture.js';
import {seedDurableFamilyStorage,readDurableFamilyStorage} from './family-durable-storage-fixture.js';
function worker(t,input){
 const child=fork(new URL('./family-process-crash-child.js',import.meta.url),[],{stdio:['ignore','ignore','ignore','ipc'],env:process.env});
 const messages=[];let terminal;
 child.on('message',message=>{messages.push(message);});
 const exited=once(child,'exit').then(([code,signal])=>{terminal={code,signal};return terminal;});
 const wait=async predicate=>{const end=Date.now()+15000;while(!predicate()){if(terminal)throw Error('Synthetic worker exited before expected evidence '+JSON.stringify(messages));if(Date.now()>end)throw Error('Synthetic worker evidence deadline');await delay(25);}};
 t.after(async()=>{if(!terminal){child.kill('SIGKILL');await exited;}});
 child.send(input);return{child,messages,exited,wait};
}
test('Native SIGKILL worker recovery uses durable SQL and reconstructed synthetic provider',async t=>{
 const marker=(await admin.query('SELECT agency_id FROM ocs_runtime_identity')).rows[0];
 const base=await claimCommandFixture(t,'transition',{existingAgencyId:marker?.agency_id??null}),facts=[];
 for(const cut of ['provider_receipt','checkpoint_commit'])await t.test(cut,async t=>{
  const f=await familyCandidateFixture(t,{baseFixture:base,deferPrepare:true,ttlMs:3000,heartbeatMs:500});
  const cp=await realControlPlaneFixture(t,f.config.context.tenantDeployment.manifest);
  const root=await mkdtemp(join(tmpdir(),'ocs-family-crash-'));t.after(()=>rm(root,{recursive:true,force:true}));assert.equal((await stat(root)).mode&0o777,0o700);
  const objects=f.input.evidence.proposal.objects;assert.equal(objects.length,2);await seedDurableFamilyStorage(root,objects);
  const config={controlPlane:cp.childConfiguration(),storageRoot:root};
  const checkpoint=async()=>(await admin.query('SELECT * FROM document_family_worker_checkpoints WHERE deployment_id=$1 ORDER BY revision',[cp.manifest.deploymentId])).rows;
  const native=()=>f.repo.read({reservationId:f.request.reservationId}),initial=await native();
  const journal=()=>f.journal.journal({reservationId:f.request.reservationId,consumeEventId:initial.reservation.lastEvent.id});
  const first=worker(t,{...config,cut,forceCompetingCommit:cut==='checkpoint_commit'});await first.wait(()=>first.messages.some(x=>x.type==='cut'));
  assert.equal(first.messages.some(x=>x.type==='close'),false);
  assert.equal(first.child.kill('SIGKILL'),true);assert.deepEqual(await first.exited,{code:null,signal:'SIGKILL'});
  assert.equal(first.messages.some(x=>x.type==='result'||x.type==='close'),false);
  if(cut==='checkpoint_commit')assert.equal(first.messages.find(x=>x.type==='cut').checkpointOwner,true,'SIGKILL cut must belong to checkpoint COMMIT, not the competing readonly transaction');
  const partial=await native(),priorJournal=await journal(),head=await checkpoint();
  assert.equal(partial.reservation.state,'consumed');assert.equal(partial.completion,null);assert.equal(priorJournal.items.length,1);
  assert.equal(priorJournal.items[0].state,cut==='provider_receipt'?'attempt_started':'receipt_observed');
  assert.equal(head.length,cut==='checkpoint_commit'?1:0);
  const firstState=await readDurableFamilyStorage(root,objects);assert.equal(firstState.reduce((n,x)=>n+x.removeCalls,0),1);
  const original=priorJournal.items[0];const attemptRows=async()=>(await admin.query('SELECT * FROM document_family_object_removal_events WHERE agency_id=$1 AND intent_id=$2 ORDER BY ordinal',[f.agency,original.id])).rows;const oldAttempts=await attemptRows();const durableReceipt=firstState.find(x=>x.receipt)?.receipt;assert.equal(durableReceipt.intentId,original.id);
  const events=await cp.events(),last=events.at(-1);assert.ok(['acquired','renewed'].includes(last.event_type));assert.equal(events.some(x=>x.event_type==='released'),false);
  const lease={...cp.identity,leaseId:last.lease_id,generation:Number(last.generation),leaseDurationMs:cp.ttl};
  assert.equal(await cp.repo.assertRuntimeLeaseCurrent(lease),true);
  await assert.rejects(cp.repo.acquireRuntimeLease({...cp.identity,leaseId:randomUUID(),leaseDurationMs:cp.ttl}));
  const deadline=Date.now()+10000;while(await cp.repo.assertRuntimeLeaseCurrent(lease)){assert.ok(Date.now()<deadline,'real SQL lease expiry deadline');await delay(25);}
  assert.deepEqual(await cp.events(),events); // expiry must not be fabricated by a release or direct SQL mutation
  const second=worker(t,{...config,cut:null});await second.wait(()=>second.messages.some(x=>x.type==='result'));
  assert.deepEqual(await second.exited,{code:0,signal:null});assert.equal(second.messages.filter(x=>x.type==='close').length,1);
  assert.equal(second.messages.find(x=>x.type==='result').leaseReleased,true);
  const completed=await native(),finalJournal=await journal(),finalState=await readDurableFamilyStorage(root,objects);
  assert.deepEqual(completed.reservation,partial.reservation);assert.equal(completed.completion.coverage.complete,true);
  assert.equal(finalJournal.items.length,2);assert.deepEqual(finalState.find(x=>x.receipt?.intentId===original.id),firstState.find(x=>x.receipt?.intentId===original.id));
  assert.equal(finalState.reduce((n,x)=>n+x.removeCalls,0),2);assert.ok(finalState.every(x=>x.removeCalls===1));
  const recovered=finalJournal.items.find(x=>x.id===original.id);assert.equal(recovered.state,'receipt_observed');
  assert.deepEqual(recovered.lastEvent.receipt,durableReceipt);
  if(cut==='checkpoint_commit')assert.deepEqual(recovered,original);
  else assert.equal(recovered.lastEvent.ordinal,original.lastEvent.ordinal+1);
  const recoveredAttempts=await attemptRows();assert.deepEqual(recoveredAttempts.slice(0,oldAttempts.length),oldAttempts);assert.equal(recoveredAttempts.filter(x=>x.kind==='attempt_started').length,1);
  const next=(await cp.events()).slice(events.length);assert.equal(next[0].event_type,'acquired');assert.equal(Number(next[0].generation),1);assert.notEqual(next[0].lease_id,last.lease_id);assert.equal(next.at(-1).event_type,'released');
  const rows=await checkpoint();assert.deepEqual(rows.slice(0,head.length),head);assert.equal(rows.at(-1).lease_id,next[0].lease_id);
  const auditRows=(await admin.query("SELECT a.* FROM audit_events a JOIN document_family_worker_checkpoints c ON c.id=a.object_id AND c.agency_id=a.agency_id WHERE c.deployment_id=$1 AND a.event_type='document.family_checkpoint.saved'",[cp.manifest.deploymentId])).rows;assert.equal(auditRows.length,rows.length);
  for(const name of await readdir(root))assert.equal((await stat(join(root,name))).mode&0o777,0o600);
  facts.push({cut,...(cut==='checkpoint_commit'?{competingReadonlyCommit:true,cutOwnedByCheckpointTransaction:true}:{}),killedSignal:'SIGKILL',cleanupBeforeKill:false,oldLeaseUnreleased:true,duplicateBeforeExpiryDenied:true,realExpiryObserved:true,freshChildExit:0,oldIntentAndAttemptPreserved:true,oldReceiptExact:true,removeCalls:finalState.map(x=>x.removeCalls),checkpointPrefixExact:true,checkpointRows:rows.length,checkpointAuditRows:auditRows.length,finalLeaseReleased:true,filesPrivate:true,providerSynthetic:true});
 });
 if(facts.length===2){const evidenceRoot=apiEvidenceRoot;await mkdir(evidenceRoot,{recursive:true});await writeFile(join(evidenceRoot,'process-crash-facts.json'),JSON.stringify({cases:facts,processCrashVerified:true,productionEvidence:false},null,2));}
});
