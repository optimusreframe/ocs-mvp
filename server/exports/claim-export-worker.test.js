import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertOcsLocalDatabaseUrl, localClaimExportWorkerDatabaseUrl } from '../db/local-config.js';
import { LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID } from '../db/claim-export-worker-role.js';
import { createClaimExportWorker } from './claim-export-worker-core.js';
import { formatLocalClaimExportStatus, runClaimExportWorker } from './claim-export-worker.js';

const agencyId = '11111111-1111-4111-8111-111111111111';

test('export worker retains publication after COMMIT error even when ROLLBACK is acknowledged', async () => {
  const jobId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',leaseToken='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';let connects=0,commits=0,finishes=0;const stored=new Set();
  const pool={async connect(){const index=++connects;return{async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};
    if(index===1&&sql.startsWith('SELECT * FROM app_lease_claim_export_job'))return{rows:[{id:jobId,lease_token:leaseToken,filters:{}}]};
    if(index===2&&sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows'))return{rows:[{claim_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',claim_number:'OCS-DEMO',client_name:'Synthetic',loss_date:'2026-11-16',loss_type:'water',region:'FL',status:'open',stage:'intake',updated_at:'2026-11-16T00:00:00Z'}]};
    if(index===2&&sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')){finishes++;return{rows:[{id:jobId,status:finishes===1?'ready':'queued',attempts:1,failure_code:null}]}}
    if(index===2&&sql==='COMMIT'&&++commits===1)throw Error('Synthetic lost publication COMMIT ACK');
    return{rows:[]};
  },release(){}}}};
  const storage={kind:'synthetic-export-storage',async write({storageKey}){stored.add(storageKey)},async read(){throw Error('not used')},async remove({storageKey}){stored.delete(storageKey)}};
  const worker=createClaimExportWorker({pool,privateStorageAdapter:storage,agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});
  const result=await worker.processOne();assert.equal(stored.size,1,'a possibly committed publication must keep its object');assert.equal(result.status,'interrupted');assert.equal(finishes,1,'do not record a failure after uncertain publication');
});

test('local claim export output formats only known job statuses', () => {
  const output=formatLocalClaimExportStatus({status:'ready\nprivate-client.csv',jobId:'private-job',rowCount:99});
  assert.equal(output,'claims export worker: unknown');
  assert.doesNotMatch(output,/private|\.csv/);
  assert.equal(formatLocalClaimExportStatus({status:'lease_lost'}),'claims export worker: lease_lost');
});

function idlePool() {
  const calls = [];
  return {
    calls,
    async connect() {
      return {
        async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};
          calls.push(sql);
          if (sql.startsWith('SELECT * FROM app_lease_claim_export_job')) return { rows: [] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
}

test('claims export worker database URL is local-only and uses its dedicated login', () => {
  const url = localClaimExportWorkerDatabaseUrl({ env: {
    DATABASE_URL: 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local',
    OCS_CLAIM_EXPORT_WORKER_DATABASE_PASSWORD: 'synthetic-local-secret-value-at-least-32-chars',
  } });
  assert.deepEqual(assertOcsLocalDatabaseUrl(url, 'ocs_claim_export_worker_local'), new URL(url));
  assert.equal(new URL(url).pathname, '/ocs_local');
  assert.throws(() => assertOcsLocalDatabaseUrl('postgres://worker:secret@db.example.test:5432/ocs', 'ocs_claim_export_worker_local'), /loopback/);
  assert.equal(LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID, '00000000-0000-4000-8000-000000000058');
});

test('worker refuses non-local execution before opening a database connection', async () => {
  await assert.rejects(() => runClaimExportWorker({ env: { OCS_RUNTIME: 'production' } }), /local-development/);
});

test('worker requires read-only tenant identity preflight before creating its processing pool', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-worker-preflight-'));
  await chmod(root, 0o700);
  let workerStarted = false;
  try {
    await assert.rejects(() => runClaimExportWorker({
      env: {
        OCS_RUNTIME: 'local-development',
        OCS_CLAIM_EXPORT_WORKER_AGENCY_ID: agencyId,
        OCS_LOCAL_DOCUMENT_ROOT: root,
        OCS_CLAIM_EXPORT_WORKER_DATABASE_URL: 'postgres://ocs_claim_export_worker_local:synthetic@127.0.0.1:55432/ocs_local',
      },
      preflight: async () => ({ status: 'blocked', checks: [{ name: 'tenant_identity', status: 'blocked' }] }),
      onResult: () => { workerStarted = true; },
    }), /failed_checks=tenant_identity/);
    assert.equal(workerStarted, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('worker waits on an empty queue and shuts down without opening private storage', async () => {
  const pool = idlePool();
  let writes = 0;
  const worker = createClaimExportWorker({
    pool, documentRoot: '/tmp/ocs-private', agencyId, workerActorId: LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID,
    writeObject: async () => { writes += 1; throw new Error('must remain idle'); },
  });
  assert.deepEqual(await worker.processOne(), { status: 'idle' });
  assert.equal(writes, 0);
  assert.equal(pool.calls.at(-1), 'COMMIT');
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await worker.run({ signal: controller.signal }), { status: 'stopped', processed: 0 });
});

test('claim export lease destroys the pooled client when rollback cannot be confirmed', async () => {
  const statements=[];const client={async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};statements.push(sql);if(sql.startsWith('SELECT * FROM app_lease_claim_export_job'))throw new Error('synthetic lease failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){statements.push(destroy?'DESTROY':'RELEASE')}};
  const worker=createClaimExportWorker({pool:{async connect(){return client}},privateStorageAdapter:{kind:'synthetic-export-storage',async write(){},async read(){},async remove(){}},agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});
  await assert.rejects(worker.processOne(),error=>error.code==='CLAIM_EXPORT_LEASE_FAILED');
  assert.deepEqual(statements.slice(-2),['ROLLBACK','DESTROY']);
});

test('claim export shutdown rolls back a leased job before opening its processing transaction',async()=>{
  const controller=new AbortController();const calls=[];
  const client={async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};calls.push(sql);if(sql.startsWith('SELECT * FROM app_lease_claim_export_job')){controller.abort();return{rows:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',lease_token:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',filters:{}}]};}return{rows:[]};},release(){calls.push('release')}};
  const worker=createClaimExportWorker({pool:{async connect(){return client}},privateStorageAdapter:{kind:'synthetic-export-storage',async write(){throw new Error('storage must not open')},async read(){},async remove(){}},agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});
  assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});
  assert.equal(calls.includes('COMMIT'),false);assert.equal(calls.includes('ROLLBACK'),true);assert.equal(calls.filter(sql=>sql==='BEGIN').length,1,'no processing transaction begins after the aborted lease transaction');
});

