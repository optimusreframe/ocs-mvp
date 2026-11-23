import assert from 'node:assert/strict';
import { test } from 'node:test';
import { purgeExpiredIdempotencyRecords } from '../db/purge-expired-idempotency.js';
import { createIdempotencyRetentionWorker, idempotencyRetentionDatabaseUrl } from '../db/idempotency-retention-worker.js';

test('idempotency retention purges only expired records in bounded batches', async () => {
  const results = [2, 2, 1];
  const calls = [];
  const client = { async query(sql, values) { calls.push({ sql, values });if(sql.trimStart().startsWith('SELECT DISTINCT record.agency_id'))return{rows:[{agency_id:'agency-b'},{agency_id:'agency-a'}]};if(sql.trimStart().startsWith('WITH expired'))return{rowCount:results.shift()};return{rows:[]}; } };

  assert.equal(await purgeExpiredIdempotencyRecords({ client, batchSize: 2 }), 5);
  const deletes=calls.filter(call=>call.sql.trimStart().startsWith('WITH expired'));
  assert.equal(deletes.length,3);
  for (const call of deletes) {assert.match(call.sql,/expires_at\s*<=\s*now\(\)/);assert.match(call.sql,/LIMIT \$1/);assert.match(call.sql,/FOR UPDATE OF record SKIP LOCKED/);assert.match(call.sql,/DELETE FROM idempotency_records/);assert.match(call.sql,/agency_retention_holds[\s\S]*data_class='idempotency_snapshot'[\s\S]*status='active'/);assert.deepEqual(call.values,[2,['agency-a','agency-b']]);}
  const locks=calls.filter(call=>call.sql.trimStart().startsWith('SELECT pg_advisory_xact_lock')).map(call=>call.values[0]);assert.deepEqual(locks,['agency-a:idempotency_snapshot','agency-b:idempotency_snapshot','agency-a:idempotency_snapshot','agency-b:idempotency_snapshot','agency-a:idempotency_snapshot','agency-b:idempotency_snapshot']);
  assert.equal(calls.filter(call=>call.sql==='BEGIN').length,3);assert.equal(calls.filter(call=>call.sql==='COMMIT').length,3);
});

test('idempotency cleanup leaves expired tenant snapshots intact while a class hold is active',async()=>{
  let deletion='';const client={async query(sql){if(sql.trimStart().startsWith('SELECT DISTINCT record.agency_id'))return{rows:[{agency_id:'synthetic-agency'}]};if(sql.trimStart().startsWith('WITH expired')){deletion=sql;return{rowCount:0}}return{rows:[]}}};
  assert.equal(await purgeExpiredIdempotencyRecords({client}),0);assert.match(deletion,/agency_retention_holds[\s\S]*data_class='idempotency_snapshot'[\s\S]*status='active'/);
});

test('idempotency cleanup rechecks the hold after acquiring the candidate tenant lock',async()=>{
  const calls=[];let holdActive=false;
  const client={async query(sql,values){
    calls.push({sql,values});
    if(sql==='BEGIN')return{rows:[]};
    if(sql.trimStart().startsWith('SELECT DISTINCT record.agency_id'))return{rows:[{agency_id:'synthetic-agency'}]};
    if(sql.trimStart().startsWith('SELECT pg_advisory_xact_lock')){holdActive=true;return{rows:[{}]};}
    if(sql.trimStart().startsWith('WITH expired')){
      assert.equal(holdActive,true,'the concurrent hold commit is visible after the worker acquires the shared class lock');
      assert.match(sql,/agency_retention_holds[\s\S]*hold\.data_class='idempotency_snapshot' AND hold\.status='active'/,'the delete statement rechecks the hold after lock acquisition');
      return{rowCount:0};
    }
    return{rows:[]};
  }};
  assert.equal(await purgeExpiredIdempotencyRecords({client}),0);
  const lockIndex=calls.findIndex(call=>call.sql.trimStart().startsWith('SELECT pg_advisory_xact_lock'));
  const deleteIndex=calls.findIndex(call=>call.sql.trimStart().startsWith('WITH expired'));
  assert.ok(lockIndex>=0&&deleteIndex>lockIndex,'the guarded delete runs only after the class lock is acquired');
});

test('idempotency retention rejects missing clients and unsafe batch sizes', async () => {
  await assert.rejects(() => purgeExpiredIdempotencyRecords(), /database client is required/);
  const client = { async query() { throw new Error('should not run'); } };
  await assert.rejects(() => purgeExpiredIdempotencyRecords({ client, batchSize: 0 }), /between 1 and 5000/);
  await assert.rejects(() => purgeExpiredIdempotencyRecords({ client, batchSize: 5001 }), /between 1 and 5000/);
});

test('idempotency cleanup rejects malformed database row counts before returning a CLI count', async () => {
  for (const rowCount of ['private-canary', -1, 5001, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      () => purgeExpiredIdempotencyRecords({ client: { async query() { return { rowCount }; } }, batchSize: 5000 }),
      /invalid row count/,
    );
  }
});

