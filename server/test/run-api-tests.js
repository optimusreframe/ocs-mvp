import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DEFAULT_API_TEST_TIMEOUT_MS } from './child-runner.js';
import { runApiTestBatches } from './api-test-batches.js';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { applyMigrationAtomically, applyMigrationsFromDirectory } from '../db/migration-runner.js';
import { migrationChecksum } from '../db/migration-checksum.js';
import { assertOcsLocalDatabasePair, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';
import { selectApiTestFiles } from './api-test-file-selection.js';
import { createApiTestEvidenceRun } from './api-test-evidence.js';
import { DEDICATED_FAMILY_TEST_FILES, dedicatedFamilyDatabaseName } from './family-dedicated-test-database.js';

const { Client } = pg;
const root = fileURLToPath(new URL('../../', import.meta.url));
const migrationDir = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const testDir = fileURLToPath(new URL('./', import.meta.url));
const dbName = `ocs_test_${process.pid}_${randomBytes(5).toString('hex')}`;
const scannerTestRole = `ocs_scan_test_${process.pid}_${randomBytes(4).toString('hex')}`;
const policyWorkerTestRole = `ocs_policy_test_${process.pid}_${randomBytes(4).toString('hex')}`;
const claimExportWorkerTestRole = `ocs_export_test_${process.pid}_${randomBytes(4).toString('hex')}`;
const automationScheduleWorkerTestRole = `ocs_automation_test_${process.pid}_${randomBytes(4).toString('hex')}`;
const documentBlobRetentionWorkerTestRole = `ocs_blob_retention_test_${process.pid}_${randomBytes(4).toString('hex')}`;
const { adminUrl, appUrl } = assertOcsLocalDatabasePair({
  adminDatabaseUrl: localAdminDatabaseUrl(),
  appDatabaseUrl: localAppDatabaseUrl(),
});
const admin = new Client({ connectionString: adminUrl.href, application_name: 'ocs-api-test-database' });
let created = false;
let scannerRoleCreated = false;
let policyWorkerRoleCreated = false;
let claimExportWorkerRoleCreated = false;
let automationScheduleWorkerRoleCreated = false;
let documentBlobRetentionWorkerRoleCreated = false;
let documentRoot;

async function runTests(adminDatabaseUrl, databaseUrl, policyWorkerDatabaseUrl, claimExportWorkerDatabaseUrl, automationScheduleWorkerDatabaseUrl, documentBlobRetentionWorkerDatabaseUrl) {
  const testFileNames = (await readdir(testDir)).filter((name) => name.endsWith('.test.js'));
  const files = selectApiTestFiles(testFileNames, process.env.OCS_TEST_FILE, process.env.OCS_TEST_FILES).map((name) => path.join(testDir, name));
  const evidenceRun=createApiTestEvidenceRun();
  process.stdout.write('API test evidence: '+evidenceRun.directory+'\n');
  const testNamePattern=process.env.OCS_TEST_NAME_PATTERN;
  const timeoutMs=process.env.OCS_API_TEST_TIMEOUT_MS===undefined
    ? DEFAULT_API_TEST_TIMEOUT_MS
    : Number(process.env.OCS_API_TEST_TIMEOUT_MS);
  const dedicated=files.map(file=>path.basename(file)).filter(file=>DEDICATED_FAMILY_TEST_FILES.includes(file));
  const templateName=dbName+'_family_template',ownedNames=[...dedicated.map(file=>dedicatedFamilyDatabaseName(dbName,file)),dbName+'_family_template'];let reserved=false;
  assert.equal(new Set(ownedNames).size,ownedNames.length);
  const isolation={selectedFiles:dedicated,copiedFromPristineBeforeTests:false,copiesCreated:[],cleaned:[],cleanupErrors:0,productionEvidence:false};
  try {
    if(dedicated.length){
      // Seed connections are closed before runTests. This immutable snapshot
      // precedes every test, including the shared HTTP umbrella.
      assert.equal((await admin.query('SELECT count(*)::int n FROM pg_database WHERE datname=ANY($1::text[])',[ownedNames])).rows[0].n,0);reserved=true;
      await admin.query('CREATE DATABASE "'+templateName+'" TEMPLATE "'+dbName+'"');
      isolation.copiedFromPristineBeforeTests=true;
    }
    // Ordinary HTTP fixtures retain their shared DB and serial worker policy.
    // Dedicated worker scenarios preload their own copy before opening pools.
    const batches=await runApiTestBatches(files, {
      cwd: root,
      timeoutMs,testNamePattern,evidenceDirectory:evidenceRun.directory,
      env: { ...process.env, ...evidenceRun.environment, ADMIN_DATABASE_URL: adminDatabaseUrl, DATABASE_URL: databaseUrl, OCS_LOCAL_DOCUMENT_ROOT: documentRoot, OCS_POLICY_WORKER_TEST_DATABASE_URL: policyWorkerDatabaseUrl, OCS_CLAIM_EXPORT_WORKER_TEST_DATABASE_URL: claimExportWorkerDatabaseUrl, OCS_AUTOMATION_SCHEDULE_WORKER_TEST_DATABASE_URL: automationScheduleWorkerDatabaseUrl, OCS_DOCUMENT_BLOB_RETENTION_WORKER_TEST_DATABASE_URL: documentBlobRetentionWorkerDatabaseUrl,
        OCS_API_TEST_BASE_DATABASE_NAME: dedicated.length?dbName:'', OCS_API_TEST_TEMPLATE_DATABASE_NAME: dedicated.length?templateName:'',
      },
    });
    return batches.exitCode;
  } finally {
    if(dedicated.length&&reserved){
      const owned=(await admin.query('SELECT datname FROM pg_database WHERE datname=ANY($1::text[]) ORDER BY datname',[ownedNames])).rows.map(row=>row.datname);
      for(const file of dedicated){
        try {
          const record=JSON.parse(await readFile(path.join(evidenceRun.directory,file,'dedicated-database.json'),'utf8'));
          const name=dedicatedFamilyDatabaseName(dbName,file);
          assert.equal(record.databaseName,name);
          assert.equal(record.templateName,templateName);
          assert.equal(record.file,file);
          isolation.copiesCreated.push(name);
          if(record.cleanedAfterFile && !owned.includes(name))isolation.cleaned.push(name);
        } catch(error) {
          if(error.code!=='ENOENT')isolation.cleanupErrors++;
        }
      }
      for(const name of owned)if(name!==templateName && !isolation.copiesCreated.includes(name))isolation.copiesCreated.push(name);
      for(const name of owned){
        assert.ok(ownedNames.includes(name)&&name!==dbName);
        try{await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[name]);await admin.query('DROP DATABASE "'+name+'"');isolation.cleaned.push(name);}catch{isolation.cleanupErrors++;}
      }
      isolation.remainingOwnedDatabases=(await admin.query('SELECT count(*)::int n FROM pg_database WHERE datname=ANY($1::text[])',[ownedNames])).rows[0].n;
      await writeFile(path.join(evidenceRun.directory,'dedicated-file-databases.json'),JSON.stringify(isolation,null,2));
      if(isolation.cleanupErrors||isolation.remainingOwnedDatabases)throw new Error('Dedicated native fixture database cleanup failed.');
    }
  }
}

