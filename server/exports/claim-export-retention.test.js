import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { purgeExpiredClaimExports } from './purge-expired-claim-exports.js';
import { claimExportRetentionDatabaseUrl, claimExportRetentionQaDatabaseUrl, createClaimExportRetentionWorker } from './claim-export-retention-worker.js';
import { safeOperationalErrorCode } from '../safe-operational-error.js';

const agency = '6c5f3187-1d3e-4c76-a267-8c4826d47a11';
const exportId = 'dcd83ec0-513d-4db7-9c51-6f77af617b58';

function fakePool(rows) {
  const calls = [];
  let connected = false;
  return {
    calls,
    async connect() {
      assert.equal(connected, false, 'retention cleanup reuses its single checked-out connection');
      connected = true;
      return { async query(sql, values) {
        calls.push({ sql, values });
        if (sql.startsWith('SELECT DISTINCT export.agency_id')) return { rows: [...new Set(rows.map(row=>row.agency_id))].map(agency_id=>({agency_id})) };
        if (sql.startsWith('SELECT export.id,export.agency_id')) return { rows: rows.map(row => ({ status: 'ready', row_count: 1, ...row })) };
        if (sql.includes('pg_advisory_unlock')) return { rows:[{unlocked:true}] };
        if (sql.startsWith('UPDATE claim_exports SET status=\'expired\'')) return { rowCount: 1 };
        if (sql.startsWith('DELETE FROM claim_exports')) return { rowCount: 1 };
        return { rowCount: 0 };
      }, release() { connected = false; } };
    },
  };
}

