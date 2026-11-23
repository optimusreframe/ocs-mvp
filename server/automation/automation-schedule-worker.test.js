import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {createAutomationScheduleWorker} from './automation-schedule-worker-core.js';
import {createAutomationScheduleWorkerRepository} from './automation-schedule-worker-repository.js';
import {installAutomationScheduleWorkerShutdownHandlers,runLocalAutomationScheduleWorker} from './automation-schedule-worker.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const actorId='00000000-0000-4000-8000-000000000022';
const actionId='21111111-1111-4111-8111-111111111111';
const leaseToken='31111111-1111-4111-8111-111111111111';

test('schedule worker converts only fenced leases into local approval draft outcomes',async()=>{
  const calls=[];
  const worker=createAutomationScheduleWorker({repository:{
    async lease(input){calls.push(['lease',input]);return {id:actionId,lease_token:leaseToken};},
    async finish(input){calls.push(['finish',input]);return {status:'created',approval_id:'41111111-1111-4111-8111-111111111111',terminal_reason:null};},
  }});
  assert.deepEqual(await worker.processOne(),{status:'created',terminalReason:null,approvalId:'41111111-1111-4111-8111-111111111111'});
  assert.deepEqual(calls,[['lease',{leaseSeconds:300}],['finish',{actionId,leaseToken}]]);
});

test('schedule worker reports idle, stale lease, and cancellation as bounded outcomes',async()=>{
  const outcomes=[null,{id:actionId,lease_token:leaseToken},{id:actionId,lease_token:leaseToken}];
  const finishes=[null,{status:'cancelled',terminal_reason:'source_changed',approval_id:null},{status:'expired',terminal_reason:'expired',approval_id:null}];
  const worker=createAutomationScheduleWorker({repository:{lease:async()=>outcomes.shift(),finish:async()=>finishes.shift()}});
  assert.deepEqual(await worker.processOne(),{status:'idle'});
  assert.deepEqual(await worker.processOne(),{status:'lease_lost'});
  assert.deepEqual(await worker.processOne(),{status:'cancelled',terminalReason:'source_changed',approvalId:null});
});

test('schedule worker stops after an abort during idle polling without leasing again',async()=>{
  const controller=new AbortController();let leases=0;let sleeps=0;
  const worker=createAutomationScheduleWorker({pollIntervalMs:250,repository:{async lease(){leases++;return null},async finish(){throw new Error('finish should not run while idle')}},sleep:async(_ms,signal)=>{sleeps++;assert.equal(signal,controller.signal);controller.abort();}});
  assert.deepEqual(await worker.run({signal:controller.signal,onResult:()=>{}}),{status:'stopped'});assert.equal(leases,1);assert.equal(sleeps,1);
});

test('schedule worker leaves an acquired action leased when runtime aborts during acquisition',async()=>{
  const controller=new AbortController();let resolveLease;let finishes=0;
  const worker=createAutomationScheduleWorker({repository:{lease:()=>new Promise((resolve)=>{resolveLease=resolve;}),async finish(){finishes++;return{status:'created'};}}});
  const operation=worker.processOne({signal:controller.signal});
  await new Promise((resolve)=>setImmediate(resolve));
  controller.abort();resolveLease({id:actionId,lease_token:leaseToken});
  assert.deepEqual(await operation,{status:'interrupted'});assert.equal(finishes,0,'runtime cancellation must not finalize a leased action');
});

test('schedule worker observations expose only a frozen allowlisted status event',async()=>{
  const controller=new AbortController();let finished=0;let observed;
  const worker=createAutomationScheduleWorker({repository:{async lease(){return{id:actionId,lease_token:leaseToken,event_data:{claimId:'claim-private-demo'}}},async finish(){finished++;return{status:'created',approval_id:'41111111-1111-4111-8111-111111111111',terminal_reason:null}}}});
  await worker.run({signal:controller.signal,onResult(event){observed=event;controller.abort();}});
  assert.equal(finished,1);
  assert.deepEqual(observed,{eventType:'automation.schedule',status:'created'});
  assert.deepEqual(Object.keys(observed).sort(),['eventType','status']);
  assert.equal(Object.isFrozen(observed),true);
  assert.equal(JSON.stringify(observed).includes(actionId),false);
});