test('idempotency cleanup discards a pooled connection when rollback cannot be confirmed', async () => {
  const calls = [];
  const pool = { async query() { throw new Error('pool queries must use the checked-out client'); }, async connect() { return {
    async query(sql) {
      calls.push(sql);
      if (sql.trimStart().startsWith('SELECT DISTINCT record.agency_id')) return { rows: [{ agency_id: 'synthetic-agency' }] };
      if (sql.trimStart().startsWith('WITH expired')) throw new Error('synthetic delete query failure');
      if (sql === 'ROLLBACK') throw new Error('synthetic connection state is uncertain');
      return { rows: [] };
    },
    release(destroy = false) { calls.push(destroy ? 'DESTROY' : 'RELEASE'); },
  }; } };

  await assert.rejects(() => purgeExpiredIdempotencyRecords({ client: pool }), /synthetic delete query failure/);

  assert.equal(calls.includes('ROLLBACK'), true);
  assert.equal(calls.at(-1), 'DESTROY', 'a session with an unconfirmed rollback must not return to the pool');
});

test('idempotency retention stops between bounded batches when aborted', async () => {
  const controller = new AbortController();
  const calls=[];
  const client = { async query(sql) { calls.push(sql);if(sql.trimStart().startsWith('SELECT DISTINCT record.agency_id'))return{rows:[{agency_id:'synthetic-agency'}]};if(sql.trimStart().startsWith('WITH expired')){controller.abort();return{rowCount:1}}return{rows:[]}; } };

  assert.equal(await purgeExpiredIdempotencyRecords({ client, batchSize: 1, signal:controller.signal }),1);
  assert.equal(calls.filter(sql=>sql.trimStart().startsWith('WITH expired')).length,1,'shutdown is observed before another delete batch begins');assert.ok(calls.includes('COMMIT'),'the current locked batch completes atomically before shutdown');
});

test('retention worker runs serially, supports clean shutdown, and reports only bounded error codes', async () => {
  const client = { async query() {} };
  const controller = new AbortController();
  const reports = [];
  let purges = 0;
  let waits = 0;
  const worker = createIdempotencyRetentionWorker({
    client,
    intervalMs:60_000,
    purge:async()=>{ purges += 1; return 4; },
  });
  const stopped = await worker.run({
    signal:controller.signal,
    onResult:(result)=>{ reports.push(result); controller.abort(); },
    wait:async()=>{ waits += 1; },
  });
  assert.deepEqual(stopped,{status:'stopped'});
  assert.equal(purges,1);
  assert.equal(waits,0,'the worker does not start another cycle after shutdown');
  assert.equal(reports[0].status,'completed');assert.equal(reports[0].removed,4);assert.ok(Number.isSafeInteger(reports[0].durationMs)&&reports[0].durationMs>=0);

  const failed=[];
  const canary='SYNTHETIC-PRIVATE-CANARY';
  const errorWorker=createIdempotencyRetentionWorker({client,purge:async()=>{throw Object.assign(new Error(canary),{code:'23505'});}});
  const errorResult=await errorWorker.processOne({onError:(value)=>failed.push(value)});
  assert.deepEqual(errorResult,{status:'failed',code:'23505'});
  assert.equal(failed[0].status,'failed');assert.equal(failed[0].code,'23505');assert.ok(Number.isSafeInteger(failed[0].durationMs)&&failed[0].durationMs>=0);
  assert.equal(JSON.stringify(failed).includes(canary),false);

  const malformed=[];
  const malformedWorker=createIdempotencyRetentionWorker({client,purge:async()=>canary});
  assert.deepEqual(await malformedWorker.processOne({onResult:(value)=>malformed.push(value),onError:(value)=>malformed.push(value)}),{status:'failed',code:'UNSPECIFIED'});
  assert.equal(malformed[0].status,'failed');assert.equal(malformed[0].code,'UNSPECIFIED');assert.ok(Number.isSafeInteger(malformed[0].durationMs)&&malformed[0].durationMs>=0);
});

test('retention worker rejects unbounded intervals and requires a shutdown signal', async () => {
  const client = { async query() {} };
  assert.throws(()=>createIdempotencyRetentionWorker({client,intervalMs:999}),/between one minute and 24 hours/);
  const worker=createIdempotencyRetentionWorker({client});
  await assert.rejects(()=>worker.run(),/AbortSignal/);
});

test('retention runtime accepts only the project database and requires an explicit QA opt-in', () => {
  const port = process.env.OCS_LOCAL_DB_PORT ?? '55432';
  const local = `postgres://ocs_admin:synthetic@127.0.0.1:${port}/ocs_local`;
  const qa = `postgres://ocs_admin:synthetic@127.0.0.1:${port}/ocs_qa`;
  assert.equal(new URL(idempotencyRetentionDatabaseUrl({ env: { ADMIN_DATABASE_URL: local } })).pathname, '/ocs_local');
  assert.equal(new URL(idempotencyRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', ADMIN_DATABASE_URL: local } })).pathname, '/ocs_qa');
  assert.equal(new URL(idempotencyRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', ADMIN_DATABASE_URL: qa } })).pathname, '/ocs_qa');
  assert.equal(new URL(idempotencyRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', OCS_LOCAL_QA_DATABASE: 'ocs_qa_wave1', ADMIN_DATABASE_URL: local } })).pathname, '/ocs_qa_wave1');
  assert.throws(() => idempotencyRetentionDatabaseUrl({ env: { ADMIN_DATABASE_URL: qa } }), /ocs_local/);
  assert.throws(() => idempotencyRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_other' } }), /loopback/);
  assert.throws(() => idempotencyRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', ADMIN_DATABASE_URL: local.replace('ocs_admin', 'ocs_app') } }), /as ocs_admin/);
});

test('idempotency retention observer errors cannot relabel a completed purge',async()=>{
  const worker=createIdempotencyRetentionWorker({client:{async query(){}},purge:async()=>4});
  assert.deepEqual(await worker.processOne({onResult(){throw new Error('synthetic sink failure');}}),{status:'completed',removed:4});
});