async function verifyMigrationRollback(database) {
  const tableName = `ocs_migration_probe_${randomBytes(6).toString('hex')}`;
  const failedMigration = `${tableName}_failed.sql`;
  const successfulMigration = `${tableName}_success.sql`;
  try {
    await assert.rejects(
      applyMigrationAtomically(database, failedMigration, `CREATE TABLE public.${tableName} (id integer); SELECT 1 / 0;`),
      /division by zero/i,
    );
    const rolledBack = (await database.query(
      'SELECT to_regclass($1) AS object, EXISTS (SELECT 1 FROM schema_migrations WHERE name=$2) AS marked',
      [`public.${tableName}`, failedMigration],
    )).rows[0];
    assert.equal(rolledBack.object, null, 'failed schema change must roll back');
    assert.equal(rolledBack.marked, false, 'failed migration marker must roll back');

    await applyMigrationAtomically(database, successfulMigration, `CREATE TABLE public.${tableName} (id integer);`);
    const committed = (await database.query(
      'SELECT to_regclass($1) AS object, EXISTS (SELECT 1 FROM schema_migrations WHERE name=$2) AS marked',
      [`public.${tableName}`, successfulMigration],
    )).rows[0];
    assert.equal(committed.object, tableName, 'successful schema change must commit');
    assert.equal(committed.marked, true, 'successful migration marker must commit with the schema change');
  } finally {
    await database.query(`DROP TABLE IF EXISTS public.${tableName}`);
    await database.query('DELETE FROM schema_migrations WHERE name = ANY($1::text[])', [[failedMigration, successfulMigration]]);
  }
}