test('expired export cleanup waits through a 24-hour recovery period and removes only its exact private artifact', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-retention-'));
  const root = path.join(parent, 'private');
  const key = `${agency}/exports/${exportId}.csv`;
  const file = path.join(root, key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, 'synthetic export\n', { mode: 0o600 });
  const pool = fakePool([{ id: exportId, agency_id: agency, storage_key: key }]);
  try {
    assert.equal(await purgeExpiredClaimExports({ database: pool, root, now: 10 * 24 * 60 * 60 * 1000 }), 1);
    await assert.rejects(() => stat(file), { code: 'ENOENT' });
    assert.ok(pool.calls.some(call=>call.sql.startsWith("UPDATE claim_exports SET status='expired'")));
    const expiryAudit=pool.calls.find(call=>call.sql.includes("'claim_export.expired'"));
    assert.ok(expiryAudit,'the ready→expired transition records its audit event in the status transaction');
    assert.equal(expiryAudit.values[2],'00000000-0000-4000-8000-000000000020','the event attributes the automated transition to the reserved non-human worker actor');
    assert.deepEqual(JSON.parse(expiryAudit.values[4]),{claimCount:1,status:'expired'});
    assert.match(expiryAudit.values[5],/^ocs-export-retention:/);
    assert.ok(pool.calls.some(call=>call.sql.startsWith('DELETE FROM claim_exports')));
    assert.equal(pool.calls.filter(call=>call.sql==='COMMIT').length,2);
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('retrying an already-expired export cleans remaining bytes without duplicating the expiry audit event',async()=>{
  const key=`${agency}/exports/${exportId}.csv`;const calls=[];
  const database={async connect(){return{async query(sql,values){calls.push({sql,values});
    if(sql.startsWith('SELECT DISTINCT export.agency_id'))return{rows:[{agency_id:agency}]};
    if(sql.startsWith('SELECT export.id,export.agency_id'))return{rows:[{id:exportId,agency_id:agency,storage_key:key,status:'expired',row_count:3}]};
    if(sql.includes('pg_advisory_unlock'))return{rows:[{unlocked:true}]};
    if(sql.startsWith('UPDATE claim_exports'))return{rowCount:1};
    if(sql.startsWith('DELETE FROM claim_exports'))return{rowCount:1};
    return{rowCount:0};
  },release(){}};}};
  let removedKey;
  const adapter={kind:'synthetic-private-storage',async write(){},async read(){},async remove({storageKey}){removedKey=storageKey;return true;}};
  assert.equal(await purgeExpiredClaimExports({database,privateStorageAdapter:adapter}),1);
  assert.equal(removedKey,key);
  assert.equal(calls.some(call=>call.sql.includes("'claim_export.expired'")),false,'retry is not a second lifecycle transition');
});

test('expired export cleanup uses the shared private storage adapter without requiring a local filesystem root', async () => {
  const key = `${agency}/exports/${exportId}.csv`;
  const removedKeys = [];
  const adapter = {
    kind: 'synthetic-private-object-store',
    async write() {}, async read() { return Buffer.alloc(0); },
    async remove({ storageKey }) { removedKeys.push(storageKey); return true; },
  };
  const pool = fakePool([{ id: exportId, agency_id: agency, storage_key: key }]);
  assert.equal(await purgeExpiredClaimExports({ database: pool, privateStorageAdapter: adapter, now: 10 * 24 * 60 * 60 * 1000 }), 1);
  assert.deepEqual(removedKeys, [key]);
  assert.equal(pool.calls.some(call => call.sql.startsWith('DELETE FROM claim_exports')), true);
});

test('shutdown after the expired transition finishes claimed byte and metadata cleanup before releasing its class lock',async()=>{
  const controller=new AbortController();const key=`${agency}/exports/${exportId}.csv`;const pool=fakePool([{id:exportId,agency_id:agency,storage_key:key}]);let removed=0;
  const adapter={kind:'synthetic-private-storage',async write(){},async read(){},async remove(){removed++;controller.abort();return true}};
  assert.equal(await purgeExpiredClaimExports({database:pool,privateStorageAdapter:adapter,signal:controller.signal}),1);
  assert.equal(removed,1);
  assert.ok(pool.calls.some(call=>call.sql.startsWith('DELETE FROM claim_exports')),'metadata cleanup finishes after shutdown starts');
  assert.ok(pool.calls.findIndex(call=>call.sql.startsWith('DELETE FROM claim_exports'))<pool.calls.findIndex(call=>call.sql.includes('pg_advisory_unlock')),'the tenant/class lock remains held until both cleanup effects finish');
});

test('cleanup rejects malformed storage metadata, unsafe retention settings, and continues safely after an interrupted unlink', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-retention-'));
  const root = path.join(parent, 'private');
  const pool = fakePool([{ id: exportId, agency_id: agency, storage_key: '../unrelated.csv' }]);
  try {
    await assert.rejects(() => purgeExpiredClaimExports({ database: pool, root }), /invalid storage metadata/);
    await assert.rejects(() => purgeExpiredClaimExports({ database: pool, root, retentionMs: 1000 }), /at least 24 hours/);
    assert.ok(pool.calls.some(call=>call.sql==='ROLLBACK'));
    const alreadyMissing = fakePool([{ id: exportId, agency_id: agency, storage_key: `${agency}/exports/${exportId}.csv` }]);
    assert.equal(await purgeExpiredClaimExports({ database: alreadyMissing, root }), 1);
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('export retention rejects malformed transition row counts before touching private bytes', async () => {
  const statements=[];let removedBytes=0;
  const database={async connect(){return{async query(sql){
    statements.push(sql);
    if(sql.startsWith('SELECT DISTINCT export.agency_id'))return{rows:[{agency_id:agency}]};
    if(sql.startsWith('SELECT export.id,export.agency_id'))return{rows:[{id:exportId,agency_id:agency,storage_key:`${agency}/exports/${exportId}.csv`,status:'ready',row_count:2}]};
    if(sql.includes('pg_advisory_unlock'))return{rows:[{unlocked:true}]};
    if(sql.startsWith('UPDATE claim_exports'))return{rowCount:'private-canary'};
    return{rowCount:0};
  },release(){}};}};
  const adapter={kind:'synthetic-private-storage',async write(){},async read(){},async remove(){removedBytes+=1;return true;}};
  await assert.rejects(()=>purgeExpiredClaimExports({database,privateStorageAdapter:adapter}),/invalid row count/);
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.includes('COMMIT'));
  assert.equal(removedBytes,0);
});

test('export retention worker refuses malformed purge totals in its completion event', async () => {
  const database={async connect(){throw new Error('must not connect');}};
  const adapter={kind:'synthetic-private-storage',async write(){},async read(){},async remove(){return true;}};
  const events=[];
  const worker=createClaimExportRetentionWorker({database,privateStorageAdapter:adapter,purge:async()=> 'private-canary'});
  assert.deepEqual(await worker.processOne({onResult:value=>events.push(value),onError:value=>events.push(value)}),{status:'failed',code:'UNSPECIFIED'});
  assert.equal(events[0].status,'failed');assert.equal(events[0].code,'UNSPECIFIED');assert.ok(Number.isSafeInteger(events[0].durationMs)&&events[0].durationMs>=0);
});

test('a failed metadata commit preserves the expired export bytes for retry', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-retention-'));
  const root = path.join(parent, 'private');
  const key = `${agency}/exports/${exportId}.csv`;
  const file = path.join(root, key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, 'synthetic export retained after a failed commit\n', { mode: 0o600 });
  const calls = [];
  const database = {
    async connect() {
      return { async query(sql, values) {
        calls.push(sql);
        if (sql.startsWith('SELECT DISTINCT export.agency_id')) return { rows: [{ agency_id: agency }] };
        if (sql.startsWith('SELECT export.id,export.agency_id')) return { rows: [{ id: exportId, agency_id: agency, storage_key: key,status:'ready',row_count:2 }] };
        if (sql.includes('pg_advisory_unlock')) return { rows:[{unlocked:true}] };
        if (sql.startsWith('UPDATE claim_exports SET status=\'expired\'')) return { rowCount: 1 };
        if (sql.startsWith('DELETE FROM claim_exports')) return { rowCount: 1 };
        if (sql === 'COMMIT') throw new Error('synthetic commit failure');
        return { rowCount: 0 };
      }, release() {} };
    },
  };
  try {
    await assert.rejects(() => purgeExpiredClaimExports({ database, root }), /synthetic commit failure/);
    assert.ok(calls.includes('COMMIT'));
    assert.ok(calls.includes('ROLLBACK'));
    assert.match(calls.at(-1),/pg_advisory_unlock/);
    assert.equal(await readFile(file, 'utf8'), 'synthetic export retained after a failed commit\n');
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('uncertain expiry commit preserves bytes and destroys the pooled client when rollback also fails',async()=>{
  const key=`${agency}/exports/${exportId}.csv`;const calls=[];let releaseArgument;let stored=true;
  const database={async connect(){return{async query(sql){calls.push(sql);
    if(sql.startsWith('SELECT DISTINCT export.agency_id'))return{rows:[{agency_id:agency}]};
    if(sql.startsWith('SELECT export.id,export.agency_id'))return{rows:[{id:exportId,agency_id:agency,storage_key:key,status:'ready',row_count:2}]};
    if(sql.includes('pg_advisory_unlock'))return{rows:[{unlocked:true}]};
    if(sql.startsWith('UPDATE claim_exports SET status=\'expired\''))return{rowCount:1};
    if(sql.includes("'claim_export.expired'"))return{rows:[]};
    if(sql==='COMMIT')throw new Error('synthetic expiry commit uncertainty');
    if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');
    return{rows:[]};
  },release(destroy=false){releaseArgument=destroy}}}};
  const adapter={kind:'synthetic-private-storage',async write(){},async read(){},async remove(){stored=false;return true}};
  await assert.rejects(()=>purgeExpiredClaimExports({database,privateStorageAdapter:adapter}),/synthetic expiry commit uncertainty/);
  assert.equal(stored,true,'the artifact remains available if the expiry transaction committed');
  assert.equal(releaseArgument,true,'the uncertain pooled connection is destroyed');
  assert.equal(calls.includes('ROLLBACK'),true);
  assert.equal(calls.some(sql=>sql.includes('pg_advisory_unlock')),false,'the worker does not issue more SQL on the dirty connection');
});

test('a failed private unlink leaves expired metadata as a durable retry handle', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-retention-'));
  const root = path.join(parent, 'private');
  const key = `${agency}/exports/${exportId}.csv`;
  const file = path.join(root, key);
  const outsideFile = path.join(parent, 'outside.csv');
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(outsideFile, 'synthetic outside content', { mode: 0o600 });
  await symlink(outsideFile, file);
  const pool = fakePool([{ id: exportId, agency_id: agency, storage_key: key }]);
  try {
    await assert.rejects(() => purgeExpiredClaimExports({ database: pool, root }), /Invalid private storage file/);
    assert.ok(pool.calls.some(call => call.sql === 'COMMIT'), 'expired status is committed before storage cleanup starts');
    assert.equal(pool.calls.some(call => call.sql.startsWith('DELETE FROM claim_exports')), false, 'failed storage cleanup keeps the metadata retry handle');
    await rm(file);
    await writeFile(file, 'synthetic export bytes', { mode: 0o600 });
    assert.equal(await purgeExpiredClaimExports({ database: pool, root }), 1, 'a later pass retries storage cleanup and then removes metadata');
    await assert.rejects(() => stat(file), { code: 'ENOENT' });
    assert.equal(await readFile(outsideFile, 'utf8'), 'synthetic outside content');
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('a failed final metadata commit leaves an expired row that can finish cleanup on retry', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'ocs-export-retention-'));
  const root = path.join(parent, 'private');
  const key = `${agency}/exports/${exportId}.csv`;
  const file = path.join(root, key);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file, 'synthetic export bytes', { mode: 0o600 });
  let commits = 0;
  const calls = [];
  const database = {
    async connect() {
      return { async query(sql) {
        calls.push(sql);
        if (sql.startsWith('SELECT DISTINCT export.agency_id')) return { rows: [{ agency_id: agency }] };
        if (sql.startsWith('SELECT export.id,export.agency_id')) return { rows: [{ id: exportId, agency_id: agency, storage_key: key,status:'ready',row_count:2 }] };
        if (sql.includes('pg_advisory_unlock')) return { rows:[{unlocked:true}] };
        if (sql.startsWith('UPDATE claim_exports SET status=\'expired\'')) return { rowCount: 1 };
        if (sql.startsWith('DELETE FROM claim_exports')) return { rowCount: 1 };
        if (sql === 'COMMIT' && ++commits === 2) throw new Error('synthetic final commit failure');
        return { rowCount: 0 };
      }, release() {} };
    },
  };
  try {
    await assert.rejects(() => purgeExpiredClaimExports({ database, root }), /synthetic final commit failure/);
    await assert.rejects(() => stat(file), { code: 'ENOENT' });
    assert.ok(calls.includes('COMMIT'));
    assert.ok(calls.includes('ROLLBACK'));
    assert.match(calls.at(-1),/pg_advisory_unlock/);
    assert.equal(await purgeExpiredClaimExports({ database: fakePool([{ id: exportId, agency_id: agency, storage_key: key }]), root }), 1, 'a retry treats missing bytes as already cleaned and removes the expired row');
  } finally { await rm(parent, { recursive: true, force: true }); }
});

test('retention worker is local-only, stops cleanly, and hides operational error details', async () => {
  assert.equal(new URL(claimExportRetentionDatabaseUrl({ env: { ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local' } })).pathname, '/ocs_local');
  assert.equal(new URL(claimExportRetentionDatabaseUrl({ env: { OCS_LOCAL_QA: '1', OCS_LOCAL_QA_DATABASE: 'ocs_qa_wave1', ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local' } })).pathname, '/ocs_qa_wave1');
  assert.throws(() => claimExportRetentionDatabaseUrl({ env: { ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_unrelated' } }), /OCS accepts only its loopback/);
  const controller = new AbortController();
  const pool = fakePool([]);
  let waitCount = 0;
  const worker = createClaimExportRetentionWorker({ database: pool, root: '/tmp/ocs-private', purge: async () => 2 });
  assert.deepEqual(await worker.run({ signal: controller.signal, onResult: () => controller.abort(), wait: async () => { waitCount += 1; } }), { status: 'stopped' });
  assert.equal(waitCount, 0);
  const broken = createClaimExportRetentionWorker({ database: pool, root: '/tmp/ocs-private', purge: async () => { throw new Error('SYNTHETIC_PRIVATE_DETAIL'); } });
  const reported = await broken.processOne();
  assert.equal(reported.status, 'failed');
  assert.equal(JSON.stringify(reported).includes('SYNTHETIC_PRIVATE_DETAIL'), false);
});

test('scheduled export retention refuses the local demo database and requires an explicitly selected QA database',()=>{
  let gateError;try{claimExportRetentionQaDatabaseUrl({env:{OCS_RUNTIME:'local-development',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local'}})}catch(error){gateError=error}
  assert.match(gateError.message,/explicitly selected isolated QA database/);assert.equal(safeOperationalErrorCode(gateError),'OCS_QA_DATABASE_REQUIRED');
  assert.equal(new URL(claimExportRetentionQaDatabaseUrl({env:{OCS_RUNTIME:'local-development',OCS_LOCAL_QA:'1',OCS_LOCAL_QA_DATABASE:'ocs_qa_retention',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local'}})).pathname,'/ocs_qa_retention');
  assert.throws(()=>claimExportRetentionQaDatabaseUrl({env:{OCS_RUNTIME:'production',OCS_LOCAL_QA:'1',OCS_LOCAL_QA_DATABASE:'ocs_qa_retention',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa_retention'}}),/local-development/);
});

test('claim export retention observer errors cannot relabel a completed purge',async()=>{
  const worker=createClaimExportRetentionWorker({database:fakePool([]),root:'/tmp/ocs-private',purge:async()=>2});
  assert.deepEqual(await worker.processOne({onResult(){throw new Error('synthetic sink failure');}}),{status:'completed',removed:2});
});
