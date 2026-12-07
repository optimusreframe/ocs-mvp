import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
import { createDocumentScanWorker, SCANNER_ACTOR_ID } from '../documents/scan-worker.js';

const agencyA = '11111111-1111-4111-8111-111111111111';
const agencyB = '11111111-1111-4111-8111-222222222222';
const claimA = '61111111-1111-4111-8111-111111111111';
const claimB = '61111111-1111-4111-8111-222222222222';
const admin = new Pool({ connectionString: assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href, max: 1, application_name: 'ocs-scanner-worker-fixtures' });
const webApp = new Pool({ connectionString: assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app').href, max: 1, application_name: 'ocs-scanner-web-role-test' });
const scanner = new Pool({ connectionString: assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href, max: 3, application_name: 'ocs-scanner-worker-test' });
const insertedIds = [];
const insertedIdentities = [];
const fixtureAgencies = [agencyA, agencyB];
let initialIdentities;

async function readFixtureIdentities() {
  const {rows} = await admin.query(`SELECT agency_id, db_role, worker_actor_id, status
    FROM document_scan_worker_identities WHERE agency_id=ANY($1::uuid[]) ORDER BY agency_id, db_role`, [fixtureAgencies]);
  return rows;
}

before(async () => {
  const role = (await scanner.query(`SELECT current_user, session_user, current_setting('role',true) AS configured_role,
      rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname=current_user`)).rows[0];
  assert.equal(role.current_user, 'ocs_scanner');
  assert.match(role.session_user, /^ocs_scan_test_/);
  assert.equal(role.configured_role, 'ocs_scanner');
  assert.deepEqual([role.rolsuper, role.rolcreatedb, role.rolcreaterole, role.rolbypassrls], [false, false, false, false]);
  const transitions=(await scanner.query(`SELECT
      has_function_privilege(current_user,'public.app_finish_document_scan(uuid,uuid,uuid,text,text,text)'::regprocedure,'EXECUTE') AS direct_finish,
      has_function_privilege(current_user,'public.app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text)'::regprocedure,'EXECUTE') AS fenced_finish`)).rows[0];
  assert.deepEqual(transitions,{direct_finish:false,fenced_finish:true},'the scanner role can finish only through the wall-clock fenced transition');
  initialIdentities = await readFixtureIdentities();
  const {rows} = await admin.query(`INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id)
    VALUES($1,$3,$4),($2,$3,$4) ON CONFLICT(agency_id,db_role) DO NOTHING RETURNING agency_id,db_role`, [agencyA, agencyB, role.session_user, SCANNER_ACTOR_ID]);
  insertedIdentities.push(...rows);
});

after(async () => {
  try {
    if (insertedIds.length) {
      await admin.query('DELETE FROM audit_events WHERE object_id=ANY($1::uuid[])', [insertedIds]);
      await admin.query('DELETE FROM documents WHERE id=ANY($1::uuid[])', [insertedIds]);
    }
    for (const identity of insertedIdentities) {
      await admin.query('DELETE FROM document_scan_worker_identities WHERE agency_id=$1 AND db_role=$2 AND worker_actor_id=$3',
        [identity.agency_id, identity.db_role, SCANNER_ACTOR_ID]);
    }
    if (initialIdentities) assert.deepEqual(await readFixtureIdentities(), initialIdentities);
  } finally {
    await Promise.all([scanner.end(), webApp.end(), admin.end()]);
  }
});

async function addPendingDocument(agencyId, claimId) {
  const id = randomUUID();
  insertedIds.push(id);
  const key = `scanner-worker-tests/${id}/fixture.quarantine`;
  await admin.query(`INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,byte_size,
      classification,scan_status,status,visibility,created_by,storage_key,content_sha256)
    VALUES($1,$2,$3,'other','synthetic scanner fixture.pdf','application/pdf',24,'internal','pending','quarantined','internal',$4,$5,$6)`,
  [id, agencyId, claimId, SCANNER_ACTOR_ID, key, 'a'.repeat(64)]);
  return id;
}

async function addPendingClientPolicyDocument(agencyId,clientId,propertyId,policyId){
  const id=randomUUID();insertedIds.push(id);const key=`scanner-worker-tests/${id}/client-policy-fixture.quarantine`;
  await admin.query(`INSERT INTO documents(id,agency_id,client_id,property_id,policy_id,document_type,file_name,media_type,byte_size,
      classification,scan_status,status,visibility,created_by,storage_key,content_sha256)
    VALUES($1,$2,$3,$4,$5,'policy_source','synthetic client policy fixture.pdf','application/pdf',24,'internal','pending','quarantined','internal',$6,$7,$8)`,
  [id,agencyId,clientId,propertyId,policyId,SCANNER_ACTOR_ID,key,'b'.repeat(64)]);return id;
}

test('scanner service identity is tenant-scoped, leases work, and audits final state', async () => {
  const cleanId = await addPendingDocument(agencyB, claimB);
  const otherTenantId = await addPendingDocument(agencyA, claimA);
  const worker = createDocumentScanWorker({
    pool: scanner,
    documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT,
    agencyId: agencyB,
    scan: async () => ({ status: 'clean', reason: 'test_scanner_clean' }),
  });

  const webClient = await webApp.connect();
  try {
    await webClient.query('BEGIN');
    await webClient.query("SELECT set_config('ocs.agency_id',$1,true), set_config('ocs.actor_id',$2,true)", [agencyB, SCANNER_ACTOR_ID]);
    await assert.rejects(webClient.query("UPDATE documents SET status='available_internal',scan_status='clean' WHERE agency_id=$1 AND id=$2", [agencyB, cleanId]), { code: '42501' });
    await webClient.query('ROLLBACK');
  } catch (error) {
    await webClient.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    webClient.release();
  }

  assert.deepEqual(await worker.processOne(), { status: 'clean' });
  const clean = (await admin.query('SELECT status,scan_status,scan_attempts,scan_lease_token FROM documents WHERE id=$1', [cleanId])).rows[0];
  assert.deepEqual(clean, { status: 'available_internal', scan_status: 'clean', scan_attempts: 1, scan_lease_token: null });
  const scannerClient = await scanner.connect();
  try {
    await scannerClient.query('BEGIN');
    await scannerClient.query("SELECT set_config('ocs.agency_id',$1,true), set_config('ocs.actor_id',$2,true)", [agencyB, SCANNER_ACTOR_ID]);
    await scannerClient.query('SAVEPOINT scanner_direct_read');
    await assert.rejects(scannerClient.query('SELECT id,storage_key FROM documents WHERE agency_id=$1 AND id=$2', [agencyB, cleanId]), /permission denied/);
    await scannerClient.query('ROLLBACK TO SAVEPOINT scanner_direct_read');
    await scannerClient.query('SAVEPOINT scanner_direct_transition');
    await assert.rejects(scannerClient.query("UPDATE documents SET scan_status='rejected' WHERE agency_id=$1 AND id=$2", [agencyB, cleanId]), /permission denied/);
    await scannerClient.query('ROLLBACK TO SAVEPOINT scanner_direct_transition');
    await scannerClient.query('SAVEPOINT scanner_cross_tenant_transition');
    await assert.rejects(scannerClient.query(`SELECT * FROM app_finish_document_scan($1,$2,$3,$4,'rejected','forged')`,
      [agencyA, cleanId, randomUUID(), 'a'.repeat(64)]), { code: '42501' });
    await scannerClient.query('ROLLBACK TO SAVEPOINT scanner_cross_tenant_transition');
    await scannerClient.query('ROLLBACK');
  } catch (error) {
    await scannerClient.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    scannerClient.release();
  }
  const untouched = (await admin.query('SELECT status,scan_status,scan_attempts FROM documents WHERE id=$1', [otherTenantId])).rows[0];
  assert.deepEqual(untouched, { status: 'quarantined', scan_status: 'pending', scan_attempts: 0 });
  const audit = (await admin.query("SELECT actor_id,event_type,result,changes FROM audit_events WHERE object_id=$1", [cleanId])).rows[0];
  assert.equal(audit.actor_id, SCANNER_ACTOR_ID);
  assert.equal(audit.event_type, 'document.scan_clean');
  assert.deepEqual(audit.changes, { attempt: 1, version: 2 });

  await assert.rejects(scanner.query('SELECT file_name FROM documents WHERE agency_id=$1', [agencyB]), /permission denied/);
  await assert.rejects(scanner.query("UPDATE documents SET file_name='changed.pdf' WHERE agency_id=$1 AND id=$2", [agencyB, cleanId]), /permission denied/);
});

test('scanner processes a client-linked policy before a claim exists',async()=>{
  const documentId=await addPendingClientPolicyDocument(agencyB,'21111111-1111-4111-8111-222222222222','31111111-1111-4111-8111-222222222222','41111111-1111-4111-8111-222222222222');
  const worker=createDocumentScanWorker({pool:scanner,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,agencyId:agencyB,documentId,scan:async()=>({status:'clean',reason:'test_scanner_clean'})});
  assert.deepEqual(await worker.processOne(),{status:'clean'});
  const row=(await admin.query('SELECT claim_id,client_id,property_id,policy_id,status,scan_status,scan_attempts FROM documents WHERE id=$1',[documentId])).rows[0];
  assert.deepEqual(row,{claim_id:null,client_id:'21111111-1111-4111-8111-222222222222',property_id:'31111111-1111-4111-8111-222222222222',policy_id:'41111111-1111-4111-8111-222222222222',status:'available_internal',scan_status:'clean',scan_attempts:1});
  assert.equal((await admin.query("SELECT event_type FROM audit_events WHERE object_id=$1",[documentId])).rows[0].event_type,'document.scan_clean');
  assert.equal((await admin.query("SELECT changes->>'version' AS version FROM audit_events WHERE object_id=$1",[documentId])).rows[0].version,'2');
});

test('read-only scanner preflight verifies an active tenant identity without leasing a document', async () => {
  const workerLogin = (await scanner.query('SELECT session_user')).rows[0].session_user;
  const leasesBefore = (await admin.query('SELECT count(*)::integer AS count FROM documents WHERE scan_lease_token IS NOT NULL')).rows[0].count;
  const client = await scanner.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyB, SCANNER_ACTOR_ID]);
    assert.equal((await client.query('SELECT app_verify_document_scan_worker_identity($1) AS active', [agencyB])).rows[0].active, true);
    await assert.rejects(client.query('SELECT app_verify_document_scan_worker_identity($1)', [agencyA]), { code: '42501' });
    await client.query('ROLLBACK');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  await admin.query(`UPDATE document_scan_worker_identities SET status='revoked'
    WHERE agency_id=$1 AND db_role=$2`, [agencyB, workerLogin]);
  const revokedClient = await scanner.connect();
  try {
    await revokedClient.query('BEGIN READ ONLY');
    await revokedClient.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyB, SCANNER_ACTOR_ID]);
    assert.equal((await revokedClient.query('SELECT app_verify_document_scan_worker_identity($1) AS active', [agencyB])).rows[0].active, false);
    await revokedClient.query('ROLLBACK');
  } catch (error) {
    await revokedClient.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    revokedClient.release();
    await admin.query(`UPDATE document_scan_worker_identities SET status='active'
      WHERE agency_id=$1 AND db_role=$2`, [agencyB, workerLogin]);
  }
  const leasesAfter = (await admin.query('SELECT count(*)::integer AS count FROM documents WHERE scan_lease_token IS NOT NULL')).rows[0].count;
  assert.equal(leasesAfter, leasesBefore);
});