test('claim export preserves a possibly published object and destroys the client after uncertain rollback', async () => {
  const jobId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';const leaseToken='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';const statements=[];
  let connects=0;let releaseResult;const stored=new Set();let retainedBuffer;
  const pool={async connect(){connects+=1;const index=connects;return{async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};statements.push(`${index}:${sql}`);if(index===1&&sql.startsWith('SELECT * FROM app_lease_claim_export_job'))return{rows:[{id:jobId,lease_token:leaseToken,filters:{}}]};if(index===2&&sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows'))return{rows:[{claim_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',claim_number:'OCS-DEMO-1',client_name:'Synthetic Policyholder',loss_date:'2026-10-01',loss_type:'water',region:'Florida',status:'in_progress',stage:'intake',updated_at:'2026-10-02T00:00:00.000Z'}]};if(index===2&&sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced'))return{rows:[{id:jobId,status:'ready',attempts:1,failure_code:null}]};if(index===2&&sql==='COMMIT')throw new Error('synthetic connection lost during commit');if(index===2&&sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){releaseResult={index,destroy}}}}};
  const storage={kind:'synthetic-export-storage',async write({storageKey,bytes}){retainedBuffer=bytes;stored.add(storageKey)},async read(){throw new Error('not used')},async remove({storageKey}){stored.delete(storageKey)}};
  const worker=createClaimExportWorker({pool,privateStorageAdapter:storage,agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});

  assert.deepEqual(await worker.processOne(),{status:'interrupted',jobId});
  assert.equal(releaseResult.index,2);assert.equal(releaseResult.destroy,true);
  assert.equal(connects,2,'the worker does not reuse the connection after uncertain rollback');
  assert.equal(stored.size,1,'the object remains available if the publication transaction committed');
  assert.ok(retainedBuffer.every(byte=>byte===0),'generated claim bytes are cleared after preserving the object');
  assert.equal(statements.filter(entry=>entry.endsWith('ROLLBACK')).length,1);
});

test('claim export finish failure destroys a connection when its rollback fails', async () => {
  const jobId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';const leaseToken='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';const statements=[];let connects=0;let releaseResult;
  const pool={async connect(){connects+=1;const index=connects;return{async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};statements.push(`${index}:${sql}`);if(index===1&&sql.startsWith('SELECT * FROM app_lease_claim_export_job'))return{rows:[{id:jobId,lease_token:leaseToken,filters:{}}]};if(index===2&&sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows'))throw new Error('synthetic source failure');if(index===2&&sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced'))throw new Error('synthetic finish failure');if(index===2&&sql==='ROLLBACK'&&statements.filter(entry=>entry.endsWith('ROLLBACK')).length===2)throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){if(index===2)releaseResult=destroy}}}};
  const worker=createClaimExportWorker({pool,privateStorageAdapter:{kind:'synthetic-export-storage',async write(){},async read(){},async remove(){}},agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});
  await assert.rejects(worker.processOne(),error=>error.code==='CLAIM_EXPORT_FINISH_FAILED');
  assert.equal(statements.filter(entry=>entry.endsWith('ROLLBACK')).length,2,'source transaction rolls back, then the finish transaction rollback is attempted');
  assert.equal(releaseResult,true,'the connection is destroyed after the finish rollback cannot be confirmed');
});