async function applyMigrationWithLegacyAuditProbe(database, name, source) {
  if (name === '327_policy_source_always_internal.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const clientId=uuid();const validDocumentId=uuid();const incompatibleDocumentId=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic policy migration probe','active')",[agencyId]);
      await database.query("INSERT INTO clients(id,agency_id,display_name,status) VALUES($1,$2,'Synthetic policy migration client','active')",[clientId,agencyId]);
      await database.query(`INSERT INTO documents(id,agency_id,client_id,document_type,file_name,media_type,classification,scan_status,status,visibility,created_by) VALUES
        ($1,$2,$3,'policy_source','synthetic-valid-policy.pdf','application/pdf','internal','not_uploaded','metadata_only','internal',$4),
        ($5,$2,$3,'policy_source','synthetic-legacy-policy.pdf','application/pdf','customer_shareable','not_uploaded','metadata_only','internal',$4)`,[validDocumentId,agencyId,clientId,'81111111-1111-4111-8111-111111111111',incompatibleDocumentId]);

      await assert.rejects(applyMigrationAtomically(database,name,source),({code,message,detail})=>{
        assert.equal(code,'23514');
        assert.equal(message,'Migration 327 cannot enforce policy-source privacy; incompatible legacy rows require reviewed remediation before retry.');
        assert.equal(detail,undefined,'migration failures do not echo row contents or identifiers');
        return true;
      },'an incompatible legacy source stops migration with a bounded operational message');
      const rolledBack=(await database.query(`SELECT
        NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.documents'::regclass AND conname='documents_policy_source_private_check') AS "constraintAbsent",
        NOT EXISTS(SELECT 1 FROM schema_migrations WHERE name=$1) AS "markerAbsent",
        (SELECT classification FROM documents WHERE agency_id=$2 AND id=$3) AS "legacyClassification",
        (SELECT classification FROM documents WHERE agency_id=$2 AND id=$4) AS "validClassification"`,[name,agencyId,incompatibleDocumentId,validDocumentId])).rows[0];
      assert.deepEqual(rolledBack,{constraintAbsent:true,markerAbsent:true,legacyClassification:'customer_shareable',validClassification:'internal'},'failed enforcement rolls back DDL and migration marker without rewriting legacy data');

      await database.query('DELETE FROM documents WHERE agency_id=$1 AND id=$2',[agencyId,incompatibleDocumentId]);
      await applyMigrationAtomically(database,name,source);
      const applied=(await database.query(`SELECT constraint_row.convalidated AS "validated",marker.name AS "marker",valid.classification AS "classification",valid.visibility AS "visibility",valid.policyholder_id AS "policyholderId"
        FROM pg_constraint constraint_row
        JOIN schema_migrations marker ON marker.name=$1
        JOIN documents valid ON valid.agency_id=$2 AND valid.id=$3
        WHERE constraint_row.conrelid='public.documents'::regclass AND constraint_row.conname='documents_policy_source_private_check'`,[name,agencyId,validDocumentId])).rows[0];
      assert.deepEqual(applied,{validated:true,marker:name,classification:'internal',visibility:'internal',policyholderId:null},'valid legacy policy sources migrate unchanged under the validated constraint');
    } finally {
      await database.query('DELETE FROM documents WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM clients WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '153_minimize_finance_annotation_delete_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\\w{8})(\\w{4})(\\w{4})(\\w{4})(\\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const sourceVersion='synthetic-source-version-1';
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'finance.annotation.delete',$3,$4,200,$5::jsonb,now()+interval '1 day')`,[agencyId,actorId,randomBytes(18).toString('hex'),randomBytes(32).toString('hex'),JSON.stringify({deleted:true,sourceRowId:uuid(),sourceVersion})]);
      await applyMigrationAtomically(database,name,source);
      const row=(await database.query("SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND operation='finance.annotation.delete'",[agencyId])).rows[0];
      assert.deepEqual(row?.response_body,{deleted:true,sourceVersion},'historical delete snapshot omits the source-row identity available in the route');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '152_minimize_claim_export_revoke_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\\w{8})(\\w{4})(\\w{4})(\\w{4})(\\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const exportId=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'claim-export.revoke',$3,$4,200,$5::jsonb,now()+interval '1 day')`,[agencyId,actorId,uuid(),randomBytes(32).toString('hex'),JSON.stringify({id:exportId,status:'revoked',externalServices:false})]);
      await applyMigrationAtomically(database,name,source);
      const row=(await database.query("SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND operation='claim-export.revoke'",[agencyId])).rows[0];
      assert.deepEqual(row?.response_body,{id:exportId},'historical revoke snapshot retains only the actor-owned export lookup key');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '151_minimize_custom_field_definition_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\\w{8})(\\w{4})(\\w{4})(\\w{4})(\\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();
    const samples=[
      ['agency.custom-field.create',{id:uuid(),entityType:'client',fieldKey:'synthetic_field',label:'Private synthetic label',options:['Synthetic option'],readRoles:['adjuster'],writeRoles:['adjuster'],version:1}],
      ['agency.custom-field.update',{id:uuid(),entityType:'claim',fieldKey:'synthetic_claim_field',label:'Updated synthetic label',options:['Synthetic option'],readRoles:['adjuster'],writeRoles:['adjuster'],version:2}],
    ];
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      for(const [operation,responseBody] of samples)await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,$3,$4,$5,200,$6::jsonb,now()+interval '1 day')`,[agencyId,actorId,operation,uuid(),randomBytes(32).toString('hex'),JSON.stringify(responseBody)]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT operation,response_body FROM idempotency_records WHERE agency_id=$1',[agencyId])).rows;
      for(const [operation,responseBody] of samples)assert.deepEqual(rows.find(row=>row.operation===operation)?.response_body,{id:responseBody.id},`${operation} historical snapshot retains only the ID for an authorized reread`);
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '150_minimize_custom_field_value_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\\w{8})(\\w{4})(\\w{4})(\\w{4})(\\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();
    const samples=[
      ['client.custom-fields.update',{entityType:'client',entityId:uuid(),version:7,changedFields:['preferred_contact'],updatedAt:'2026-10-26T12:00:00.000Z'}],
      ['claim.custom-fields.update',{entityType:'claim',entityId:uuid(),version:4,changedFields:['roof_type'],updatedAt:'2026-10-26T12:00:01.000Z'}],
    ];
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      for(const [operation,responseBody] of samples)await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,$3,$4,$5,200,$6::jsonb,now()+interval '1 day')`,[agencyId,actorId,operation,uuid(),randomBytes(32).toString('hex'),JSON.stringify(responseBody)]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT operation,response_body FROM idempotency_records WHERE agency_id=$1',[agencyId])).rows;
      for(const [operation,responseBody] of samples)assert.deepEqual(rows.find(row=>row.operation===operation)?.response_body,{entityType:responseBody.entityType,entityId:responseBody.entityId,changedFields:responseBody.changedFields},`${operation} legacy snapshot keeps only the current-scope replay keys`);
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '149_minimize_client_policyholder_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const timestamp='2026-10-26T12:00:00.000Z';
    const samples=[
      ['client.create',{id:uuid(),displayName:'Synthetic private customer',email:'private@example.invalid',phone:'5550100999',status:'active',version:1}],
      ['policyholder.create',{id:uuid(),clientId:uuid(),displayName:'Synthetic private policyholder',status:'active',version:1,updatedAt:timestamp}],
      ['policyholder.update',{id:uuid(),clientId:uuid(),displayName:'Synthetic renamed policyholder',status:'active',version:2,updatedAt:timestamp}],
      ['policyholder.delete',{id:uuid(),clientId:uuid(),displayName:'Synthetic deleted policyholder',status:'deleted',version:3,updatedAt:timestamp}],
    ];
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      for(const [operation,responseBody] of samples)await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,$3,$4,$5,200,$6::jsonb,now()+interval '1 day')`,[agencyId,actorId,operation,uuid(),randomBytes(32).toString('hex'),JSON.stringify(responseBody)]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT operation,response_body FROM idempotency_records WHERE agency_id=$1',[agencyId])).rows;
      for(const [operation,responseBody] of samples){
        const expected=operation==='policyholder.delete'?{id:responseBody.id,status:'deleted',version:3,updatedAt:timestamp}:{id:responseBody.id};
        assert.deepEqual(rows.find(row=>row.operation===operation)?.response_body,expected,`${operation} legacy snapshot is minimized without losing its required replay contract`);
      }
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '148_minimize_restore_claim_command_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();
    const samples=[
      ['client.restore',{id:uuid(),status:'active',version:4,updatedAt:'2026-10-26T12:00:00.000Z'}],
      ['claim.assign',{id:uuid(),stage:'review',status:'open',assigneeMembershipId:uuid(),version:8}],
      ['claim.transition',{id:uuid(),stage:'review',status:'open',version:8}],
    ];
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      for(const [operation,responseBody] of samples)await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,$3,$4,$5,200,$6::jsonb,now()+interval '1 day')`,[agencyId,actorId,operation,uuid(),randomBytes(32).toString('hex'),JSON.stringify(responseBody)]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT operation,response_body FROM idempotency_records WHERE agency_id=$1',[agencyId])).rows;
      for(const [operation,responseBody] of samples)assert.deepEqual(rows.find(row=>row.operation===operation)?.response_body,{id:responseBody.id},`${operation} legacy snapshot keeps only its current-row lookup ID`);
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '147_minimize_policy_extraction_cancel_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const jobId=uuid();const key=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'extraction_job.cancel',$3,$4,200,$5::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,key,randomBytes(32).toString('hex'),JSON.stringify({id:jobId,agencyId,clientId:uuid(),documentId:uuid(),status:'cancelled',attempts:0,engine:{provider:'synthetic',model:'demo',version:'1'},failureCode:null}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const snapshot=(await database.query('SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND operation=$2 AND idempotency_key=$3',[agencyId,'extraction_job.cancel',key])).rows[0]?.response_body;
      assert.deepEqual(snapshot,{id:jobId},'legacy extraction cancellation snapshots retain only the job lookup identity');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (['128_minimize_policy_extraction_snapshots.sql','217_minimize_policy_extraction_apply_snapshots.sql'].includes(name)) {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const draftId=uuid();const appliedId=uuid();const createKey=uuid();const applyKey=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at) VALUES
        ($1,$2,'policy.extraction.create',$3,$4,201,$5::jsonb,now()+interval '1 day'),
        ($1,$2,'policy.extraction.apply',$6,$7,200,$8::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,createKey,randomBytes(32).toString('hex'),JSON.stringify({id:draftId,candidates:{client:{email:{value:'private@example.test'}}},acceptedFields:['client.email'],reviewNote:'Synthetic private review'}),
        applyKey,randomBytes(32).toString('hex'),JSON.stringify({draft:{id:draftId,candidates:{client:{email:{value:'private@example.test'}}}},applied:{client:{id:uuid(),version:2},property:{id:uuid(),version:1,region:'FL'},policy:{id:uuid(),propertyId:uuid(),status:'active',version:1},mortgage:{id:uuid(),propertyId:uuid(),version:1},claim:{id:appliedId,clientId:uuid(),lossDate:'2026-10-20',workflowId:uuid(),version:1}}}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT operation,response_body FROM idempotency_records WHERE agency_id=$1 ORDER BY operation',[agencyId])).rows;
      if(name==='128_minimize_policy_extraction_snapshots.sql')assert.deepEqual(rows.find(row=>row.operation==='policy.extraction.create')?.response_body,{id:draftId},'extraction draft snapshot is reduced to its identity');
      const replaySnapshot=rows.find(row=>row.operation==='policy.extraction.apply')?.response_body;
      assert.deepEqual(Object.keys(replaySnapshot?.applied??{}).sort(),['claim','client','mortgage','policy','property'],'apply migration preserves only entity identities and shape markers');
      assert.deepEqual(replaySnapshot?.applied.claim,{id:appliedId,created:true},'apply migration removes claim fields, including loss date, from retry snapshots');
      assert.equal(JSON.stringify(replaySnapshot).includes('2026-10-20'),false,'sensitive claim date is not retained in an apply retry snapshot');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '127_minimize_mortgage_idempotency_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const mortgageId=uuid();const propertyId=uuid();const key=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'property-mortgage.create',$3,$4,$5,$6::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,key,randomBytes(32).toString('hex'),201,JSON.stringify({id:mortgageId,propertyId,lenderName:'Synthetic private lender',loanStatus:'active',escrowStatus:'escrowed'}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const scrubbed=(await database.query('SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4',[agencyId,actorId,'property-mortgage.create',key])).rows[0];
      assert.deepEqual(scrubbed?.response_body,{id:mortgageId,propertyId},'mortgage migration removes duplicate lender and financial status fields');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '126_minimize_generated_template_document_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const documentId=uuid();const draftId=uuid();const key=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'document.template_artifact.generate',$3,$4,201,$5::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,key,randomBytes(32).toString('hex'),JSON.stringify({id:documentId,fileName:'Synthetic private document name.pdf',templateSource:{draftId,version:2,name:'Synthetic private template name',claimVersion:3}}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const scrubbed=(await database.query('SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4',[agencyId,actorId,'document.template_artifact.generate',key])).rows[0];
      assert.deepEqual(scrubbed?.response_body,{id:documentId},'generated document migration removes duplicated filename and template provenance');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '125_minimize_agency_draft_idempotency_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const draftId=uuid();const key=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'agency.document-template-draft.create',$3,$4,201,$5::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,key,randomBytes(32).toString('hex'),JSON.stringify({id:draftId,name:'Synthetic private template',content:'Synthetic private contract text',fieldMappings:[{sourceField:'client.name'}]}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const scrubbed=(await database.query('SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4',[agencyId,actorId,'agency.document-template-draft.create',key])).rows[0];
      assert.deepEqual(scrubbed?.response_body,{id:draftId},'agency draft migration keeps only the id required for authorized current-row replay');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '124_minimize_import_idempotency_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const batchId=uuid();const key=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'import-batch.create',$3,$4,201,$5::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,key,randomBytes(32).toString('hex'),JSON.stringify({id:batchId,itemCount:1,items:[{client:{displayName:'Synthetic private client'},claim:{customerName:'Synthetic private customer'},policyholders:['Synthetic private policyholder']}]}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const scrubbed=(await database.query('SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4',[agencyId,actorId,'import-batch.create',key])).rows[0];
      assert.deepEqual(scrubbed?.response_body,{id:batchId,itemCount:1,items:[]},'import migration removes staged candidate data from cached responses');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '123_minimize_approval_idempotency_snapshots.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const approvalId=uuid();const key=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO idempotency_records(agency_id,actor_id,operation,idempotency_key,request_hash,response_status,response_body,expires_at)
        VALUES($1,$2,'approval.create',$3,$4,201,$5::jsonb,now()+interval '1 day')`,[
        agencyId,actorId,key,randomBytes(32).toString('hex'),JSON.stringify({id:approvalId,title:'Synthetic private title',summary:'Synthetic private summary',preview:{content:'Synthetic private preview'},decisionNote:'Synthetic private note'}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const scrubbed=(await database.query('SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4',[agencyId,actorId,'approval.create',key])).rows[0];
      assert.deepEqual(scrubbed?.response_body,{id:approvalId},'approval migration keeps only the response identity for current-row replay');
    } finally {
      await database.query('DELETE FROM idempotency_records WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '231_minimize_custom_field_audit_keys.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const clientEventId=uuid();const claimEventId=uuid();const ordinaryEventId=uuid();
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic custom-field audit migration','active')",[agencyId]);
      await database.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
        VALUES($1,$2,$3,'client.custom_fields.updated','client_custom_fields',$1,'success',$4::jsonb,'synthetic-custom-field-migration'),
          ($5,$2,$3,'claim.custom_fields.updated','claim_custom_fields',$5,'success',$6::jsonb,'synthetic-custom-field-migration'),
          ($7,$2,$3,'client.updated','client',$7,'success',$8::jsonb,'synthetic-custom-field-migration')`,[
        clientEventId,agencyId,actorId,JSON.stringify({changedFields:['mortgage_account_reference']}),
        claimEventId,JSON.stringify({changedFields:['synthetic_claim_sensitive_field','private_status']}),
        ordinaryEventId,JSON.stringify({changedFields:['displayName']}),
      ]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT id,changes FROM audit_events WHERE agency_id=$1 ORDER BY id',[agencyId])).rows;
      assert.deepEqual(rows.find(row=>row.id===clientEventId)?.changes,{changedFieldCount:1},'client custom-field migration removes the tenant-defined key');
      assert.deepEqual(rows.find(row=>row.id===claimEventId)?.changes,{changedFieldCount:2},'claim custom-field migration preserves only the changed-field count');
      assert.deepEqual(rows.find(row=>row.id===ordinaryEventId)?.changes,{changedFields:['displayName']},'unrelated operational audit changes remain intact');
    } finally {
      await database.query('DELETE FROM audit_events WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name === '328_minimize_configurable_claim_audit_values.sql') {
    const uuid=()=>randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/,'$1-$2-$3-$4-$5');
    const agencyId=uuid();const actorId=uuid();const eventId=uuid();const creationEventId=uuid();const draftId=uuid();
    const legacyChanges={from:'Synthetic private stage',key:'customer@example.invalid',to:'review',reasonPresent:true};
    try {
      await database.query("INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic audit migration probe','active')",[agencyId]);
      await database.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
        VALUES($1,$2,$3,'claim.transitioned','claim',$1,'success',$4::jsonb,'synthetic-audit-migration'),
          ($5,$2,$3,'claim.created','claim',$5,'success',$6::jsonb,'synthetic-audit-migration')`,[eventId,agencyId,actorId,JSON.stringify(legacyChanges),creationEventId,JSON.stringify({draftId,source:'approved_policy_extraction',stage:'Customer private stage',workflowVersion:2})]);
      await applyMigrationAtomically(database,name,source);
      const rows=(await database.query('SELECT id,changes FROM audit_events WHERE agency_id=$1',[agencyId])).rows;
      const transition=rows.find(row=>row.id===eventId)?.changes;const creation=rows.find(row=>row.id===creationEventId)?.changes;
      assert.deepEqual(transition,{fromPresent:true,keyPresent:true,toPresent:true,reasonPresent:true},'legacy transition audit retains only presence booleans');
      assert.deepEqual(creation,{draftId,source:'approved_policy_extraction',stagePresent:true,workflowVersion:2},'legacy claim creation audit retains provenance and stage presence only');
      assert.equal(JSON.stringify(rows).includes('customer@example.invalid'),false,'legacy configured transition content is removed');
      assert.equal(JSON.stringify(rows).includes('Synthetic private stage'),false,'legacy custom transition stage text is removed');
      assert.equal(JSON.stringify(rows).includes('Customer private stage'),false,'legacy custom claim creation stage text is removed');
    } finally {
      await database.query('DELETE FROM audit_events WHERE agency_id=$1',[agencyId]).catch(()=>{});
      await database.query('DELETE FROM agencies WHERE id=$1',[agencyId]).catch(()=>{});
    }
    return;
  }
  if (name !== '112_minimize_claim_transition_reason.sql') {
    await applyMigrationAtomically(database, name, source);
    return;
  }
  const agencyId = randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/, '$1-$2-$3-$4-$5');
  const actorId = randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/, '$1-$2-$3-$4-$5');
  const legacyId = randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/, '$1-$2-$3-$4-$5');
  const unaffectedId = randomBytes(16).toString('hex').replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/, '$1-$2-$3-$4-$5');
  try {
    await database.query(`INSERT INTO agencies(id,display_name,status) VALUES($1,'Synthetic migration probe','active')`, [agencyId]);
    await database.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
      VALUES($1,$2,$3,'claim.transitioned','claim',$1,'success',$4::jsonb,'synthetic-migration-probe'),
        ($5,$2,$3,'claim.transitioned','claim',$5,'success',$6::jsonb,'synthetic-migration-probe')`, [
      legacyId, agencyId, actorId,
      JSON.stringify({ from: 'closed', key: 'reopen', to: 'review', reason: 'Synthetic legacy rationale' }),
      unaffectedId, JSON.stringify({ from: 'intake', key: 'submit-review', to: 'review' }),
    ]);
    await applyMigrationAtomically(database, name, source);
    const rows = (await database.query(`SELECT id,changes FROM audit_events WHERE agency_id=$1 ORDER BY id`, [agencyId])).rows;
    assert.deepEqual(rows.find((row) => row.id === legacyId)?.changes,
      { from: 'closed', key: 'reopen', reasonPresent: true, to: 'review' },
      'migration removes legacy free-text rationale and retains only a presence flag');
    assert.deepEqual(rows.find((row) => row.id === unaffectedId)?.changes,
      { from: 'intake', key: 'submit-review', to: 'review' },
      'migration preserves transition metadata that contained no free-text rationale');
  } finally {
    await database.query('DELETE FROM audit_events WHERE agency_id=$1', [agencyId]).catch(() => {});
    await database.query('DELETE FROM agencies WHERE id=$1', [agencyId]).catch(() => {});
  }
}