test('scanner rejection and unavailable results remain quarantined with retry', async () => {
  const rejectedId = await addPendingDocument(agencyB, claimB);
  const rejectWorker = createDocumentScanWorker({
    pool: scanner, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, agencyId: agencyB,
    scan: async () => ({ status: 'rejected', reason: 'malware_detected' }),
  });
  assert.deepEqual(await rejectWorker.processOne(), { status: 'rejected' });
  const rejected = (await admin.query('SELECT status,scan_status,scan_lease_token FROM documents WHERE id=$1', [rejectedId])).rows[0];
  assert.deepEqual(rejected, { status: 'quarantined', scan_status: 'rejected', scan_lease_token: null });
  assert.deepEqual((await admin.query("SELECT changes FROM audit_events WHERE object_id=$1",[rejectedId])).rows[0].changes,{attempt:1,reason:'malware_detected',version:2});
  const scannerClient = await scanner.connect();
  try {
    await scannerClient.query('BEGIN');
    await scannerClient.query("SELECT set_config('ocs.agency_id',$1,true), set_config('ocs.actor_id',$2,true)", [agencyB, SCANNER_ACTOR_ID]);
    await assert.rejects(scannerClient.query('SELECT id,storage_key FROM documents WHERE agency_id=$1 AND id=$2', [agencyB, rejectedId]), /permission denied/);
    await scannerClient.query('ROLLBACK');
  } catch (error) {
    await scannerClient.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    scannerClient.release();
  }

  const unavailableId = await addPendingDocument(agencyB, claimB);
  const unavailableWorker = createDocumentScanWorker({
    pool: scanner, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, agencyId: agencyB,
    scan: async () => ({ status: 'unavailable', reason: 'scanner_missing' }),
  });
  const result = await unavailableWorker.processOne();
  assert.deepEqual(result, { status: 'unavailable', retryAfterSeconds: 15 });
  const pending = (await admin.query('SELECT status,scan_status,scan_lease_token,scan_retry_after>now() AS retry_scheduled FROM documents WHERE id=$1', [unavailableId])).rows[0];
  assert.deepEqual(pending, { status: 'quarantined', scan_status: 'pending', scan_lease_token: null, retry_scheduled: true });
  assert.deepEqual((await admin.query("SELECT changes FROM audit_events WHERE object_id=$1",[unavailableId])).rows[0].changes,{attempt:1,reason:'scanner_missing',retryAfterSeconds:15,version:1});
});