test('schedule worker observer exceptions cannot retry an already-finished action',async()=>{
  const controller=new AbortController();let finishes=0,observations=0;
  const worker=createAutomationScheduleWorker({repository:{async lease(){return{id:actionId,lease_token:leaseToken}},async finish(){finishes++;return{status:'created',approval_id:'41111111-1111-4111-8111-111111111111'}}}});
  const result=await worker.run({signal:controller.signal,onResult(){observations++;controller.abort();throw new Error('observer unavailable');}});
  assert.deepEqual(result,{status:'stopped'});assert.equal(finishes,1);assert.equal(observations,1);
});

test('schedule worker maps unexpected repository states to a closed failed observation',async()=>{
  const controller=new AbortController();let observed;
  const worker=createAutomationScheduleWorker({repository:{async lease(){return{id:actionId,lease_token:leaseToken}},async finish(){return{status:'private_state',approval_id:'41111111-1111-4111-8111-111111111111'}}}});
  await worker.run({signal:controller.signal,onResult(event){observed=event;controller.abort();}});
  assert.deepEqual(observed,{eventType:'automation.schedule',status:'failed'});
  assert.deepEqual(Object.keys(observed).sort(),['eventType','status']);
});

test('worker default logs contain only outcome status, never ids, tokens, or payloads',async()=>{
  const originalWrite=process.stdout.write;let output='';const controller=new AbortController();
  process.stdout.write=(chunk)=>{output+=String(chunk);return true};
  try{
    const worker=createAutomationScheduleWorker({pollIntervalMs:250,repository:{async lease(){return{id:actionId,lease_token:leaseToken,event_data:{claimId:'claim-private-demo'},action:{summary:'private draft text'}}},async finish(){controller.abort();return{status:'created',approval_id:'41111111-1111-4111-8111-111111111111',terminal_reason:null}}}});
    await worker.run({signal:controller.signal});
  }finally{process.stdout.write=originalWrite;}
  assert.equal(output,'','an abort after completion suppresses post-abort worker observations');assert.equal(output.includes(actionId),false);assert.equal(output.includes(leaseToken),false);assert.equal(output.includes('claim-private-demo'),false);assert.equal(output.includes('private draft text'),false);
});

test('schedule worker repository fences operations through tenant-local transactions and limited SQL functions',async()=>{
  const calls=[];
  const client={async query(sql,parameters=[]){calls.push([sql,parameters]);if(sql==='SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed')return {rows:[{allowed:true}]};if(sql.startsWith('SELECT * FROM public.app_lease_automation_scheduled_action'))return {rows:[{id:actionId}]};return {rows:[]};},release(){calls.push(['release',[]]);}};
  const repository=createAutomationScheduleWorkerRepository({pool:{connect:async()=>client},agencyId,workerActorId:actorId});
  await repository.lease();
  assert.ok(calls.some(([sql])=>sql==='SET LOCAL ROLE ocs_automation_scheduled_worker'));
  assert.ok(calls.some(([sql,args])=>sql.includes("set_config('ocs.agency_id'")&&args[0]===agencyId&&args[1]===actorId));
  assert.ok(calls.some(([sql])=>sql.startsWith('SELECT * FROM public.app_lease_automation_scheduled_action')));
  assert.equal(calls.at(-2)[0],'COMMIT');
  assert.equal(calls.at(-1)[0],'release');
});