test('claim export observation is bounded and sink failures do not stop idle shutdown',async()=>{
  const pool=idlePool();const worker=createClaimExportWorker({pool,documentRoot:'/tmp/ocs-private',agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});
  const controller=new AbortController();let event;
  assert.deepEqual(await worker.run({signal:controller.signal,onResult:async(value)=>{event=value;controller.abort();throw new Error('synthetic async observer failure');}}),{status:'stopped',processed:0});
  assert.deepEqual(event,{status:'idle'});
  assert.deepEqual(Object.keys(event),['status']);
  assert.equal(Object.isFrozen(event),true);
  assert.equal(pool.calls.filter(sql=>sql.startsWith('SELECT * FROM app_lease_claim_export_job')).length,1);
});

test('worker removes the exact tenant-scoped artifact when storage writes partially and then fails', async () => {
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const workerActorId = LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID;
  const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const leaseToken = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const calls = [];
  const pool = {
    async connect() {
      return {
        async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};
          calls.push(sql);
          if (sql.startsWith('SELECT * FROM app_lease_claim_export_job')) {
            return { rows: [{ id: jobId, lease_token: leaseToken, filters: {} }] };
          }
          if (sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows')) {
            return { rows: [{
              claim_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', claim_number: 'OCS-DEMO-1',
              client_name: 'Synthetic Policyholder', loss_date: '2026-10-01', loss_type: 'water',
              region: 'Florida', status: 'in_progress', stage: 'intake', updated_at: '2026-10-02T00:00:00.000Z',
            }] };
          }
          if (sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')) {
            return { rows: [{ id: jobId, status: 'queued', attempts: 1, failure_code: 'storage_unavailable' }] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const written = new Set();
  const removed = [];
  let retainedBuffer;
  const privateStorageAdapter = {
    kind: 'synthetic-export-storage',
    async write({ storageKey, bytes }) {
      retainedBuffer = bytes;
      written.add(storageKey);
      throw new Error('synthetic provider timed out after persisting bytes');
    },
    async read() { throw new Error('not used'); },
    async remove({ storageKey }) { removed.push(storageKey); written.delete(storageKey); },
  };
  const worker = createClaimExportWorker({ pool, privateStorageAdapter, agencyId, workerActorId });

  const result = await worker.processOne();

  assert.equal(result.status, 'queued');
  assert.equal(result.failureCode, 'storage_unavailable');
  assert.equal(removed.length, 1);
  assert.match(removed[0], new RegExp(`^${agencyId}/exports/[0-9a-f-]{36}\\.csv$`));
  assert.deepEqual([...written], [], 'the partially persisted exact artifact is removed before retry');
  assert.ok(retainedBuffer.every((byte) => byte === 0), 'generated claim export bytes are zeroed after adapter failure');
  assert.equal(calls.includes('ROLLBACK'), true, 'database publication state is rolled back before the retry is recorded');
});

test('worker commits a guarded terminal rejection and removes its unpublished artifact', async () => {
  const jobId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const leaseToken='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const calls=[];
  const pool={async connect(){return{
    async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};
      calls.push(sql);
      if(sql.startsWith('SELECT * FROM app_lease_claim_export_job'))return{rows:[{id:jobId,lease_token:leaseToken,filters:{}}]};
      if(sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows'))return{rows:[{
        claim_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',claim_number:'OCS-DEMO-1',client_name:'Synthetic Policyholder',
        loss_date:'2026-10-01',loss_type:'water',region:'Florida',status:'in_progress',stage:'intake',updated_at:'2026-10-02T00:00:00.000Z',
      }]};
      if(sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced'))return{rows:[{
        id:jobId,status:'failed',attempts:1,failure_code:'permission_changed',
      }]};
      return{rows:[]};
    },release(){},
  };}};
  const stored=new Set();const removed=[];
  const privateStorageAdapter={
    kind:'synthetic-export-storage',
    async write({storageKey}){stored.add(storageKey);},
    async read(){throw new Error('not used');},
    async remove({storageKey}){removed.push(storageKey);stored.delete(storageKey);},
  };
  const worker=createClaimExportWorker({pool,privateStorageAdapter,agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});

  const result=await worker.processOne();

  assert.deepEqual(result,{status:'failed',jobId,attempts:1,failureCode:'permission_changed'});
  assert.equal(calls.at(-1),'COMMIT','the guarded terminal outcome is committed instead of rolled back');
  assert.equal(calls.includes('ROLLBACK'),false);
  assert.equal(removed.length,1,'the artifact remains private when the guarded publication is rejected');
  assert.deepEqual([...stored],[]);
});