test('two scanner processes cannot lease the same pending document', async () => {
  const documentId = await addPendingDocument(agencyB, claimB);
  let markStarted;
  let releaseScan;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const gate = new Promise((resolve) => { releaseScan = resolve; });
  const first = createDocumentScanWorker({
    pool: scanner, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, agencyId: agencyB,
    scan: async () => { markStarted(); await gate; return { status: 'clean' }; },
  });
  const second = createDocumentScanWorker({
    pool: scanner, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, agencyId: agencyB,
    scan: async () => ({ status: 'clean' }),
  });
  const firstResult = first.processOne();
  await started;
  assert.deepEqual(await second.processOne(), { status: 'idle' });
  releaseScan();
  assert.deepEqual(await firstResult, { status: 'clean' });
  const row = (await admin.query('SELECT scan_attempts,status,scan_status FROM documents WHERE id=$1', [documentId])).rows[0];
  assert.deepEqual(row, { scan_attempts: 1, status: 'available_internal', scan_status: 'clean' });
});

test('an expired scanner lease is fenced even before another worker reclaims it', async () => {
  const documentId = await addPendingDocument(agencyB, claimB);
  const worker = createDocumentScanWorker({
    pool: scanner, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, agencyId: agencyB,
    scan: async () => {
      await admin.query("UPDATE documents SET scan_lease_until=now()-interval '1 second' WHERE id=$1", [documentId]);
      return { status: 'clean', reason: 'test_scanner_clean' };
    },
  });

  assert.deepEqual(await worker.processOne(), { status: 'lease_lost' });
  const row = (await admin.query('SELECT status,scan_status,scan_attempts,scan_lease_token FROM documents WHERE id=$1', [documentId])).rows[0];
  assert.equal(row.status, 'quarantined');
  assert.equal(row.scan_status, 'pending');
  assert.equal(row.scan_attempts, 1);
  assert.ok(row.scan_lease_token);
});