test('schedule worker repository destroys a pooled client when rollback cannot be confirmed',async()=>{
  const calls=[];
  const client={async query(sql){calls.push(sql);if(sql==='SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed')return{rows:[{allowed:true}]};if(sql.startsWith('SELECT * FROM public.app_lease_automation_scheduled_action'))throw new Error('synthetic lease query failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]};},release(destroy=false){calls.push(destroy?'destroy':'release')}};
  const repository=createAutomationScheduleWorkerRepository({pool:{connect:async()=>client},agencyId,workerActorId:actorId});
  await assert.rejects(()=>repository.lease(),/synthetic lease query failure/);
  assert.deepEqual(calls.slice(-2),['ROLLBACK','destroy']);
});

test('schedule worker repository rolls back a lease transition if runtime aborts before commit',async()=>{
  const controller=new AbortController();const calls=[];
  const client={async query(sql){calls.push(sql);if(sql==='SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed')return{rows:[{allowed:true}]};if(sql.startsWith('SELECT * FROM public.app_lease_automation_scheduled_action')){controller.abort();return{rows:[{id:actionId}]};}return{rows:[]};},release(){calls.push('release')}};
  const repository=createAutomationScheduleWorkerRepository({pool:{connect:async()=>client},agencyId,workerActorId:actorId});
  await assert.rejects(()=>repository.lease({signal:controller.signal}),{code:'OCS_AUTOMATION_SCHEDULE_INTERRUPTED'});
  assert.ok(calls.includes('ROLLBACK'));assert.equal(calls.includes('COMMIT'),false);
});

test('schedule worker repository rolls back action finalization when runtime aborts during the transition',async()=>{
  const controller=new AbortController();const calls=[];
  const client={async query(sql){calls.push(sql);if(sql==='SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed')return{rows:[{allowed:true}]};if(sql.startsWith('SELECT * FROM public.app_finish_automation_scheduled_action')){controller.abort();return{rows:[{status:'created'}]};}return{rows:[]};},release(){calls.push('release')}};
  const repository=createAutomationScheduleWorkerRepository({pool:{connect:async()=>client},agencyId,workerActorId:actorId});
  await assert.rejects(()=>repository.finish({actionId,leaseToken,signal:controller.signal}),{code:'OCS_AUTOMATION_SCHEDULE_INTERRUPTED'});
  assert.ok(calls.includes('ROLLBACK'));assert.equal(calls.includes('COMMIT'),false,'an interrupted draft transition must not commit');
});

test('schedule worker runtime rejects production and non-local database targets before opening a pool',async()=>{
  let opened=false;
  await assert.rejects(runLocalAutomationScheduleWorker({env:{OCS_RUNTIME:'production'},poolFactory:()=>{opened=true;}}),/local-development/);
  await assert.rejects(runLocalAutomationScheduleWorker({env:{OCS_RUNTIME:'local-development',OCS_AUTOMATION_SCHEDULE_WORKER_AGENCY_ID:agencyId,OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_URL:'postgres://worker:secret@example.invalid/ocs_local'}}),/loopback/);
  assert.equal(opened,false);
});

test('local worker readiness and SIGTERM shutdown release its pool cleanly',async()=>{
  const controller=new AbortController();const processObject=new EventEmitter();const installed=installAutomationScheduleWorkerShutdownHandlers({controller,processObject});
  const calls=[];const client={async query(sql){calls.push(sql);if(sql==='SELECT public.app_verify_automation_scheduled_worker_identity($1) AS allowed')return{rows:[{allowed:true}]};if(sql.startsWith('SELECT * FROM public.app_lease_automation_scheduled_action'))return{rows:[]};return{rows:[]}},release(){calls.push('release')}};
  let poolEnded=false;const env={OCS_RUNTIME:'local-development',OCS_AUTOMATION_SCHEDULE_WORKER_AGENCY_ID:agencyId,OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_URL:'postgres://ocs_automation_scheduled_worker_local:synthetic@127.0.0.1:55432/ocs_local'};
  try{
    const result=await runLocalAutomationScheduleWorker({env,signal:controller.signal,pollIntervalMs:250,poolFactory:()=>({connect:async()=>client,end:async()=>{poolEnded=true}}),sleep:async()=>processObject.emit('SIGTERM'),onResult:()=>{}});
    assert.deepEqual(result,{status:'stopped'});assert.equal(poolEnded,true);assert.equal(calls.filter(sql=>sql==='release').length,2,'readiness and poll transactions release their connections');assert.ok(calls.includes('BEGIN READ ONLY'));
  }finally{installed.remove();}
  assert.equal(processObject.listenerCount('SIGINT'),0);assert.equal(processObject.listenerCount('SIGTERM'),0);
});