let exitCode = 1;
try {
  await admin.connect();
  documentRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-api-test-documents-'));
  await admin.query(`CREATE DATABASE "${dbName}"`);
  created = true;
  const testAdminUrl = new URL(adminUrl);
  testAdminUrl.pathname = `/${dbName}`;
  const database = new Client({ connectionString: testAdminUrl.href, application_name: 'ocs-api-test-fixtures' });
  try {
    await database.connect();
    await database.query(`CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const migrationNames = (await readdir(migrationDir)).filter((entry) => entry.endsWith('.sql')).sort();
    const legacyName = migrationNames[0];
    const legacySql = await readFile(path.join(migrationDir, legacyName), 'utf8');
    await database.query(legacySql);
    await database.query('INSERT INTO schema_migrations(name) VALUES($1)', [legacyName]);
    const migrationSummary = await applyMigrationsFromDirectory(database, migrationDir, {
      applyMigration: applyMigrationWithLegacyAuditProbe,
    });
    assert.deepEqual(migrationSummary, { appliedCount: migrationNames.length - 1, backfilledCount: 1, migrationCount: migrationNames.length });
    const legacyChecksum = (await database.query('SELECT checksum FROM schema_migrations WHERE name=$1', [legacyName])).rows[0]?.checksum;
    assert.equal(legacyChecksum, migrationChecksum(legacySql), 'legacy ledger marker receives the exact migration checksum');
    await verifyMigrationRollback(database);
    await database.query(await readFile(fileURLToPath(new URL('../db/seed.sql', import.meta.url)), 'utf8'));
  } finally {
    await database.end();
  }
  const testAppUrl = new URL(appUrl);
  testAppUrl.pathname = `/${dbName}`;
  const scannerPassword = randomBytes(32).toString('base64url');
  const scannerPasswordLiteral = (await admin.query('SELECT quote_literal($1) AS value', [scannerPassword])).rows[0].value;
  await admin.query(`CREATE ROLE "${scannerTestRole}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${scannerPasswordLiteral}`);
  scannerRoleCreated = true;
  await admin.query(`GRANT ocs_scanner TO "${scannerTestRole}"`);
  const workerFixtures = new Client({ connectionString: testAdminUrl.href, application_name: 'ocs-scanner-worker-identity-fixtures' });
  try {
    await workerFixtures.connect();
    await workerFixtures.query(`INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id)
      VALUES ('11111111-1111-4111-8111-111111111111',$1,'00000000-0000-4000-8000-000000000018'),
             ('11111111-1111-4111-8111-222222222222',$1,'00000000-0000-4000-8000-000000000018')`, [scannerTestRole]);
  } finally {
    await workerFixtures.end();
  }
  const scannerUrl = new URL(appUrl);
  scannerUrl.username = scannerTestRole;
  scannerUrl.password = scannerPassword;
  scannerUrl.pathname = `/${dbName}`;
  scannerUrl.searchParams.set('options', '-c role=ocs_scanner');
  process.env.SCANNER_DATABASE_URL = scannerUrl.href;
  const policyWorkerPassword = randomBytes(32).toString('base64url');
  const policyWorkerPasswordLiteral = (await admin.query('SELECT quote_literal($1) AS value', [policyWorkerPassword])).rows[0].value;
  await admin.query(`CREATE ROLE "${policyWorkerTestRole}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${policyWorkerPasswordLiteral}`);
  policyWorkerRoleCreated = true;
  await admin.query(`GRANT ocs_policy_worker TO "${policyWorkerTestRole}"`);
  const policyWorkerUrl = new URL(appUrl);
  policyWorkerUrl.username = policyWorkerTestRole;
  policyWorkerUrl.password = policyWorkerPassword;
  policyWorkerUrl.pathname = `/${dbName}`;
  const claimExportWorkerPassword = randomBytes(32).toString('base64url');
  const claimExportWorkerPasswordLiteral = (await admin.query('SELECT quote_literal($1) AS value', [claimExportWorkerPassword])).rows[0].value;
  await admin.query(`CREATE ROLE "${claimExportWorkerTestRole}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${claimExportWorkerPasswordLiteral}`);
  claimExportWorkerRoleCreated = true;
  await admin.query(`GRANT ocs_claim_export_worker TO "${claimExportWorkerTestRole}"`);
  const claimExportWorkerUrl = new URL(appUrl);
  claimExportWorkerUrl.username = claimExportWorkerTestRole;
  claimExportWorkerUrl.password = claimExportWorkerPassword;
  claimExportWorkerUrl.pathname = `/${dbName}`;
  const automationScheduleWorkerPassword = randomBytes(32).toString('base64url');
  const automationScheduleWorkerPasswordLiteral = (await admin.query('SELECT quote_literal($1) AS value', [automationScheduleWorkerPassword])).rows[0].value;
  await admin.query(`CREATE ROLE "${automationScheduleWorkerTestRole}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${automationScheduleWorkerPasswordLiteral}`);
  automationScheduleWorkerRoleCreated = true;
  await admin.query(`GRANT ocs_automation_scheduled_worker TO "${automationScheduleWorkerTestRole}"`);
  const automationScheduleWorkerUrl = new URL(appUrl);
  automationScheduleWorkerUrl.username = automationScheduleWorkerTestRole;
  automationScheduleWorkerUrl.password = automationScheduleWorkerPassword;
  automationScheduleWorkerUrl.pathname = `/${dbName}`;
  const documentBlobRetentionWorkerPassword = randomBytes(32).toString('base64url');
  const documentBlobRetentionWorkerPasswordLiteral = (await admin.query('SELECT quote_literal($1) AS value', [documentBlobRetentionWorkerPassword])).rows[0].value;
  await admin.query(`CREATE ROLE "${documentBlobRetentionWorkerTestRole}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${documentBlobRetentionWorkerPasswordLiteral}`);
  documentBlobRetentionWorkerRoleCreated = true;
  await admin.query(`GRANT ocs_document_blob_retention_worker TO "${documentBlobRetentionWorkerTestRole}"`);
  const documentBlobRetentionWorkerUrl = new URL(appUrl);
  documentBlobRetentionWorkerUrl.username = documentBlobRetentionWorkerTestRole;
  documentBlobRetentionWorkerUrl.password = documentBlobRetentionWorkerPassword;
  documentBlobRetentionWorkerUrl.pathname = `/${dbName}`;
  process.env.ADMIN_DATABASE_URL = testAdminUrl.href;
  process.stdout.write(`API tests use isolated loopback database ${dbName}; the local demo database is unchanged.\n`);
  exitCode = await runTests(testAdminUrl.href, testAppUrl.href, policyWorkerUrl.href, claimExportWorkerUrl.href, automationScheduleWorkerUrl.href, documentBlobRetentionWorkerUrl.href);
} catch (error) {
  process.stderr.write(formatSafeOperationalFailure('API test database preparation', error));
} finally {
  if (created) {
    try {
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [dbName]);
      await admin.query(`DROP DATABASE "${dbName}"`);
    } catch (error) {
      process.stderr.write(formatSafeOperationalFailure('API test database cleanup', error));
      exitCode = 1;
    }
  }
  if (scannerRoleCreated) {
    await admin.query(`REVOKE ocs_scanner FROM "${scannerTestRole}"`)
      .then(() => admin.query(`DROP ROLE "${scannerTestRole}"`))
      .catch((error) => { process.stderr.write(formatSafeOperationalFailure('API scanner test role cleanup', error)); exitCode = 1; });
  }
  if (policyWorkerRoleCreated) {
    await admin.query(`REVOKE ocs_policy_worker FROM "${policyWorkerTestRole}"`)
      .then(() => admin.query(`DROP ROLE "${policyWorkerTestRole}"`))
      .catch((error) => { process.stderr.write(formatSafeOperationalFailure('API policy worker test role cleanup', error)); exitCode = 1; });
  }
  if (claimExportWorkerRoleCreated) {
    await admin.query(`REVOKE ocs_claim_export_worker FROM "${claimExportWorkerTestRole}"`)
      .then(() => admin.query(`DROP ROLE "${claimExportWorkerTestRole}"`))
      .catch((error) => { process.stderr.write(formatSafeOperationalFailure('API export worker role cleanup', error)); exitCode = 1; });
  }
  if (automationScheduleWorkerRoleCreated) {
    await admin.query(`REVOKE ocs_automation_scheduled_worker FROM "${automationScheduleWorkerTestRole}"`)
      .then(() => admin.query(`DROP ROLE "${automationScheduleWorkerTestRole}"`))
      .catch((error) => { process.stderr.write(formatSafeOperationalFailure('API automation schedule worker test role cleanup', error)); exitCode = 1; });
  }
  if (documentBlobRetentionWorkerRoleCreated) {
    await admin.query(`REVOKE ocs_document_blob_retention_worker FROM "${documentBlobRetentionWorkerTestRole}"`)
      .then(() => admin.query(`DROP ROLE "${documentBlobRetentionWorkerTestRole}"`))
      .catch((error) => { process.stderr.write(formatSafeOperationalFailure('API document blob retention worker test role cleanup', error)); exitCode = 1; });
  }
  if(documentRoot)await rm(documentRoot,{recursive:true,force:true}).catch(error=>{process.stderr.write(formatSafeOperationalFailure('API document fixture cleanup', error));exitCode=1;});
  await admin.end().catch(() => {});
}
process.exitCode = exitCode;