test('scanner finish rechecks lease expiry after waiting for the document row lock', async () => {
  const documentId=await addPendingDocument(agencyB,claimB);
  const leaseClient=await scanner.connect();let lease;
  try{
    await leaseClient.query('BEGIN');
    await leaseClient.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyB,SCANNER_ACTOR_ID]);
    lease=(await leaseClient.query('SELECT * FROM app_lease_document_scan_job($1,$2,30)',[agencyB,documentId])).rows[0];
    await leaseClient.query('COMMIT');
  }catch(error){await leaseClient.query('ROLLBACK').catch(()=>{});throw error}finally{leaseClient.release()}
  assert.ok(lease?.lease_token);

  const directClient=await scanner.connect();
  try{
    await directClient.query('BEGIN');
    await directClient.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyB,SCANNER_ACTOR_ID]);
    await assert.rejects(directClient.query(`SELECT * FROM app_finish_document_scan($1,$2,$3,$4,'clean','test_scanner_clean')`,
      [agencyB,documentId,lease.lease_token,'a'.repeat(64)]),error=>error.code==='42501',
      'a same-tenant scanner with a valid live lease cannot bypass the fenced finish wrapper');
    await directClient.query('ROLLBACK');
  }catch(error){await directClient.query('ROLLBACK').catch(()=>{});throw error}finally{directClient.release()}

  const blocker=await admin.connect();let blockerOpen=false;
  const observer=new Pool({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href,max:1,application_name:'ocs-scanner-expiry-observer'});
  const finisher=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:1,application_name:'ocs-scanner-expiry-finish-race'});
  let finishClient;
  try{
    await blocker.query('BEGIN');blockerOpen=true;
    await blocker.query("UPDATE documents SET scan_lease_until=clock_timestamp()+interval '1 second' WHERE agency_id=$1 AND id=$2",[agencyB,documentId]);
    finishClient=await finisher.connect();
    await finishClient.query('BEGIN');
    await finishClient.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyB,SCANNER_ACTOR_ID]);
    const lateFinish=finishClient.query(`SELECT status FROM app_finish_document_scan_fenced($1,$2,$3,$4,'clean','test_scanner_clean')`,[agencyB,documentId,lease.lease_token,'a'.repeat(64)]);
    const deadline=Date.now()+5000;let waiting=false;
    while(!waiting&&Date.now()<deadline){
      waiting=(await observer.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
        AND application_name='ocs-scanner-expiry-finish-race' AND wait_event_type='Lock'
        AND query LIKE 'SELECT status FROM app_finish_document_scan_fenced%') AS waiting`)).rows[0].waiting;
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(waiting,true,'scanner finish has reached the document row lock before lease expiry');
    await new Promise(resolve=>setTimeout(resolve,1100));
    await blocker.query('COMMIT');blockerOpen=false;
    assert.deepEqual((await lateFinish).rows,[{status:'lease_lost'}],'the fenced transition checks wall time after its document-lock wait');
    await finishClient.query('COMMIT');
  }finally{
    if(blockerOpen)await blocker.query('ROLLBACK').catch(()=>{});
    if(finishClient){await finishClient.query('ROLLBACK').catch(()=>{});finishClient.release()}
    blocker.release();await finisher.end();await observer.end();
  }
  const state=(await admin.query('SELECT status,scan_status,scan_attempts,scan_lease_token,scan_lease_until<clock_timestamp() AS expired FROM documents WHERE agency_id=$1 AND id=$2',[agencyB,documentId])).rows[0];
  assert.deepEqual(state,{status:'quarantined',scan_status:'pending',scan_attempts:1,scan_lease_token:lease.lease_token,expired:true});
});

test('revoking the tenant scanner identity during a scan blocks its completion', async () => {
  const documentId = await addPendingDocument(agencyB, claimB);
  const workerLogin = (await scanner.query('SELECT session_user')).rows[0].session_user;
  let markStarted;
  let releaseScan;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const gate = new Promise((resolve) => { releaseScan = resolve; });
  const worker = createDocumentScanWorker({
    pool: scanner, documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT, agencyId: agencyB, documentId,
    scan: async () => { markStarted(); await gate; return { status: 'clean' }; },
  });
  const processing = worker.processOne();
  await started;
  try {
    await admin.query(`UPDATE document_scan_worker_identities SET status='revoked'
      WHERE agency_id=$1 AND db_role=$2`, [agencyB, workerLogin]);
    releaseScan();
    await assert.rejects(processing, { code: '42501' });
  } finally {
    releaseScan();
    await admin.query(`UPDATE document_scan_worker_identities SET status='active'
      WHERE agency_id=$1 AND db_role=$2`, [agencyB, workerLogin]);
  }
  const row = (await admin.query('SELECT status,scan_status,scan_attempts,scan_lease_token FROM documents WHERE id=$1', [documentId])).rows[0];
  assert.equal(row.status, 'quarantined');
  assert.equal(row.scan_status, 'pending');
  assert.equal(row.scan_attempts, 1);
  assert.ok(row.scan_lease_token);
});