test('shutdown after an export artifact write removes it and leaves the fenced job unfinished', async () => {
  const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const leaseToken = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const calls = [];
  const pool = { async connect() { return {
    async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};
      calls.push(sql);
      if (sql.startsWith('SELECT * FROM app_lease_claim_export_job')) return { rows: [{ id: jobId, lease_token: leaseToken, filters: {} }] };
      if (sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows')) return { rows: [{
        claim_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', claim_number: 'OCS-DEMO-1', client_name: 'Synthetic Policyholder',
        loss_date: '2026-10-01', loss_type: 'water', region: 'Florida', status: 'in_progress', stage: 'intake', updated_at: '2026-10-02T00:00:00.000Z',
      }] };
      if (sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')) throw new Error('shutdown must not finish the export lease');
      return { rows: [] };
    },
    release() {},
  }; } };
  const controller = new AbortController();
  const stored = new Set();
  const removed = [];
  let retainedBuffer;
  const privateStorageAdapter = {
    kind: 'synthetic-export-storage',
    async write({ storageKey, bytes }) { retainedBuffer = bytes; stored.add(storageKey); controller.abort(); },
    async read() { throw new Error('not used'); },
    async remove({ storageKey }) { removed.push(storageKey); stored.delete(storageKey); },
  };
  const worker = createClaimExportWorker({ pool, privateStorageAdapter, agencyId, workerActorId: LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID });

  assert.deepEqual(await worker.processOne({ signal: controller.signal }), { status: 'interrupted', jobId });
  assert.equal(calls.some((sql) => sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')), false);
  assert.equal(calls.includes('ROLLBACK'), true);
  assert.equal(removed.length, 1);
  assert.deepEqual([...stored], []);
  assert.ok(retainedBuffer.every((byte) => byte === 0), 'generated claim export bytes are zeroed on shutdown');
});

test('shutdown during export finalization rolls back publication and removes its artifact',async()=>{
  const jobId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';const leaseToken='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';const calls=[];let connects=0;
  const controller=new AbortController();const stored=new Set();
  const pool={async connect(){const index=++connects;return{async query(sql) {if(sql.startsWith('SELECT app_storage_reference_removal_allowed'))return{rows:[{allowed:true}]};calls.push(`${index}:${sql}`);if(index===1&&sql.startsWith('SELECT * FROM app_lease_claim_export_job'))return{rows:[{id:jobId,lease_token:leaseToken,filters:{}}]};if(index===2&&sql.startsWith('SELECT * FROM app_read_leased_claim_export_rows'))return{rows:[{claim_id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',claim_number:'OCS-DEMO-1',client_name:'Synthetic Policyholder',loss_date:'2026-10-01',loss_type:'water',region:'Florida',status:'in_progress',stage:'intake',updated_at:'2026-10-02T00:00:00.000Z'}]};if(index===2&&sql.startsWith('SELECT * FROM app_finish_claim_export_job_fenced')){controller.abort();return{rows:[{id:jobId,status:'ready',attempts:1,failure_code:null}]};}return{rows:[]}},release(){}}}};
  const storage={kind:'synthetic-export-storage',async write({storageKey}){stored.add(storageKey)},async read(){throw new Error('not used')},async remove({storageKey}){stored.delete(storageKey)}};
  const worker=createClaimExportWorker({pool,privateStorageAdapter:storage,agencyId,workerActorId:LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID});
  assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted',jobId});
  const rolledBack=calls.indexOf('2:ROLLBACK'),cleanupBegin=calls.lastIndexOf('2:BEGIN'),cleanupCommit=calls.lastIndexOf('2:COMMIT');
  assert.ok(rolledBack>=0&&cleanupBegin>rolledBack&&cleanupCommit>cleanupBegin,'cleanup uses a separate transaction after original publication rollback');
  assert.equal(calls.slice(0,rolledBack).includes('2:COMMIT'),false,'cancelled publication never commits');
  assert.equal(calls.slice(rolledBack+1).some(entry=>entry.includes('app_finish_claim_export_job_fenced')),false,'cleanup cannot publish the cancelled job');
  assert.equal(calls.some((entry)=>entry.endsWith(':ROLLBACK')&&entry.startsWith('2:')),true);
  assert.equal(stored.size,0,'confirmed rollback removes the unreferenced private export');
});
