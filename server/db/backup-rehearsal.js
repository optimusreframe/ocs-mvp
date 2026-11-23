import {seedRestorableImportBatchCreations,verifyRestoredImportBatchCreations} from './backup-import-batch-creation-fixture.js';
import {seedRestorableFinanceAnnotationIntents,verifyRestoredFinanceAnnotationIntents} from './backup-finance-annotation-intent-fixture.js';
import {seedRestorableMitigationDocuments,verifyRestoredMitigationDocuments} from './backup-mitigation-document-fixture.js';
import {seedRestorableMitigationRecoveryScopeProofs,verifyRestoredMitigationRecoveryScopeProofs} from './backup-mitigation-recovery-scope-fixture.js';
import {seedRestorableMitigationRequestCreations,verifyRestoredMitigationRequestCreations} from './backup-mitigation-request-creation-fixture.js';
import{seedRestorableMitigationSessions,verifyRestoredMitigationSessions}from'./backup-mitigation-session-fixture.js';
import{seedRestorableMitigationRequestIntents,verifyRestoredMitigationRequestIntents}from'./backup-mitigation-request-intent-fixture.js';
import{seedRestorableMitigationShareIntents,verifyRestoredMitigationShareIntents}from'./backup-mitigation-share-intent-fixture.js';
import{seedRestorableMitigationPartnerIntents,verifyRestoredMitigationPartnerIntents}from'./backup-mitigation-partner-intent-fixture.js';
import{seedRestorableCarrierIntents,verifyRestoredCarrierIntents}from'./backup-carrier-intent-fixture.js';
import{seedRestorableAutomationRuleIntents,verifyRestoredAutomationRuleIntents}from'./backup-automation-rule-intent-fixture.js';
import{seedRestorableBackfillIntents,verifyRestoredBackfillIntents}from'./backup-backfill-intent-fixture.js';
import {seedRestorableCustomFieldIntents,verifyRestoredCustomFieldIntents} from './backup-custom-field-intent-fixture.js';
import {seedRestorableFamilyCheckpoint,verifyRestoredFamilyCheckpoint} from './backup-family-checkpoint-fixture.js';
import {seedRestorableFamilyConsent,verifyRestoredFamilyConsent} from './backup-family-consent-fixture.js';
import {createDocumentFamilyDispositionPlan} from '../documents/document-family-disposition-plan.js';
import { createDocumentFamilyInventorySnapshot as familySnapshot } from '../documents/document-family-retention-inventory.js';
import assert from 'node:assert/strict';
import { buildApp } from '../app.js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createTemplateSourceBindingRepository } from '../documents/template-source-bindings.js';
import { createTemplateSourceProfileWorker } from '../documents/template-source-profile-worker.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { demoActors } from '../actors.js';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { safeOperationalErrorCode } from '../safe-operational-error.js';
import { resolveLocalDockerContext } from './local-docker-context.js';
import { buildDisposablePostgresPgCommand, startDisposablePostgresCluster } from './backup-rehearsal-cluster.js';
import { assertPrivateStorageTreesMatch, fingerprintRows } from './backup-rehearsal-integrity.js';
import { decryptBackupArtifact, encryptBackupArtifactWithKeyRing } from './backup-envelope.js';
import { runBackupCommand } from './backup-command.js';
import { prepareAdministrativeSchema, inspectAdministrativeLedger, inspectAdministrativeRoles } from './administrative-schema.js';
import { createBackupArtifactStorageAdapter } from './backup-artifact-storage.js';
import { createBackupArtifactCatalogAdapter } from './backup-catalog.js';
import { runBackupWorker } from './backup-worker.js';
import { createDisposableBackupRestoreTarget, runBackupRestoreWorker } from './backup-restore-worker.js';

const { Client } = pg;
const root = fileURLToPath(new URL('../../', import.meta.url));
if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Backup rehearsal only runs in OCS_RUNTIME=local-development.');
let dockerTarget;
let cluster;
let adminUrl;
let appUrl;
let admin;
let restoreCluster, restoreAdminUrl, restoreAppUrl, restoreAdmin;
let restoreAdminPassword = randomBytes(24).toString('hex');
let restoreAppPassword = randomBytes(24).toString('hex');
let adminPassword = randomBytes(24).toString('hex');
let appPassword = randomBytes(24).toString('hex');
const suffix = randomBytes(16).toString('hex');
const sourceName = `ocs_test_backup_${suffix}`;
const restoreName = `ocs_test_restore_${suffix}`;
const bootstrapName = `ocs_test_bootstrap_${suffix}`;
let storageScratch;
let databaseArchive;
let storageArchive;
let storageSource;
let storageRestore;
let templateSourceCancellationFixture,templateSourceRestoreFixture,templateSourceProfileRestoreFixture,templateSourceProfileRestoreBytes,templateBindingRestoreFixture,templateClaimArtifactRestoreFixture;
const templateBindingCreationKey='f2121111-1111-4111-8111-222222222222',templateBindingCancelKey='f2121111-1111-4111-8111-333333333333';
const templateSourceProfileCreationKey='f2119111-1111-4111-8111-222222222222';
const templateSourceDraftId='f2116111-1111-4111-8111-111111111111';
const templateSourceCreationKey='f2116111-1111-4111-8111-222222222222';
const templateSourceFixtureBytes=Buffer.from('%PDF-1.4 OCS synthetic opaque source quarantine backup fixture. Not a parsed/clean PDF.\n');
const documentVersionRestoreId='d2199000-1111-4111-8111-111111111111';
const documentVersionRestoreBytes=[Buffer.from('%PDF-1.4 T2199 immutable version one synthetic\n'),Buffer.from('%PDF-1.4 T2199 immutable version two synthetic\n')];
let documentVersionRestoreRows,documentVersionScanRestoreRows,documentVersionReceiveRestoreRows,documentVersionCancellationRestoreRows,documentArchiveRestoreRows;
const syntheticDocumentKey = '11111111-1111-4111-8111-111111111111/a1111111-1111-4111-8111-111111111111/fixture.quarantine';
const backupKey = randomBytes(32);
const backupKeyId = `rehearsal-${process.pid}`;
const backupKeyRing = Object.freeze({ activeKeyId: backupKeyId, keys: new Map([[backupKeyId, backupKey]]) });
const plaintextBuffers = [];
const taskOriginFixtureId='d1864000-1111-4111-8111-111111111111';
const taskApprovalFixtureId='a1864000-1111-4111-8111-111111111111';
const taskOriginAgencyId='11111111-1111-4111-8111-111111111111';
const taskOriginClientId='21111111-1111-4111-8111-111111111111';
const deletedFixtureId = '21111111-1111-4111-8111-333333333333';
const keyRegistryFixtureId = 'backup-rehearsal-v1';
const keyRegistryFixtureCommitment = createHash('sha256').update(randomBytes(32)).digest();
const keyRegistryFixtureOperatorId = '81111111-1111-4111-8111-444444444444';
const keyRequestFixtureId = '91111111-1111-4111-8111-555555555555';
let sourceCreated = false;
let restoreCreated = false;
let phase = 'start-disposable-postgres';
let restoredFamilyInventoryReads=0;
const familyProposalRestoreId='f2215000-1111-4111-8111-111111111111';
let familyProposalRestoreRows, familyProposalRestoreEvidence;
const familyReviewRequestId='f2216000-1111-4111-8111-111111111111',familyReviewDecisionId='f2216000-1111-4111-8111-222222222222';
const familyReviewCancelledRequestId='a2190000-1111-4111-8111-111111111111',familyReviewCancelledDecisionId='b2190000-1111-4111-8111-111111111111';
let familyReviewCancellationRows=[],familyReviewCancelledOutcomes=[];
let familyReviewRequestRows,familyReviewDecisionRows,familyReviewRestoreProjection;
const familyDispositionRestoreId='f2223000-1111-4111-8111-111111111111';
let familyDispositionRestoreRows,familyDispositionRestoreRecord;
const metadataPolicyRestoreDraft='f2226000-1111-4111-8111-111111111111',metadataPolicyRestoreApproval='f2226000-1111-4111-8111-111111111112';
let metadataPolicyRestoreRows,metadataPolicyRestoreSnapshot,metadataPolicyRestoreAuditRows;
let carrierIntentFixture,carrierIntentEvidence;
let mitigationPartnerIntentFixture,mitigationPartnerIntentEvidence;
let mitigationShareIntentFixture,mitigationShareIntentEvidence;
let mitigationRequestIntentFixture,mitigationRequestIntentEvidence;
let mitigationSessionFixture,mitigationSessionEvidence;
let mitigationRequestCreationFixture,mitigationRequestCreationEvidence;
let mitigationRecoveryScopeFixture,mitigationRecoveryScopeEvidence;
let mitigationDocumentFixture,mitigationDocumentEvidence;
let financeAnnotationIntentFixture,financeAnnotationIntentEvidence;
let importBatchCreationFixture,importBatchCreationEvidence;
let canonicalSourceEvidence, canonicalRestoreEvidence, targetBootstrapEvidence;
let familyConsentRestoreFixture,familyConsentRestoreEvidence;
let familyCheckpointRestoreFixture,familyCheckpointRestoreEvidence,customFieldIntentFixture,customFieldIntentEvidence,backfillIntentFixture,backfillIntentEvidence,automationRuleIntentFixture,automationRuleIntentEvidence;

function quotedIdentifier(value) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) throw new Error('Unsafe temporary database identifier.');
  return `"${value}"`;
}

function runCommand(command, args, options = {}) {
  return runBackupCommand(command, args, { cwd: root, ...options });
}

function containerPostgres(args, options, target = { cluster, adminPassword }) {
  const dockerEnvironment = { ...process.env };
  for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete dockerEnvironment[name];
  const [command, ...commandArgs] = args;
  const dockerArgs = buildDisposablePostgresPgCommand({ endpoint: dockerTarget.endpoint, containerName: target.cluster.containerName, adminPassword: target.adminPassword, command, args: commandArgs });
  return runCommand('docker', dockerArgs, { ...options, env: dockerEnvironment });
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connectToDisposableDatabase(connectionString, applicationName) {
  let lastError;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const client = new Client({ connectionString, application_name: applicationName, connectionTimeoutMillis: 500 });
    try {
      await client.connect();
      return client;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await delay(250);
    }
  }
  throw lastError ?? new Error('Disposable PostgreSQL did not become ready.');
}

async function rehearsePrivateStorageRestore() {
  await mkdir(storageSource, { recursive: true, mode: 0o700 });
  await mkdir(storageRestore, { recursive: true, mode: 0o700 });
  const documentPath = path.join(storageSource, ...syntheticDocumentKey.split('/'));
  await mkdir(path.dirname(documentPath), { recursive: true, mode: 0o700 });
  await writeFile(documentPath, Buffer.from('%PDF-1.7 OCS synthetic backup fixture; no customer data.\n'), { flag: 'wx', mode: 0o600 });
  await chmod(storageSource, 0o700);
  const archive = await runCommand('tar', ['--create', '--file=-', '--directory', storageSource, '.']);
  plaintextBuffers.push(archive.stdout);
  const encrypted = encryptBackupArtifactWithKeyRing(archive.stdout, backupKeyRing);
  await writeFile(storageArchive, encrypted, { flag: 'wx', mode: 0o600 });
  const restoredArchive = decryptBackupArtifact(await readFile(storageArchive), backupKeyRing);
  plaintextBuffers.push(restoredArchive);
  await runCommand('tar', ['--extract', '--file=-', '--directory', storageRestore, '--no-same-owner'], { input: restoredArchive, maxStdoutBytes: 1024 * 1024, timeoutMs: 30_000 });
  return assertPrivateStorageTreesMatch(storageSource, storageRestore);
}

function createRehearsalBackupAdapters() {
  const artifactId = 'b1111111-1111-4111-8111-111111111111';
  let objectMetadata = null;
  let objectVersion = null;
  const bootstrapAt = new Date().toISOString();
  let catalogSnapshot = {
    snapshotId: 'b2111111-1111-4111-8111-111111111111',
    revision: 1,
    capturedAt: bootstrapAt,
    complete: true,
    writerSetComplete: true,
    writers: [{ id: 'backup-rehearsal-worker', status: 'stopped', activeKeyId: backupKeyId, observedAt: bootstrapAt }],
    artifacts: [],
  };
  const catalog = createBackupArtifactCatalogAdapter({
    async readSnapshot() { return structuredClone(catalogSnapshot); },
    async compareAndSwapSnapshot(expectedRevision, next) {
      if (catalogSnapshot.revision !== expectedRevision) return false;
      catalogSnapshot = structuredClone(next);
      return true;
    },
  });
  const storage = createBackupArtifactStorageAdapter({
    async read({ artifactId: requestedId }) {
      if (requestedId !== artifactId || !objectMetadata) return null;
      return { body: await readFile(databaseArchive), metadata: structuredClone(objectMetadata), version: objectVersion };
    },
    async putIfAbsent({ artifactId: requestedId, body, metadata }) {
      if (requestedId !== artifactId || objectMetadata) return false;
      await writeFile(databaseArchive, body, { flag: 'wx', mode: 0o600 });
      objectMetadata = structuredClone(metadata);
      objectVersion = 'rehearsal-object-v1';
      return true;
    },
    async removeIfUnchanged({ artifactId: requestedId, objectVersion: requestedVersion, sha256 }) {
      if (requestedId !== artifactId || !objectMetadata || objectVersion !== requestedVersion || objectMetadata.sha256 !== sha256) {
        return { deleted: false, objectVersion: objectVersion ?? requestedVersion, sha256: objectMetadata?.sha256 ?? sha256 };
      }
      await rm(databaseArchive, { force: true });
      objectMetadata = null;
      return { deleted: true, objectVersion: requestedVersion, sha256 };
    },
    async inspectVersion({ artifactId: requestedId, objectVersion: requestedVersion }) {
      if (requestedId !== artifactId || !objectMetadata || objectVersion !== requestedVersion) return { status: 'absent' };
      return { status: 'present', objectVersion, sha256: objectMetadata.sha256 };
    },
  });
  return Object.freeze({ artifactId, catalog, storage, readSnapshot: () => structuredClone(catalogSnapshot) });
}

async function reviewCanonicalRehearsalDatabase(pool) {
  const ledger = await inspectAdministrativeLedger({ pool, schema: 'tenant' });
  assert.equal(ledger.status, 'review_required');
  assert.equal(ledger.ledgerState, 'current');
  assert.equal(ledger.counts.pending, 0);
  assert.equal(ledger.counts.issues, 0);
  const roles = await inspectAdministrativeRoles({ pool });
  assert.equal(roles.status, 'review_required');
  assert.equal(roles.roles.length, 21);
  assert.ok(roles.roles.every(role => role.present && role.markerState === 'matches_runner_recipe' && role.migrationState === 'matches_pinned_source'));
  // Inspection remains informational. The canonical no-op additionally runs
  // the applied-role profile preflight; it is not a READ ONLY operation.
  const noop = await prepareAdministrativeSchema({ pool, schema: 'tenant' });
  assert.deepEqual(noop, { appliedCount: 0, backfilledCount: 0, migrationCount: ledger.counts.source });
  return { migrations: ledger.counts.source, ledgerCurrent: true, reviewedRoles: roles.roles.length, matchingMarkers: roles.roles.length, noopApplied: 0, noopBackfilled: 0 };
}

async function createSyntheticSource() {
  await admin.query(`CREATE DATABASE ${quotedIdentifier(sourceName)}`);
  sourceCreated = true;
  const databaseUrl = new URL(adminUrl);
  databaseUrl.pathname = `/${sourceName}`;
  const database = new Client({ connectionString: databaseUrl.href, application_name: 'ocs-backup-rehearsal-fixtures' });
  const preparationPool = new pg.Pool({ connectionString: databaseUrl.href, max: 1 });
  let preparation;
  try {
    preparation = await prepareAdministrativeSchema({ pool: preparationPool, schema: 'tenant' });
    assert.equal(preparation.appliedCount, preparation.migrationCount);
    assert.equal(preparation.backfilledCount, 0);
    canonicalSourceEvidence = { ...await reviewCanonicalRehearsalDatabase(preparationPool), appliedMigrations: preparation.appliedCount };
  } finally { await preparationPool.end(); }
  try {
    await database.connect();
    await database.query(await readFile(path.join(root, 'server/db/seed.sql'), 'utf8'));
    await database.query(`INSERT INTO clients (id, agency_id, display_name, email, phone, status, created_by)
      VALUES ($1, '11111111-1111-4111-8111-111111111111', 'Synthetic Deleted Client · restore drill',
        'deleted-restore-fixture@example.invalid', NULL, 'deleted', '81111111-1111-4111-8111-111111111111')`, [deletedFixtureId]);
    await database.query(`INSERT INTO tasks(id,agency_id,client_id,title,assignee_membership_id,priority,status,created_by)
      VALUES($1,$2,$3,'Synthetic Task origin restore fixture','71111111-1111-4111-8111-aaaaaaaaaaaa','normal','open','81111111-1111-4111-8111-111111111111')`,[taskOriginFixtureId,taskOriginAgencyId,taskOriginClientId]);
    for(const [i,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO claim_update_write_intents(id,agency_id,actor_id,owner_membership_id,key_hash,claim_id,client_id,expected_version,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[`d2167000-1111-4111-8111-11111111111${i}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',String(i+1).repeat(64),'d2167000-2222-4222-8222-222222222222','d2167000-3333-4333-8333-333333333333',3,state,state==='committed'?'a'.repeat(64):null]);
    for(const [i,[kind,reopen]]of [['assign',false],['transition',false],['transition',true]].entries())for(const[n,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO claim_command_write_intents(id,agency_id,actor_id,owner_membership_id,kind,key_hash,claim_id,client_id,expected_version,requires_reopen,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[`d2164000-1111-4111-8111-1111111111${i}${n}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',kind,String(i*2+n+1).repeat(64),'d2164000-2222-4222-8222-222222222222','d2164000-3333-4333-8333-333333333333',i+1,reopen,state,state==='committed'?'a'.repeat(64):null]);
    for(const [i,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO membership_label_restore_intents(id,agency_id,actor_id,owner_membership_id,key_hash,membership_id,expected_version,history_version,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[`d2162000-1111-4111-8111-11111111111${i}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',String(i+1).repeat(64),'d2162000-2222-4222-8222-222222222222',3,2,state,state==='committed'?'a'.repeat(64):null]);
    for(const [i,kind]of ['create','update','cancel'].entries())for(const [n,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO invitation_draft_write_intents(id,agency_id,actor_id,owner_membership_id,kind,key_hash,draft_id,expected_version,state,request_hash,record_id)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[`d2160000-1111-4111-8111-1111111111${i}${n}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',kind,String(i*2+n+1).repeat(64),kind==='create'?null:'d2160000-2222-4222-8222-222222222222',kind==='create'?null:i,state,state==='committed'?'a'.repeat(64):null,state==='committed'?'d2160000-2222-4222-8222-222222222222':null]);
    for(const [i,kind]of ['create','update','restore'].entries())for(const [n,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO adjuster_license_write_intents(id,agency_id,actor_id,owner_membership_id,kind,key_hash,membership_id,license_id,expected_version,history_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[`d2158000-1111-4111-8111-1111111111${i}${n}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',kind,String(i*2+n+1).repeat(64),'71111111-1111-4111-8111-aaaaaaaaaaaa',kind==='create'?null:'d2158000-2222-4222-8222-222222222222',kind==='create'?null:i,kind==='restore'?1:null,state,state==='committed'?'a'.repeat(64):null,state==='committed'?'d2158000-2222-4222-8222-222222222222':null]);
    for(const [n,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO membership_update_intents(id,agency_id,actor_id,owner_membership_id,key_hash,membership_id,expected_version,state,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[`d2156000-1111-4111-8111-11111111111${n+1}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',String(n+3).repeat(64),'71111111-1111-4111-8111-aaaaaaaaaaaa',n+1,state,state==='committed'?'b'.repeat(64):null]);
    for(const [n,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO client_update_intents(id,agency_id,actor_id,key_hash,client_id,expected_version,state,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[`d2149000-1111-4111-8111-11111111111${n+1}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',String(n+1).repeat(64),taskOriginClientId,n+1,state,state==='committed'?'a'.repeat(64):null]);
    await database.query(`INSERT INTO client_creation_receipts(agency_id,actor_id,key_hash,request_hash,client_id) SELECT agency_id,'81111111-1111-4111-8111-111111111111',repeat('8',64),repeat('9',64),id FROM clients WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO client_creation_cancellations(id,agency_id,actor_id,key_hash) VALUES('d1980000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',repeat('7',64))`,[taskOriginAgencyId]);
    await database.query("INSERT INTO claim_creation_cancellations(id,agency_id,actor_id,key_hash,client_id) VALUES('d2025000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-1111-111111111111',repeat('e',64),$2)",[taskOriginAgencyId,taskOriginClientId]);
    await database.query("INSERT INTO policy_source_upload_cancellations(id,agency_id,actor_id,key_hash,client_id) VALUES('f2035000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',repeat('5',64),$2)",[taskOriginAgencyId,taskOriginClientId]);
    await database.query("INSERT INTO policy_source_upload_receipts(agency_id,actor_id,key_hash,request_hash,client_id,document_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('3',64),repeat('4',64),$2,'f2034000-1111-4111-8111-111111111111')",[taskOriginAgencyId,taskOriginClientId]);
    await database.query("INSERT INTO policy_extraction_creation_cancellations(id,agency_id,actor_id,key_hash,client_id,document_id) VALUES('f2039000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',repeat('8',64),$2,'f2038000-1111-4111-8111-111111111111')",[taskOriginAgencyId,taskOriginClientId]);
    for(const[kind,index]of ['update','submit','review','apply'].map((kind,index)=>[kind,index]))for(const[state,n]of [['committed',1],['cancelled',2]]){
      const id=`f2046000-000${index+1}-4000-8000-00000000000${n}`,keyHash=(index*2+n).toString(16).repeat(64),refs=kind==='apply'&&state==='committed'?{client:{id:taskOriginClientId,created:false}}:{};
      await database.query('INSERT INTO policy_extraction_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,document_id,draft_id,expected_version,state,request_hash,applied_refs) VALUES($1,$2,$3,$4,$5,$6,$7,$8,2,$9,$10,$11::jsonb)',[id,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',kind,keyHash,taskOriginClientId,'f2038000-1111-4111-8111-111111111111','f2038000-2222-4222-8222-222222222222',state,state==='committed'?'a'.repeat(64):null,JSON.stringify(refs)]);
    }
    await database.query("INSERT INTO policy_extraction_creation_receipts(agency_id,actor_id,key_hash,request_hash,client_id,document_id,draft_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('6',64),repeat('7',64),$2,'f2038000-1111-4111-8111-111111111111','f2038000-2222-4222-8222-222222222222')",[taskOriginAgencyId,taskOriginClientId]);
    await database.query(`INSERT INTO claim_creation_receipts(agency_id,actor_id,key_hash,request_hash,client_id,claim_id) SELECT agency_id,'81111111-1111-4111-8111-111111111111',repeat('c',64),repeat('d',64),client_id,id FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query("INSERT INTO agency_support_tickets(id,agency_id,subject,created_by)VALUES('d2189000-1111-4111-8111-111111111111',$1,'Synthetic internal comment restore parent','81111111-1111-4111-8111-111111111111')",[taskOriginAgencyId]);
    await database.query("INSERT INTO agency_support_ticket_comments(id,agency_id,ticket_id,body,author_actor_id,author_membership_id)VALUES('d2189000-2222-4222-8222-222222222222',$1,'d2189000-1111-4111-8111-111111111111','Synthetic <script>restore comment</script>','81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111')",[taskOriginAgencyId]);
    for(const [i,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO support_comment_write_intents(id,agency_id,actor_id,owner_membership_id,key_hash,ticket_id,expected_version,state,record_id,request_hash)VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9)',[`d2189000-3333-4333-8333-33333333333${i}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',String(i+1).repeat(64),'d2189000-1111-4111-8111-111111111111',state,state==='committed'?'d2189000-2222-4222-8222-222222222222':null,state==='committed'?'a'.repeat(64):null]);
    for(const [i,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO support_update_write_intents(id,agency_id,actor_id,owner_membership_id,key_hash,ticket_id,expected_version,requires_assign,state,request_hash)VALUES($1,$2,$3,$4,$5,$6,3,$7,$8,$9)',[`d2186000-1111-4111-8111-11111111111${i}`,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111',String(i+1).repeat(64),'d2186000-2222-4222-8222-222222222222',i===0,state,state==='committed'?'a'.repeat(64):null]);
    await database.query("INSERT INTO support_ticket_creation_cancellations(id,agency_id,actor_id,key_hash,claim_id) VALUES('d2183000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',repeat('c',64),NULL)",[taskOriginAgencyId]);
    await database.query("INSERT INTO claim_document_metadata_creation_cancellations(id,agency_id,actor_id,key_hash,claim_id) VALUES('d2193000-3333-4333-8333-333333333333',$1,'81111111-1111-4111-8111-111111111111',repeat('c',64),'d2193000-1111-4111-8111-111111111111')",[taskOriginAgencyId]);
    await database.query("INSERT INTO claim_document_metadata_creation_receipts(agency_id,actor_id,key_hash,request_hash,claim_id,document_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('a',64),repeat('b',64),'d2192000-1111-4111-8111-111111111111','d2192000-2222-4222-8222-222222222222')",[taskOriginAgencyId]);
    await database.query("INSERT INTO support_ticket_creation_receipts(agency_id,actor_id,key_hash,request_hash,ticket_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('a',64),repeat('b',64),'d2182000-1111-4111-8111-111111111111')",[taskOriginAgencyId]);
    for(const operation of ['claim-export.create','claim-export-job.create'])await database.query("INSERT INTO claim_export_creation_receipts(agency_id,actor_id,operation,key_hash,request_hash,record_id) VALUES($1,'81111111-1111-4111-8111-111111111111',$2,repeat('e',64),repeat('f',64),'d2174000-1111-4111-8111-111111111111')",[taskOriginAgencyId,operation]);
    await database.query(`INSERT INTO task_creation_receipts(agency_id,actor_id,key_hash,request_hash,task_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('a',64),repeat('b',64),$2)`,[taskOriginAgencyId,taskOriginFixtureId]);
    await database.query(`INSERT INTO calendar_event_creation_receipts(agency_id,actor_id,key_hash,request_hash,event_id,claim_id) SELECT agency_id,'81111111-1111-4111-8111-111111111111',repeat('1',64),repeat('2',64),'d1961000-1111-4111-8111-111111111111',id FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO calendar_event_creation_cancellations(id,agency_id,actor_id,key_hash,claim_id) SELECT 'd1961000-1111-4111-8111-222222222222',agency_id,'81111111-1111-4111-8111-111111111111',repeat('3',64),id FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query("INSERT INTO calendar_event_creation_receipts(agency_id,actor_id,key_hash,request_hash,event_id,claim_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('4',64),repeat('5',64),'d2095000-1111-4111-8111-111111111111',NULL)",[taskOriginAgencyId]);
    await database.query("INSERT INTO calendar_event_creation_cancellations(id,agency_id,actor_id,key_hash,claim_id) VALUES('d2095000-1111-4111-8111-222222222222',$1,'81111111-1111-4111-8111-111111111111',repeat('6',64),NULL)",[taskOriginAgencyId]);
    for(const [i,kind]of ['update','cancel'].entries())for(const [n,state]of ['committed','cancelled'].entries()){
      const id=`d2097000-000${i+1}-4000-8000-00000000000${n+1}`,eventId=`d2097000-100${i+1}-4000-8000-00000000000${n+1}`,claim=n===0?null:(await database.query('SELECT id FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1',[taskOriginAgencyId])).rows[0].id;
      await database.query('INSERT INTO calendar_event_write_intents(id,agency_id,actor_id,kind,key_hash,event_id,claim_id,applied_claim_id,expected_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10,$11)',[id,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',kind,(i*2+n+1).toString(16).repeat(64),eventId,claim,state==='committed'?claim:null,state,state==='committed'?'a'.repeat(64):null,state==='committed'?eventId:null]);
    }
    for(const [i,entity]of ['property','policy'].entries()){
      await database.query(`INSERT INTO ${entity}_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,state,request_hash,record_id,property_id) VALUES($1,$2,'81111111-1111-4111-8111-111111111111','create',repeat('a',64),$3,'committed',repeat('b',64),$4,$5)`,[`f2016000-1111-4111-8111-11111111111${i}`,taskOriginAgencyId,taskOriginClientId,`f2016000-2222-4222-8222-22222222222${i}`,entity==='policy'?'f2016000-3333-4333-8333-333333333333':null]);
      await database.query(`INSERT INTO ${entity}_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,target_id,expected_version,state) VALUES($1,$2,'81111111-1111-4111-8111-111111111111','update',repeat('c',64),$3,$4,2,'cancelled')`,[`f2016000-4444-4444-8444-44444444444${i}`,taskOriginAgencyId,taskOriginClientId,`f2016000-5555-4555-8555-55555555555${i}`]);
    }
    await database.query(`INSERT INTO policyholder_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,state,request_hash,record_id) VALUES('f2022000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111','create',repeat('1',64),$2,'committed',repeat('2',64),'f2022000-2222-4222-8222-222222222222')`,[taskOriginAgencyId,taskOriginClientId]);
    await database.query(`INSERT INTO policyholder_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,target_id,expected_version,state) VALUES('f2022000-3333-4333-8333-333333333333',$1,'81111111-1111-4111-8111-111111111111','update',repeat('3',64),$2,'f2022000-4444-4444-8444-444444444444',1,'cancelled')`,[taskOriginAgencyId,taskOriginClientId]);
    await database.query(`INSERT INTO policyholder_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,target_id,expected_version,state,request_hash,record_id,result_version,result_updated_at) VALUES('f2022000-5555-4555-8555-555555555555',$1,'81111111-1111-4111-8111-111111111111','delete',repeat('4',64),$2,'f2022000-6666-4666-8666-666666666666',2,'committed',repeat('5',64),'f2022000-6666-4666-8666-666666666666',3,'2026-11-13T12:00:00.000Z')`,[taskOriginAgencyId,taskOriginClientId]);
    await database.query(`INSERT INTO mortgage_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,property_id,state,request_hash,record_id) VALUES('f2018000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111','create',repeat('d',64),$2,'f2018000-2222-4222-8222-222222222222','committed',repeat('e',64),'f2018000-3333-4333-8333-333333333333')`,[taskOriginAgencyId,taskOriginClientId]);
    await database.query(`INSERT INTO mortgage_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,property_id,target_id,expected_version,state) VALUES('f2018000-4444-4444-8444-444444444444',$1,'81111111-1111-4111-8111-111111111111','update',repeat('f',64),$2,'f2018000-5555-4555-8555-555555555555','f2018000-6666-4666-8666-666666666666',2,'cancelled')`,[taskOriginAgencyId,taskOriginClientId]);
    await database.query(`INSERT INTO claim_note_write_intents(id,agency_id,actor_id,kind,key_hash,claim_id,state,request_hash,record_id) SELECT 'f2070000-1111-4111-8111-111111111111',agency_id,'81111111-1111-4111-8111-111111111111','create',repeat('9',64),id,'committed',repeat('a',64),'f2070000-2222-4222-8222-222222222222' FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO claim_note_write_intents(id,agency_id,actor_id,kind,key_hash,claim_id,target_id,expected_version,state) SELECT 'f2070000-3333-4333-8333-333333333333',agency_id,'81111111-1111-4111-8111-111111111111','update',repeat('b',64),id,'f2070000-4444-4444-8444-444444444444',1,'cancelled' FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO portal_request_write_intents(id,agency_id,actor_id,kind,key_hash,claim_id,request_id,expected_version,state,request_hash,record_id) SELECT 'f2013000-1111-4111-8111-111111111111',agency_id,'81111111-1111-4111-8111-111111111111','update',repeat('4',64),id,'f2013000-2222-4222-8222-222222222222',2,'committed',repeat('5',64),'f2013000-2222-4222-8222-222222222222' FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO portal_request_write_intents(id,agency_id,actor_id,kind,key_hash,claim_id,request_id,expected_version,state) SELECT 'f2013000-3333-4333-8333-333333333333',agency_id,'81111111-1111-4111-8111-111111111111','schedule',repeat('6',64),id,'f2013000-4444-4444-8444-444444444444',3,'cancelled' FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO task_checklist_items(id,agency_id,task_id,title,is_required,created_by) VALUES('d1941000-1111-4111-8111-111111111111',$1,$2,'Synthetic checklist receipt restore fixture',true,'81111111-1111-4111-8111-111111111111')`,[taskOriginAgencyId,taskOriginFixtureId]);
    for(const [i,kind]of ['publish','rollback'].entries())for(const [j,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO workflow_activation_write_intents(id,agency_id,actor_id,kind,key_hash,target_id,expected_version,target_version,state,request_hash,workflow_id,workflow_version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',['f2088000-0000-4000-8000-00000000000'+(i*2+j),taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',kind,String(i*2+j+4).repeat(64),kind==='publish'?'f2088000-1111-4111-8111-111111111111':'f2088000-2222-4222-8222-222222222222',kind==='publish'?1:2,kind==='publish'?null:1,state,state==='committed'?'a'.repeat(64):null,state==='committed'?'f2088000-2222-4222-8222-222222222222':null,state==='committed'?3:null]);
    for(const [i,kind] of ['create','update'].entries())for(const [j,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO workflow_draft_write_intents(id,agency_id,actor_id,kind,key_hash,target_id,expected_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',['f2085000-0000-4000-8000-00000000000'+(i*2+j),taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',kind,String(i*2+j).repeat(64),kind==='update'?'f2085000-1111-4111-8111-111111111111':null,kind==='update'?2:null,state,state==='committed'?'a'.repeat(64):null,state==='committed'?(kind==='create'?'f2085000-2222-4222-8222-222222222222':'f2085000-1111-4111-8111-111111111111'):null]);
    for(const [i,claimVersion]of [null,3].entries())await database.query('INSERT INTO claim_template_artifact_cancellations(id,agency_id,actor_id,key_hash,claim_id,template_id,expected_template_version,expected_claim_version) VALUES($1,$2,$3,$4,$5,$6,2,$7)',['f2112000-0000-4000-8000-00000000000'+i,taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',String(i+2).repeat(64),'f2112000-1111-4111-8111-111111111111','f2112000-2222-4222-8222-222222222222',claimVersion]);
    for(const [i,claimVersion]of [null,3].entries())await database.query('INSERT INTO claim_template_artifact_receipts(agency_id,actor_id,key_hash,request_hash,claim_id,template_id,expected_template_version,expected_claim_version,document_id) VALUES($1,$2,$3,$4,$5,$6,2,$7,$8)',[taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',String(i).repeat(64),'a'.repeat(64),'f2111000-1111-4111-8111-111111111111','f2111000-2222-4222-8222-222222222222',claimVersion,'f2111000-3333-4333-8333-333333333333']);
    for(const [i,kind] of ['create','update'].entries())for(const [j,state]of ['committed','cancelled'].entries())await database.query('INSERT INTO document_template_draft_write_intents(id,agency_id,actor_id,kind,key_hash,target_id,expected_version,state,request_hash,record_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',['f2107000-0000-4000-8000-00000000000'+(i*2+j),taskOriginAgencyId,'81111111-1111-4111-8111-111111111111',kind,String(i*2+j).repeat(64),kind==='update'?'f2107000-1111-4111-8111-111111111111':null,kind==='update'?2:null,state,state==='committed'?'a'.repeat(64):null,state==='committed'?(kind==='create'?'f2107000-2222-4222-8222-222222222222':'f2107000-1111-4111-8111-111111111111'):null]);
    for(const [i,kind] of ['update','reopen','checklist-update'].entries())await database.query(`INSERT INTO task_write_intents(id,agency_id,actor_id,kind,key_hash,task_id,item_id,expected_version,state,request_hash,record_id) VALUES($1,$2,'81111111-1111-4111-8111-111111111111',$3,$4,$5,$6,$7,$8,$9,$10)`,['f2072000-0000-4000-8000-00000000000'+i,taskOriginAgencyId,kind,String(i).repeat(64),taskOriginFixtureId,i===2?'f2072000-2222-4222-8222-222222222222':null,i+1,i===2?'cancelled':'committed',i===2?null:'a'.repeat(64),i===2?null:taskOriginFixtureId]);
    await database.query(`INSERT INTO task_checklist_creation_receipts(agency_id,actor_id,key_hash,request_hash,task_id,item_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('d',64),repeat('e',64),$2,'d1941000-1111-4111-8111-111111111111')`,[taskOriginAgencyId,taskOriginFixtureId]);
    await database.query(`INSERT INTO task_checklist_creation_cancellations(id,agency_id,actor_id,key_hash,task_id) VALUES('d1942000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',repeat('f',64),$2)`,[taskOriginAgencyId,taskOriginFixtureId]);
    await database.query(`INSERT INTO task_creation_cancellations(id,agency_id,actor_id,client_id,key_hash) VALUES('f2020000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',$2,repeat('b',64))`,[taskOriginAgencyId,taskOriginClientId]);
    await database.query("INSERT INTO task_creation_cancellations(id,agency_id,actor_id,key_hash) VALUES('f2078000-1111-4111-8111-111111111111',$1,'81111111-1111-4111-8111-111111111111',$2)",[taskOriginAgencyId,'2078'.repeat(16)]);
    await database.query(`INSERT INTO task_creation_cancellations(id,agency_id,actor_id,claim_id,key_hash) SELECT 'd1937000-1111-4111-8111-111111111111',agency_id,'81111111-1111-4111-8111-111111111111',id,repeat('c',64) FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO approval_requests(id,agency_id,action_type,title,preview,created_by,source_task_id,source_task_version,client_id)
      VALUES($1,$2,'ai_proposal','Synthetic Task approval restore fixture','{"actionScope":"internalTask","automationDeduplicationKey":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}'::jsonb,'81111111-1111-4111-8111-111111111111',$3,1,$4)`,[taskApprovalFixtureId,taskOriginAgencyId,taskOriginFixtureId,taskOriginClientId]);
    await database.query(`INSERT INTO agency_automation_rules(id,agency_id,name,trigger,conditions,actions,status,created_by,updated_by)
      VALUES('a1865000-1111-4111-8111-111111111111',$1,'Synthetic Task scheduler restore fixture','task.created','[]'::jsonb,'[{"type":"create_task_draft","title":"Synthetic delayed review","priority":"normal","delayMinutes":5}]'::jsonb,'active','81111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111')`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO agency_automation_scheduled_actions(id,agency_id,rule_id,rule_version,event_id,event_type,event_data,action_index,action,created_by,deduplication_key,delay_minutes,available_at,expires_at,source_version,source_task_id,client_id)
      VALUES('b1865000-1111-4111-8111-111111111111',$1,'a1865000-1111-4111-8111-111111111111',1,'task-created:'||$2::text,'task.created',jsonb_build_object('taskId',$2::text,'parentType','client','clientId',$3::text,'status','open','priority','normal'),0,'{"type":"create_task_draft","title":"Synthetic delayed review","priority":"normal","delayMinutes":5}'::jsonb,'81111111-1111-4111-8111-111111111111',repeat('e',64),5,now()+interval '5 minutes',now()+interval '30 days 5 minutes',1,$2::uuid,$3::uuid)`,[taskOriginAgencyId,taskOriginFixtureId,taskOriginClientId]);
    await database.query(`INSERT INTO tasks(id,agency_id,claim_id,title,assignee_membership_id,priority,status,created_by)
      SELECT 'd1876000-1111-4111-8111-111111111111',agency_id,id,'Synthetic Claim Task restore','71111111-1111-4111-8111-aaaaaaaaaaaa','normal','open','81111111-1111-4111-8111-111111111111'
      FROM claims WHERE agency_id=$1 ORDER BY id LIMIT 1`,[taskOriginAgencyId]);
    await database.query(`INSERT INTO approval_requests(id,agency_id,claim_id,action_type,title,preview,created_by,source_task_id,source_task_version)
      SELECT 'a1876000-1111-4111-8111-111111111111',agency_id,claim_id,'ai_proposal','Synthetic Claim approval restore',jsonb_build_object('actionScope','internalTask','automationDeduplicationKey',repeat('1',64)),created_by,id,version
      FROM tasks WHERE id='d1876000-1111-4111-8111-111111111111'`);
    await database.query(`INSERT INTO agency_automation_scheduled_actions(id,agency_id,rule_id,rule_version,event_id,event_type,event_data,action_index,action,created_by,deduplication_key,delay_minutes,available_at,expires_at,source_version)
      SELECT 'b1878000-1111-4111-8111-111111111111',agency_id,'a1865000-1111-4111-8111-111111111111',1,'task-created:'||id::text,'task.created',jsonb_build_object('taskId',id::text,'claimId',claim_id::text,'priority',priority,'status',status),0,'{"type":"create_task_draft","title":"Synthetic delayed review","priority":"normal","delayMinutes":5}'::jsonb,created_by,repeat('2',64),5,now()+interval '5 minutes',now()+interval '30 days 5 minutes',version
      FROM tasks WHERE id='d1876000-1111-4111-8111-111111111111'`);
    await database.query('UPDATE tasks SET version=2 WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,taskOriginFixtureId]);
    await database.query("UPDATE approval_requests SET status='cancelled',version=2 WHERE agency_id=$1 AND id=$2",[taskOriginAgencyId,taskApprovalFixtureId]);
    await database.query(`INSERT INTO approval_requests(id,agency_id,action_type,title,preview,created_by,source_task_id,source_task_version,client_id,replaces_approval_id)
      VALUES('a1868000-1111-4111-8111-111111111111',$1,'ai_proposal','Synthetic replacement restore fixture','{"actionScope":"internalTask","automationDeduplicationKey":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}'::jsonb,'81111111-1111-4111-8111-111111111111',$2,2,$3,$4)`,[taskOriginAgencyId,taskOriginFixtureId,taskOriginClientId,taskApprovalFixtureId]);
    await database.query('INSERT INTO contact_challenge_key_registry(key_id,key_commitment) VALUES($1,$2)',[keyRegistryFixtureId,keyRegistryFixtureCommitment]);
    await database.query(`INSERT INTO contact_challenge_key_registry_events(key_id,event_type,operator_id,reason_code,provider_kind)
      VALUES($1,'key_registered',$2,'initial_setup','local-environment'),($1,'key_id_reuse_rejected',$2,'planned_rotation','local-environment')`,[keyRegistryFixtureId,keyRegistryFixtureOperatorId]);
    await database.query(`INSERT INTO contact_challenge_key_registration_requests(id,requester_id,key_ids,key_commitments,reason_code)
      VALUES($1,$2,ARRAY[$3]::text[],ARRAY[$4]::bytea[],'initial_setup')`,[keyRequestFixtureId,keyRegistryFixtureOperatorId,keyRegistryFixtureId,keyRegistryFixtureCommitment]);
    await database.query(`INSERT INTO contact_challenge_key_registration_idempotency(requester_id,key_hash,request_hash,request_id)
      VALUES($1,$2,$3,$4)`,[keyRegistryFixtureOperatorId,createHash('sha256').update('rehearsal-idempotency').digest(),createHash('sha256').update('rehearsal-request').digest(),keyRequestFixtureId]);
    await database.query(`INSERT INTO contact_challenge_key_registration_events(request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
      VALUES($1,$2,'requested',NULL,'requested',1)`,[keyRequestFixtureId,keyRegistryFixtureOperatorId]);
    // Personal Client preferences and spent nonces are sensitive configuration,
    // not Client rows. Preserve both active data and erased tombstones/fences.
    await database.query(`INSERT INTO staff_client_views(agency_id,id,owner_membership_id,owner_actor_id,name,configuration,creation_key_hash,creation_request_hash)
      VALUES('11111111-1111-4111-8111-111111111111','c1973000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','Synthetic Client view restore fixture','{"schemaVersion":2,"q":"Synthetic","status":"all","sort":"name_asc","columns":["displayName","custom:restore_note"]}'::jsonb,repeat('a',64),repeat('c',64)),
      ('11111111-1111-4111-8111-111111111111','c1973000-1111-4111-8111-111111111112','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','Synthetic erased Client view','{"schemaVersion":1,"q":"Synthetic erased","status":"archived","sort":"newest","columns":["status"]}'::jsonb,repeat('d',64),repeat('e',64))`);
    await database.query(`UPDATE staff_client_views SET status='deleted',name=NULL,configuration=NULL,version=version+1 WHERE id='c1973000-1111-4111-8111-111111111112'`);
    await database.query(`INSERT INTO staff_client_view_creation_cancellations(id,agency_id,owner_membership_id,owner_actor_id,key_hash)
      VALUES('c1973000-1111-4111-8111-111111111113','11111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111',repeat('b',64))`);
    await database.query(`INSERT INTO staff_claim_views(agency_id,id,owner_membership_id,owner_actor_id,name,configuration,creation_key_hash,creation_request_hash)
      VALUES('11111111-1111-4111-8111-111111111111','c1984000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','Synthetic Claim view restore fixture','{"schemaVersion":2,"q":"Synthetic","status":"closed","sort":"updated_desc","clientId":null,"columns":["claimNumber","custom:restore_note"]}'::jsonb,repeat('f',64),repeat('c',64))`);
    // Explicit published configuration remains separate from private preferences.
    await database.query(`INSERT INTO staff_shared_views(agency_id,id,owner_membership_id,owner_actor_id,entity_type,name,configuration,creation_key_hash,creation_request_hash)
      VALUES('11111111-1111-4111-8111-111111111111','c1986000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','claim','Synthetic shared restore configuration','{"schemaVersion":2,"q":"Synthetic","status":"","sort":"updated_desc","clientId":null,"columns":["claimNumber","custom:restore_note"]}',repeat('8',64),repeat('9',64)),
      ('11111111-1111-4111-8111-111111111111','c1986000-1111-4111-8111-111111111112','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','client','Synthetic erased shared configuration','{"schemaVersion":1,"q":"Synthetic","status":"all","sort":"name_asc","columns":["displayName"]}',repeat('7',64),repeat('9',64))`);
    await database.query(`INSERT INTO staff_shared_view_grants(agency_id,id,view_id,owner_membership_id,owner_actor_id,entity_type,recipient_membership_id,recipient_actor_id,creation_key_hash,creation_request_hash)
      VALUES('11111111-1111-4111-8111-111111111111','c1986000-1111-4111-8111-111111111113','c1986000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','claim','71111111-1111-4111-8111-aaaaaaaaaaaa','81111111-1111-4111-8111-aaaaaaaaaaaa',repeat('6',64),repeat('5',64)),
      ('11111111-1111-4111-8111-111111111111','c1986000-1111-4111-8111-111111111114','c1986000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','claim','71111111-1111-4111-8111-111111111112','81111111-1111-4111-8111-111111111112',repeat('4',64),repeat('5',64))`);
    await database.query(`UPDATE staff_shared_view_grants SET status='revoked',version=version+1 WHERE id='c1986000-1111-4111-8111-111111111114'`);
    await database.query(`INSERT INTO staff_shared_view_grant_creation_intents(id,agency_id,view_id,owner_membership_id,owner_actor_id,entity_type,key_hash,state,grant_id,request_hash) VALUES('c1989000-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','c1986000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','claim',repeat('6',64),'created','c1986000-1111-4111-8111-111111111113',repeat('5',64)),('c1989000-1111-4111-8111-111111111112','11111111-1111-4111-8111-111111111111','c1986000-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','claim',repeat('a',64),'cancelled',NULL,NULL)`);
    await database.query(`UPDATE staff_shared_views SET status='deleted',name=NULL,configuration=NULL,version=version+1 WHERE id='c1986000-1111-4111-8111-111111111112'`);
    await database.query(`INSERT INTO staff_shared_view_creation_cancellations(id,agency_id,owner_membership_id,owner_actor_id,entity_type,key_hash) VALUES('c1988000-1111-4111-8111-111111111111','11111111-1111-4111-8111-111111111111','71111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111','client',repeat('a',64))`);
    await database.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,'11111111-1111-4111-8111-111111111111','Synthetic source restore fixture','estimate','Synthetic {{claim.number}}','81111111-1111-4111-8111-111111111111','81111111-1111-4111-8111-111111111111')",[templateSourceDraftId]);
    const assetUrl=new URL(appUrl);assetUrl.pathname=`/${sourceName}`;
    const assetPool=new pg.Pool({connectionString:assetUrl.href,max:1});
    try{const assets=createTemplateSourceAssetRepository({pool:assetPool,privateStorageAdapter:createLocalPrivateStorageAdapter({root:storageSource})});templateSourceRestoreFixture=await assets.register(demoActors['admin-a'],{draftId:templateSourceDraftId,templateVersion:1,key:templateSourceCreationKey,bytes:templateSourceFixtureBytes});templateSourceCancellationFixture={draftId:templateSourceDraftId,templateVersion:1,key:'f2125111-1111-4111-8111-222222222222',sha256:createHash('sha256').update(templateSourceFixtureBytes).digest('hex'),byteSize:templateSourceFixtureBytes.length};assert.deepEqual(await assets.cancelCreation(demoActors['admin-a'],templateSourceCancellationFixture),{state:'cancelled',asset:null});}finally{await assetPool.end()}
    // Synthetic rejected AV decision exercises durable evidence, not a real scan.
    await database.query("INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,session_user,'00000000-0000-4000-8000-000000000018')",[taskOriginAgencyId]);
    await database.query('BEGIN');
    try{
      await database.query('SET LOCAL ROLE ocs_scanner');
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id','00000000-0000-4000-8000-000000000018',true)",[taskOriginAgencyId]);
      const lease=(await database.query('SELECT * FROM app_lease_template_source_scan($1,$2,30)',[taskOriginAgencyId,templateSourceRestoreFixture.id])).rows[0];
      assert.equal((await database.query("SELECT * FROM app_finish_template_source_scan($1,$2,$3,$4,$5,'rejected')",[taskOriginAgencyId,lease.asset_id,lease.lease_token,lease.source_version,lease.content_sha256])).rows[0].status,'rejected');
      await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    // A second synthetic source has a real AcroForm profile. AV clean is a
    // synthetic fixture decision; profile inspection below uses the actual thread.
    const profilePdf=await PDFDocument.create(),profilePage=profilePdf.addPage([612,792]),profileFont=await profilePdf.embedFont(StandardFonts.Helvetica),profileForm=profilePdf.getForm();
    const profileField=profileForm.createTextField('Synthetic Reference');profileField.addToPage(profilePage,{x:54,y:640,width:480,height:30,font:profileFont,borderWidth:1});profileField.setFontSize(12);profileField.setMaxLength(40);profileField.enableRequired();profileForm.updateFieldAppearances(profileFont);
    templateSourceProfileRestoreBytes=await profilePdf.save({useObjectStreams:false});
    const profileAssetPool=new pg.Pool({connectionString:assetUrl.href,max:1});
    try{templateSourceProfileRestoreFixture=await createTemplateSourceAssetRepository({pool:profileAssetPool,privateStorageAdapter:createLocalPrivateStorageAdapter({root:storageSource})}).register(demoActors['admin-a'],{draftId:templateSourceDraftId,templateVersion:1,key:templateSourceProfileCreationKey,bytes:templateSourceProfileRestoreBytes});}finally{await profileAssetPool.end();}
    await database.query('BEGIN');
    try{
      await database.query('SET LOCAL ROLE ocs_scanner');await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id','00000000-0000-4000-8000-000000000018',true)",[taskOriginAgencyId]);
      const lease=(await database.query('SELECT * FROM app_lease_template_source_scan($1,$2,30)',[taskOriginAgencyId,templateSourceProfileRestoreFixture.id])).rows[0];
      assert.equal((await database.query("SELECT * FROM app_finish_template_source_scan($1,$2,$3,$4,$5,'clean')",[taskOriginAgencyId,lease.asset_id,lease.lease_token,lease.source_version,lease.content_sha256])).rows[0].status,'clean');await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    const profileAdminUrl=new URL(adminUrl);profileAdminUrl.pathname=`/${sourceName}`;
    const profileWorkerPool=new pg.Pool({connectionString:profileAdminUrl.href,max:1});
    try{
      const scopedPool={async connect(){const db=await profileWorkerPool.connect();try{await db.query('SET ROLE ocs_scanner');return db;}catch(error){db.release(true);throw error;}}};
      const profileWorker=createTemplateSourceProfileWorker({pool:scopedPool,agencyId:taskOriginAgencyId,assetId:templateSourceProfileRestoreFixture.id,privateStorageAdapter:createLocalPrivateStorageAdapter({root:storageSource})});
      assert.deepEqual(await profileWorker.processOne(),{status:'accepted'});
    }finally{await profileWorkerPool.end();}
    const bindingPool=new pg.Pool({connectionString:assetUrl.href,max:1});
    try{
      const adapter=createLocalPrivateStorageAdapter({root:storageSource}),assets=createTemplateSourceAssetRepository({pool:bindingPool,privateStorageAdapter:adapter}),bindings=createTemplateSourceBindingRepository({pool:bindingPool,privateStorageAdapter:adapter});
      const source=templateSourceProfileRestoreFixture;
      const review=await assets.readInventory(demoActors['admin-a'],{draftId:source.draftId,templateVersion:1,assetId:source.id,sourceTemplateVersion:1,sourceVersion:source.version,sha256:source.sha256,rendererProfile:source.rendererProfile,inspectorVersion:'acroform-inspector-v1'});
      templateBindingRestoreFixture=await bindings.bind(demoActors['admin-a'],{key:templateBindingCreationKey,reference:review.reference,mappings:[{pdfField:'Synthetic Reference',sourceField:'claim.number'}]});
      assert.equal(templateBindingRestoreFixture.state,'committed');assert.equal(templateBindingRestoreFixture.binding.templateVersion,2);
      assert.deepEqual(await bindings.cancel(demoActors['admin-a'],{key:templateBindingCancelKey,draftId:source.draftId,templateVersion:2}),{state:'cancelled'});
      const claim=(await database.query('SELECT id,version FROM claims WHERE agency_id=$1 AND client_id=$2 ORDER BY id LIMIT 1',[taskOriginAgencyId,taskOriginClientId])).rows[0];assert(claim);
      const app=await buildApp({pool:bindingPool,resolveActor:()=>demoActors['admin-a'],privateStorageAdapter:adapter,globalRateLimitMax:10000});
      try{
        const binding=templateBindingRestoreFixture.binding,url=`/v1/claims/${claim.id}/document-template-artifacts/${templateSourceDraftId}`,input={claimVersion:claim.version,sourceBindingId:binding.id,sourceBindingSha256:binding.bindingSha256};
        const reviewed=await app.inject({method:'POST',url:url+'/source-review',headers:{'if-match':'"2"'},payload:input});assert.equal(reviewed.statusCode,200);const review=reviewed.json();
        const generated=await app.inject({method:'POST',url,headers:{'if-match':'"2"','idempotency-key':'f2122111-1111-4111-8111-222222222222'},payload:{...input,sourceReviewSha256:review.sourceReviewSha256}});assert.equal(generated.statusCode,201);
        templateClaimArtifactRestoreFixture={document:generated.json(),review};
      }finally{await app.close();}

    }finally{await bindingPool.end();}
    const versionStorage=createLocalPrivateStorageAdapter({root:storageSource});
    const versionKeys=documentVersionRestoreBytes.map(bytes=>taskOriginAgencyId+'/'+documentVersionRestoreId+'/'+createHash('sha256').update(bytes).digest('hex')+'.quarantine');
    for(let i=0;i<versionKeys.length;i++)await versionStorage.write({storageKey:versionKeys[i],bytes:documentVersionRestoreBytes[i]});
    await database.query("INSERT INTO documents(id,agency_id,claim_id,document_type,file_name,media_type,byte_size,classification,scan_status,status,visibility,storage_key,content_sha256,created_by)VALUES($1,$2,'61111111-1111-4111-8111-111111111111','other','T2199 immutable artifacts.pdf','application/pdf',$3,'internal','pending','quarantined','internal',$4,$5,'81111111-1111-4111-8111-111111111111')",[documentVersionRestoreId,taskOriginAgencyId,documentVersionRestoreBytes[0].length,versionKeys[0],createHash('sha256').update(documentVersionRestoreBytes[0]).digest('hex')]);
    async function scanRestoreVersion(){
    await database.query('BEGIN');
    try{
      await database.query('SET LOCAL ROLE ocs_scanner');
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id','00000000-0000-4000-8000-000000000018',true)",[taskOriginAgencyId]);
      const lease=(await database.query('SELECT * FROM app_lease_document_scan_job($1,$2,360)',[taskOriginAgencyId,documentVersionRestoreId])).rows[0];assert(lease);
      assert.equal((await database.query("SELECT * FROM app_finish_document_scan_fenced($1,$2,$3,$4,'clean','synthetic_restore_fixture')",[taskOriginAgencyId,documentVersionRestoreId,lease.lease_token,lease.content_sha256])).rows[0].status,'clean');
      await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    }
    await scanRestoreVersion();
    await database.query("UPDATE documents SET storage_key=$3,content_sha256=$4,byte_size=$5,status='quarantined',scan_status='pending',content_version=content_version+1 WHERE agency_id=$1 AND id=$2",[taskOriginAgencyId,documentVersionRestoreId,versionKeys[1],createHash('sha256').update(documentVersionRestoreBytes[1]).digest('hex'),documentVersionRestoreBytes[1].length]);
    documentVersionRestoreRows=(await database.query('SELECT * FROM document_versions WHERE agency_id=$1 AND document_id=$2 ORDER BY blob_ordinal',[taskOriginAgencyId,documentVersionRestoreId])).rows;
    assert.deepEqual(documentVersionRestoreRows.map(v=>v.blob_ordinal),[1,2]);
    await scanRestoreVersion();
    await database.query("INSERT INTO document_version_receive_receipts(agency_id,actor_id,key_hash,request_hash,document_id,artifact_id)VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('d',64),repeat('e',64),$2,$3)",[taskOriginAgencyId,documentVersionRestoreId,documentVersionRestoreRows[1].id]);
    documentVersionScanRestoreRows=(await database.query('SELECT * FROM document_version_scan_results WHERE agency_id=$1 AND document_id=$2 ORDER BY observed_at',[taskOriginAgencyId,documentVersionRestoreId])).rows;
    documentVersionReceiveRestoreRows=(await database.query('SELECT * FROM document_version_receive_receipts WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId])).rows;
    assert.deepEqual(documentVersionScanRestoreRows.map(v=>v.artifact_id),documentVersionRestoreRows.map(v=>v.id));
    const intentPool=new pg.Pool({connectionString:assetUrl.href,max:1}),intentApp=await buildApp({pool:intentPool,resolveActor:()=>demoActors['admin-a'],privateStorageAdapter:versionStorage,globalRateLimitMax:10000});
    try{
      const target='/v1/claims/61111111-1111-4111-8111-111111111111/documents/'+documentVersionRestoreId+'/version-creation-intent',headers={'idempotency-key':'f2205111-1111-4111-8111-222222222222'};
      const unknown=await intentApp.inject({method:'GET',url:target,headers});assert.equal(unknown.statusCode,200,unknown.body);assert.equal(unknown.json().state,'unknown');
      const fence=await intentApp.inject({method:'POST',url:target+'/cancel',headers,payload:{}});assert.equal(fence.statusCode,200,fence.body);assert.deepEqual(fence.json(),{claimId:'61111111-1111-4111-8111-111111111111',documentId:documentVersionRestoreId,state:'cancelled',artifactId:null});
      const late=await intentApp.inject({method:'POST',url:target.replace('/version-creation-intent','/versions'),headers:{...headers,'if-match':'"3-1"','content-type':'application/octet-stream','x-ocs-file-media-type':'application/pdf'},payload:Buffer.from('%PDF-1.4 T2205 cancelled restore fixture')});assert.equal(late.statusCode,409,late.body);
    }finally{await intentApp.close();await intentPool.end();}
    documentVersionCancellationRestoreRows=(await database.query('SELECT * FROM document_version_creation_cancellations WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId])).rows;assert.equal(documentVersionCancellationRestoreRows.length,1);


    await database.query('BEGIN');
    try{
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id','81111111-1111-4111-8111-111111111111',true)",[taskOriginAgencyId]);
      for(const state of ['archived','available_internal','archived','available_internal'])await database.query('UPDATE documents SET status=$3,content_version=content_version+1,updated_at=clock_timestamp() WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,documentVersionRestoreId,state]);
      await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    documentArchiveRestoreRows=(await database.query('SELECT * FROM document_archive_observations WHERE agency_id=$1 AND document_id=$2 ORDER BY ordinal',[taskOriginAgencyId,documentVersionRestoreId])).rows;
    assert.deepEqual(documentArchiveRestoreRows.map(row=>row.kind),['archive_entered','archive_left','archive_entered','archive_left']);
    // Synthetic persistence fixture only: versions below are labelled observations, not provider conformance or approval.
    await database.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    try {
      const actor='00000000-0000-4000-8000-000000000019',role=(await database.query('SELECT session_user AS role')).rows[0].role;
      const existed=(await database.query('SELECT 1 FROM auth_principals WHERE id=$1',[actor])).rowCount>0;
      await database.query("INSERT INTO auth_principals(id,status)VALUES($1,'active')ON CONFLICT(id)DO NOTHING",[actor]);
      assert.equal((await database.query('SELECT 1 FROM document_blob_retention_worker_identities WHERE agency_id=$1 AND db_role=$2',[taskOriginAgencyId,role])).rowCount,0);
      await database.query('INSERT INTO document_blob_retention_worker_identities(agency_id,db_role,worker_actor_id)VALUES($1,$2,$3)',[taskOriginAgencyId,role,actor]);
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,actor]);
      await database.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
      const inventory=(await database.query('SELECT app_read_document_family_retention_inventory($1,$2,10000) AS inventory',[taskOriginAgencyId,documentVersionRestoreId])).rows[0].inventory;
      const body={kind:'ocs-document-family-retention-proposal-v1',private:true,executionAllowed:false,agencyId:taskOriginAgencyId,documentId:documentVersionRestoreId,
        storageResourceId:'objects:synthetic-rehearsal-t2215',status:'inspected',reason:null,inventoryFingerprint:familySnapshot(inventory).fingerprint,inventory,knownObjectCount:inventory.objects.length,
        objects:inventory.objects.map(o=>({storageKey:o.storageKey,objectVersion:'synthetic-rehearsal-'+o.contentSha256,contentSha256:o.contentSha256,byteSize:o.byteSize,artifactIds:o.artifactIds})),
        retentionStartApproved:false,durableAuthorization:false,objectVersionsAreObservations:true,reviewRequirements:['retention_start_approval','metadata_lineage_disposition','durable_authorization_and_receipts','document_not_archived']};
      body.reviewRequirements=['retention_start_approval','metadata_lineage_disposition','durable_authorization_and_receipts'];
      if(inventory.policy?.approved!==true)body.reviewRequirements.push('policy_unapproved');
      if((inventory.activeHolds?.document_blob??0)>0||(inventory.activeHolds?.document_metadata??0)>0)body.reviewRequirements.push('active_document_holds');
      if(inventory.objects.some(o=>o.foreignCurrentDocumentCount+o.foreignVersionObservationCount+o.foreignExportCount>0))body.reviewRequirements.push('foreign_references');
      if(inventory.status!=='archived')body.reviewRequirements.push('document_not_archived');
      if(inventory.visibility!=='internal')body.reviewRequirements.push('document_shared');
      const proposal={...body,proposalFingerprint:familySnapshot(body).fingerprint};
      familyProposalRestoreEvidence=(await database.query('SELECT app_record_document_family_proposal($1,$2,$3,$4::jsonb) AS evidence',[taskOriginAgencyId,documentVersionRestoreId,familyProposalRestoreId,JSON.stringify(proposal)])).rows[0].evidence;
      assert.equal(familyProposalRestoreEvidence.inventoryCurrent,true);
      await database.query('RESET ROLE');
      await database.query('DELETE FROM document_blob_retention_worker_identities WHERE agency_id=$1 AND db_role=$2',[taskOriginAgencyId,role]);
      if(!existed)await database.query('DELETE FROM auth_principals WHERE id=$1',[actor]);
      await database.query('COMMIT');
    } catch(error) { await database.query('ROLLBACK');throw error; }
    familyProposalRestoreRows=(await database.query('SELECT * FROM document_family_proposal_evidence WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,familyProposalRestoreId])).rows;
    assert.equal(familyProposalRestoreRows.length,1);
    await database.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    try {
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,demoActors['admin-a'].id]);
      await database.query('SET LOCAL ROLE ocs_app');
      const request=(await database.query('SELECT app_request_document_family_review($1,$2,$3,$4,$5,$6) AS review',[taskOriginAgencyId,documentVersionRestoreId,familyProposalRestoreId,familyReviewRequestId,demoActors['admin-a'].membershipId,familyProposalRestoreEvidence.proposal.proposalFingerprint])).rows[0].review;
      assert.equal(request.state,'requested');assert.equal(request.effectAuthorization,false);
      await database.query("SELECT set_config('ocs.actor_id',$1,true)",[demoActors['admin-reviewer-demo'].id]);
      familyReviewRestoreProjection=(await database.query('SELECT app_decide_document_family_review($1,$2,$3,$4,$5,$6) AS review',[taskOriginAgencyId,documentVersionRestoreId,familyReviewRequestId,familyReviewDecisionId,demoActors['admin-reviewer-demo'].membershipId,'accepted_for_planning'])).rows[0].review;
      assert.equal(familyReviewRestoreProjection.state,'accepted_for_planning');assert.equal(familyReviewRestoreProjection.executionAllowed,false);assert.equal(familyReviewRestoreProjection.effectAuthorization,false);
      await database.query('RESET ROLE');await database.query('COMMIT');
    } catch(error) { await database.query('ROLLBACK');throw error; }
    await database.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    try {
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,demoActors['admin-a'].id]);await database.query('SET LOCAL ROLE ocs_app');
      for(const [kind,commandId,requestId,member,actor,result]of [
        ['request',familyReviewCancelledRequestId,familyReviewCancelledRequestId,demoActors['admin-a'].membershipId,demoActors['admin-a'].id,null],
        ['decide',familyReviewCancelledDecisionId,familyReviewRequestId,demoActors['admin-reviewer-demo'].membershipId,demoActors['admin-reviewer-demo'].id,'rejected']
      ]){
        await database.query("SELECT set_config('ocs.actor_id',$1,true)",[actor]);
        const out=(await database.query('SELECT app_cancel_document_family_review_command($1,$2,$3,$4,$5,$6,$7,$8,$9) value',[taskOriginAgencyId,documentVersionRestoreId,requestId,commandId,member,kind,familyProposalRestoreId,familyProposalRestoreEvidence.proposal.proposalFingerprint,result])).rows[0].value;
        assert.equal(out.state,'cancelled');assert.equal(out.effectAuthorization,false);familyReviewCancelledOutcomes.push(out);
      }
      await database.query('RESET ROLE');await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    familyReviewCancellationRows=(await database.query('SELECT * FROM document_family_review_cancellations WHERE agency_id=$1 ORDER BY command_kind',[taskOriginAgencyId])).rows;assert.equal(familyReviewCancellationRows.length,2);
    familyReviewRequestRows=(await database.query('SELECT * FROM document_family_review_requests WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,familyReviewRequestId])).rows;
    familyReviewDecisionRows=(await database.query('SELECT * FROM document_family_review_decisions WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,familyReviewDecisionId])).rows;
    assert.equal(familyReviewRequestRows.length,1);assert.equal(familyReviewDecisionRows.length,1);

    await database.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    try {
      const actor='00000000-0000-4000-8000-000000000019',role=(await database.query('SELECT session_user AS role')).rows[0].role;
      const existed=(await database.query('SELECT 1 FROM auth_principals WHERE id=$1',[actor])).rowCount>0;
      await database.query("INSERT INTO auth_principals(id,status)VALUES($1,'active')ON CONFLICT(id)DO NOTHING",[actor]);
      await database.query("INSERT INTO document_blob_retention_worker_identities(agency_id,db_role,worker_actor_id,status)VALUES($1,$2,$3,'active')",[taskOriginAgencyId,role,actor]);
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,actor]);
      await database.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
      const context=(await database.query('SELECT app_document_family_disposition_context($1,$2,$3,$4)c',[taskOriginAgencyId,documentVersionRestoreId,familyProposalRestoreId,familyReviewRequestId])).rows[0].c;
      const plan=createDocumentFamilyDispositionPlan(context);
      familyDispositionRestoreRecord=(await database.query('SELECT app_record_document_family_disposition_plan($1,$2,$3,$4::jsonb)r',[taskOriginAgencyId,documentVersionRestoreId,familyDispositionRestoreId,JSON.stringify(plan)])).rows[0].r;
      assert.equal(familyDispositionRestoreRecord.planCurrent,true);assert.equal(plan.executionAllowed,false);assert.equal(plan.metadataErasureAllowed,false);
      await database.query('RESET ROLE');
      await database.query('DELETE FROM document_blob_retention_worker_identities WHERE agency_id=$1 AND db_role=$2',[taskOriginAgencyId,role]);
      if(!existed)await database.query('DELETE FROM auth_principals WHERE id=$1',[actor]);
      await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    familyDispositionRestoreRows=(await database.query('SELECT * FROM document_family_disposition_plans WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,familyDispositionRestoreId])).rows;assert.equal(familyDispositionRestoreRows.length,1);




    // Explicit synthetic policy governance, not a terminal approval or permission to erase metadata.
    await database.query("INSERT INTO agency_retention_policy_drafts(id,agency_id,data_class,retention_days,legal_basis,created_by,updated_by)VALUES($1,$2,'document_metadata',90,'T2226 synthetic restore policy only',$3,$3)",[metadataPolicyRestoreDraft,taskOriginAgencyId,demoActors['admin-a'].id]);
    await database.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    try{
      await database.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,demoActors['admin-reviewer-demo'].id]);await database.query('SET LOCAL ROLE ocs_app');
      const approved=(await database.query('SELECT * FROM app_approve_document_retention_policy($1,$2,1,$3)',[taskOriginAgencyId,metadataPolicyRestoreDraft,metadataPolicyRestoreApproval])).rows[0];assert.equal(approved.outcome,'approved');metadataPolicyRestoreSnapshot=approved.approval_data;assert.equal(metadataPolicyRestoreSnapshot.dataClass,'document_metadata');
      await database.query('COMMIT');
    }catch(error){await database.query('ROLLBACK');throw error;}
    metadataPolicyRestoreRows=(await database.query('SELECT * FROM agency_retention_policy_approvals WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,metadataPolicyRestoreApproval])).rows;assert.equal(metadataPolicyRestoreRows.length,1);
    metadataPolicyRestoreAuditRows=(await database.query("SELECT * FROM audit_events WHERE agency_id=$1 AND event_type='agency.retention_policy.approved' AND object_id=$2",[taskOriginAgencyId,metadataPolicyRestoreApproval])).rows;assert.equal(metadataPolicyRestoreAuditRows.length,1);assert.deepEqual(metadataPolicyRestoreAuditRows[0].changes,{});

    familyConsentRestoreFixture=await seedRestorableFamilyConsent(database);
    familyCheckpointRestoreFixture=await seedRestorableFamilyCheckpoint(database);
    customFieldIntentFixture=await seedRestorableCustomFieldIntents(database);
    backfillIntentFixture=await seedRestorableBackfillIntents(database,customFieldIntentFixture);
    automationRuleIntentFixture=await seedRestorableAutomationRuleIntents(database,customFieldIntentFixture);
    carrierIntentFixture=await seedRestorableCarrierIntents(database,customFieldIntentFixture);
    const partnerPool=new pg.Pool({connectionString:assetUrl.href,max:1});
    try{mitigationPartnerIntentFixture=await seedRestorableMitigationPartnerIntents(database,{pool:partnerPool,actor:demoActors['admin-a']});mitigationShareIntentFixture=await seedRestorableMitigationShareIntents(database,{pool:partnerPool,actor:demoActors['admin-a']});mitigationRequestIntentFixture=await seedRestorableMitigationRequestIntents(database,{pool:partnerPool,...mitigationShareIntentFixture});mitigationSessionFixture=await seedRestorableMitigationSessions(database,{pool:partnerPool,actor:demoActors['admin-a'],claimId:mitigationShareIntentFixture.claimId});mitigationRequestCreationFixture=await seedRestorableMitigationRequestCreations(database,{pool:partnerPool,sessionFixture:mitigationSessionFixture});mitigationRecoveryScopeFixture=await seedRestorableMitigationRecoveryScopeProofs(database,{sessionFixture:mitigationSessionFixture});mitigationDocumentFixture=await seedRestorableMitigationDocuments(database,{pool:partnerPool,actor:demoActors['admin-a'],sessionFixture:mitigationSessionFixture,root:storageSource});financeAnnotationIntentFixture=await seedRestorableFinanceAnnotationIntents(database,{pool:partnerPool,actor:demoActors['admin-a']});importBatchCreationFixture=await seedRestorableImportBatchCreations(database,{pool:partnerPool,actor:demoActors['admin-a']});}finally{await partnerPool.end();}
    return preparation.migrationCount;
  } finally {
    await database.end();
  }
}

async function tableRowCounts(databaseName, baseUrl = adminUrl) {
  const databaseUrl = new URL(baseUrl);
  databaseUrl.pathname = `/${databaseName}`;
  const database = new Client({ connectionString: databaseUrl.href, application_name: 'ocs-backup-rehearsal-verify' });
  try {
    await database.connect();
    const tables = (await database.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map((row) => row.tablename);
    const counts = {};
    const rowFingerprints = {};
    for (const table of tables) {
      const identifier = `"${table.replaceAll('"', '""')}"`;
      const rows = (await database.query(`SELECT to_jsonb(record)::text AS row_json FROM public.${identifier} AS record`)).rows;
      rowFingerprints[table] = fingerprintRows(rows.map((row) => row.row_json));
      counts[table] = rowFingerprints[table].rowCount;
    }
    const schema = {};
    schema.columns = (await database.query(`SELECT table_name,column_name,ordinal_position,is_nullable,data_type,udt_name,
        character_maximum_length,numeric_precision,numeric_scale,datetime_precision,column_default,is_identity,
        identity_generation,is_generated,generation_expression
      FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position`)).rows;
    schema.constraints = (await database.query(`SELECT relation.relname AS table_name,constraint_def.conname AS name,
        constraint_def.contype AS type,pg_get_constraintdef(constraint_def.oid,true) AS definition,
        constraint_def.convalidated AS validated,constraint_def.condeferrable AS deferrable,
        constraint_def.condeferred AS initially_deferred
      FROM pg_constraint constraint_def JOIN pg_class relation ON relation.oid=constraint_def.conrelid
      JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace
      WHERE namespace.nspname='public' ORDER BY relation.relname,constraint_def.conname`)).rows;
    schema.indexes = (await database.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
      WHERE schemaname='public' ORDER BY tablename,indexname`)).rows;
    schema.triggers = (await database.query(`SELECT relation.relname AS table_name,trg.tgname AS name,
        pg_get_triggerdef(trg.oid,true) AS definition
      FROM pg_trigger trg JOIN pg_class relation ON relation.oid=trg.tgrelid
      JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace
      WHERE namespace.nspname='public' AND NOT trg.tgisinternal ORDER BY relation.relname,trg.tgname`)).rows;
    schema.enums = (await database.query(`SELECT type.typname AS name,enum.enumlabel AS label,enum.enumsortorder AS sort_order
      FROM pg_type type JOIN pg_enum enum ON enum.enumtypid=type.oid
      JOIN pg_namespace namespace ON namespace.oid=type.typnamespace
      WHERE namespace.nspname='public' ORDER BY type.typname,enum.enumsortorder`)).rows;
    schema.sequences = (await database.query(`SELECT schemaname,sequencename,data_type,start_value,min_value,max_value,
        increment_by,cycle,cache_size,last_value FROM pg_sequences
      WHERE schemaname='public' ORDER BY sequencename`)).rows;
    schema.views = (await database.query(`SELECT viewname,definition FROM pg_views
      WHERE schemaname='public' ORDER BY viewname`)).rows;
    schema.materializedViews = (await database.query(`SELECT matviewname,definition,ispopulated FROM pg_matviews
      WHERE schemaname='public' ORDER BY matviewname`)).rows;
    schema.extensions = (await database.query(`SELECT ext.extname AS name,ext.extversion AS version
      FROM pg_extension ext ORDER BY ext.extname`)).rows;
    schema.routines = (await database.query(`SELECT routine.proname AS name,pg_get_function_identity_arguments(routine.oid) AS arguments,
        routine.prokind AS kind,pg_get_function_result(routine.oid) AS result,lang.lanname AS language,
        routine.provolatile AS volatility,routine.proisstrict AS strict,routine.prosecdef AS security_definer,
        routine.proconfig AS configuration,pg_get_functiondef(routine.oid) AS definition
      FROM pg_proc routine JOIN pg_namespace namespace ON namespace.oid=routine.pronamespace
      JOIN pg_language lang ON lang.oid=routine.prolang
      WHERE namespace.nspname='public' AND routine.prokind IN ('f','p')
      ORDER BY routine.proname,pg_get_function_identity_arguments(routine.oid)`)).rows;
    const rowSecurity = await database.query(`SELECT c.relname AS table_name,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY c.relname`);
    const policies = await database.query(`SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
        FROM pg_policies WHERE schemaname='public' ORDER BY schemaname,tablename,policyname`);
    const authFunctions = await database.query(`SELECT p.proname AS name,pg_get_function_identity_arguments(p.oid) AS identity_arguments,
          p.provolatile AS volatility,p.proisstrict AS strict,p.prosecdef AS security_definer,pg_get_functiondef(p.oid) AS definition
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proname LIKE 'app_%'
        ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)`);
    const tableGrants = await database.query(`SELECT table_schema,table_name,grantee,privilege_type,is_grantable
        FROM information_schema.table_privileges WHERE table_schema='public' AND grantee IN ('ocs_app','ocs_scanner')
        ORDER BY table_schema,table_name,grantee,privilege_type`);
    const columnGrants = await database.query(`SELECT table_schema,table_name,column_name,grantee,privilege_type,is_grantable
        FROM information_schema.column_privileges WHERE table_schema='public' AND grantee IN ('ocs_app','ocs_scanner')
        ORDER BY table_schema,table_name,column_name,grantee,privilege_type`);
    const functionGrants = await database.query(`SELECT routine_schema,routine_name,grantee,privilege_type,is_grantable
        FROM information_schema.routine_privileges WHERE routine_schema='public' AND grantee IN ('ocs_app','ocs_scanner')
        ORDER BY routine_schema,routine_name,grantee,privilege_type`);
    return {
      tables,
      counts,
      rowFingerprints,
      schema,
      rowSecurity: rowSecurity.rows,
      policies: policies.rows,
      authFunctions: authFunctions.rows,
      grants: { tables: tableGrants.rows, columns: columnGrants.rows, functions: functionGrants.rows },
    };
  } finally {
    await database.end();
  }
}

async function dropDatabase(name, connection = admin) {
  await connection.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [name]);
  await connection.query(`DROP DATABASE ${quotedIdentifier(name)}`);
}

let failed = false;
try {
  dockerTarget = resolveLocalDockerContext();
  cluster = await startDisposablePostgresCluster({
    endpoint: dockerTarget.endpoint,
    suffix,
    adminPassword,
    run: (args, options = {}) => {
      const dockerEnvironment = { ...process.env };
      for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete dockerEnvironment[name];
      return runCommand('docker', args, { ...options, env: dockerEnvironment });
    },
  });
  adminUrl = new URL(`postgres://ocs_admin:${adminPassword}@127.0.0.1:${cluster.port}/ocs_rehearsal`);
  appUrl = new URL(`postgres://ocs_app:${appPassword}@127.0.0.1:${cluster.port}/ocs_rehearsal`);
  admin = await connectToDisposableDatabase(adminUrl.href, 'ocs-disposable-backup-rehearsal-admin');
  await admin.query(`CREATE ROLE ocs_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${appPassword}'`);
  storageScratch = await mkdtemp(path.join(os.tmpdir(), 'ocs-backup-storage-rehearsal-'));
  databaseArchive = path.join(storageScratch, 'database.backup');
  storageArchive = path.join(storageScratch, 'documents.backup');
  storageSource = path.join(storageScratch, 'source');
  storageRestore = path.join(storageScratch, 'restored');
  phase = 'create-synthetic-source';
  const migrationCount = await createSyntheticSource();
  phase = 'start-fresh-restore-cluster';
  restoreCluster = await startDisposablePostgresCluster({
    endpoint: dockerTarget.endpoint,
    suffix: randomBytes(16).toString('hex'),
    adminPassword: restoreAdminPassword,
    run: (args, options = {}) => {
      const dockerEnvironment = { ...process.env };
      for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete dockerEnvironment[name];
      return runCommand('docker', args, { ...options, env: dockerEnvironment });
    },
  });
  assert.notEqual(restoreCluster.containerName, cluster.containerName);
  assert.notEqual(restoreAdminPassword, adminPassword);
  assert.notEqual(restoreAppPassword, appPassword);
  restoreAdminUrl = new URL(`postgres://ocs_admin:${restoreAdminPassword}@127.0.0.1:${restoreCluster.port}/ocs_rehearsal`);
  restoreAppUrl = new URL(`postgres://ocs_app:${restoreAppPassword}@127.0.0.1:${restoreCluster.port}/ocs_rehearsal`);
  restoreAdmin = await connectToDisposableDatabase(restoreAdminUrl.href, 'ocs-fresh-backup-restore-admin');
  await restoreAdmin.query(`CREATE ROLE ocs_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${restoreAppPassword}'`);
  phase = 'bootstrap-fresh-restore-roles';
  await restoreAdmin.query(`CREATE DATABASE ${quotedIdentifier(bootstrapName)}`);
  try {
    const bootstrapUrl = new URL(restoreAdminUrl); bootstrapUrl.pathname = `/${bootstrapName}`;
    const pool = new pg.Pool({ connectionString: bootstrapUrl.href, max: 1 });
    try {
      const before = await inspectAdministrativeRoles({ pool });
      assert.equal(before.status, 'review_required');
      assert.equal(before.roles.length, 21);
      assert.ok(before.roles.every(role => !role.present));
      const prepared = await prepareAdministrativeSchema({ pool, schema: 'tenant' });
      assert.equal(prepared.appliedCount, migrationCount);
      targetBootstrapEvidence = { ...await reviewCanonicalRehearsalDatabase(pool), rolesAbsentInitially: 21, seededBusinessData: false };
    } finally { await pool.end(); }
  } finally { await dropDatabase(bootstrapName, restoreAdmin); }
  phase = 'create-fresh-scratch-restore';
  await restoreAdmin.query(`CREATE DATABASE ${quotedIdentifier(restoreName)}`);
  assert.equal((await restoreAdmin.query('SELECT count(*)::int AS n FROM pg_database WHERE datname=$1', [sourceName])).rows[0].n, 0);
  restoreCreated = true;
  phase = 'initialize-backup-worker';
  const backupAdapters = createRehearsalBackupAdapters();
  const backupResult = await runBackupWorker({
    source: {
      kind: 'backup-source',
      async createDump({ maxBytes }) {
        phase = 'pg-dump-disposable-source';
        const databaseDump = await containerPostgres(['pg_dump', '--format=custom', sourceName], { maxStdoutBytes: maxBytes, timeoutMs: 120_000 });
        phase = 'encrypt-upload-and-catalog';
        return databaseDump.stdout;
      },
    },
    storage: backupAdapters.storage,
    catalog: backupAdapters.catalog,
    keyRing: backupKeyRing,
    writerId: 'backup-rehearsal-worker',
    artifactId: backupAdapters.artifactId,
    retentionMs: 24 * 60 * 60 * 1000,
  });
  phase = 'verify-backup-worker-catalog';
  const backupCatalogSnapshot = backupAdapters.readSnapshot();
  assert.equal(backupCatalogSnapshot.artifacts.length, 1);
  assert.equal(backupCatalogSnapshot.artifacts[0].status, 'available');
  assert.equal(backupCatalogSnapshot.artifacts[0].objectVersion, backupResult.objectVersion);
  assert.equal(backupCatalogSnapshot.writers.find((writer) => writer.id === 'backup-rehearsal-worker').status, 'stopped');
  phase = 'restore-synthetic-database';
  const restoreSummary = await runBackupRestoreWorker({
    artifactId: backupAdapters.artifactId,
    storage: backupAdapters.storage,
    catalog: backupAdapters.catalog,
    keyRing: backupKeyRing,
    target: createDisposableBackupRestoreTarget({
      async restore({ dump }) {
        phase = 'pg-restore-disposable-target';
        await containerPostgres(['pg_restore', '--exit-on-error', `--dbname=${restoreName}`], { input: dump, maxStdoutBytes: 1024 * 1024, timeoutMs: 120_000 }, { cluster: restoreCluster, adminPassword: restoreAdminPassword });
        return restoreName;
      },
      async verify({ restoreHandle }) {
        phase = 'verify-disposable-restore-target';
        const targetUrl = new URL(restoreAdminUrl); targetUrl.pathname = `/${restoreHandle}`;
        const verificationPool = new pg.Pool({ connectionString: targetUrl.href, max: 1 });
        try { canonicalRestoreEvidence = await reviewCanonicalRehearsalDatabase(verificationPool); }
        finally { await verificationPool.end(); }
        const restored = await tableRowCounts(restoreHandle, restoreAdminUrl);
        return {
          schemaFingerprint: createHash('sha256').update(JSON.stringify(restored.schema)).digest('hex'),
          recordFingerprint: createHash('sha256').update(JSON.stringify(restored.rowFingerprints)).digest('hex'),
          tableCount: restored.tables.length,
          rowCount: Object.values(restored.counts).reduce((sum, count) => sum + count, 0),
        };
      },
    }),
  });
  assert.equal(restoreSummary.restored, true);
  phase = 'restore-synthetic-private-storage';
  const storageManifest = await rehearsePrivateStorageRestore();
  phase='verify-restored-template-source';
  const assetRestoreUrl=new URL(restoreAppUrl);assetRestoreUrl.pathname=`/${restoreName}`;
  const assetRestorePool=new pg.Pool({connectionString:assetRestoreUrl.href,max:1});
  try{
    const adapter=createLocalPrivateStorageAdapter({root:storageRestore});
    const assets=createTemplateSourceAssetRepository({pool:assetRestorePool,privateStorageAdapter:{...adapter,async write(){throw Error('Restored source replay must remain read-only')}}});
    const input={draftId:templateSourceDraftId,templateVersion:1,key:templateSourceCreationKey,bytes:templateSourceFixtureBytes};
    assert.deepEqual(await assets.register(demoActors['admin-a'],input),templateSourceRestoreFixture);
    const result=await assets.lookupCreation(demoActors['admin-a'],{draftId:input.draftId,templateVersion:1,key:input.key,sha256:createHash('sha256').update(input.bytes).digest('hex'),byteSize:input.bytes.length});
    assert.equal(result.state,'committed');assert.equal(result.asset.id,templateSourceRestoreFixture.id);assert.equal(result.asset.scanStatus,'pending');
    assert.deepEqual(await assets.lookupCreation(demoActors['admin-a'],templateSourceCancellationFixture),{state:'cancelled',asset:null});assert.deepEqual(await assets.cancelCreation(demoActors['admin-a'],templateSourceCancellationFixture),{state:'cancelled',asset:null});await assert.rejects(assets.register(demoActors['admin-a'],{draftId:templateSourceDraftId,templateVersion:1,key:templateSourceCancellationFixture.key,bytes:templateSourceFixtureBytes}),error=>error.code==='SOURCE_ASSET_CANCELLED');
    const sourceRef=asset=>({draftId:asset.draftId,templateVersion:2,assetId:asset.id,sourceTemplateVersion:asset.templateVersion,sourceVersion:asset.version,sha256:asset.sha256,rendererProfile:asset.rendererProfile,inspectorVersion:'acroform-inspector-v1'});
    await assert.rejects(assets.readInventory(demoActors['admin-a'],sourceRef(result.asset)),error=>error.code==='SOURCE_ASSET_NOT_CLEAN');
    const lifecycle=createTemplateSourceAssetRepository({pool:assetRestorePool,privateStorageAdapter:{...adapter,async read(){throw Error('Restored lifecycle must not read private bytes');}}});const rejectedState=await lifecycle.readLifecycle(demoActors['admin-a'],sourceRef(result.asset));assert.equal(rejectedState.metadataOnly,true);assert.equal(rejectedState.scan.state,'rejected');assert.equal(rejectedState.profile.state,'blocked');assert.equal(rejectedState.reviewEligible,false);
    assert.deepEqual(await assets.register(demoActors['admin-a'],{draftId:templateSourceDraftId,templateVersion:1,key:templateSourceProfileCreationKey,bytes:templateSourceProfileRestoreBytes}),templateSourceProfileRestoreFixture,'accepted profile does not mutate intake or spend a second nonce on restored replay');
    const reviewed=await assets.readInventory(demoActors['admin-a'],sourceRef(templateSourceProfileRestoreFixture));
    const acceptedState=await lifecycle.readLifecycle(demoActors['admin-a'],sourceRef(templateSourceProfileRestoreFixture));assert.equal(acceptedState.reviewEligible,true);assert.equal(acceptedState.scan.state,'clean');assert.equal(acceptedState.profile.state,'accepted');assert.equal(acceptedState.inventorySha256,reviewed.reference.inventorySha256);assert.equal(Object.isFrozen(acceptedState.reference),true);
    const loaded=await assets.loadForRendering(demoActors['admin-a'],reviewed.reference);assert.deepEqual(loaded.bytes,Buffer.from(templateSourceProfileRestoreBytes));assert.equal(loaded.reference.sourceVersion,2);assert.equal(loaded.inventory.fields[0].name,'Synthetic Reference');loaded.bytes.fill(0);
    await assert.rejects(assets.loadForRendering(demoActors['admin-a'],templateSourceProfileRestoreFixture.id),error=>error.code==='SOURCE_ASSET_INPUT');
    const bindings=createTemplateSourceBindingRepository({pool:assetRestorePool,privateStorageAdapter:adapter}),binding=templateBindingRestoreFixture.binding;
    assert.deepEqual(await bindings.lookup(demoActors['admin-a'],{key:templateBindingCreationKey,draftId:templateSourceDraftId,templateVersion:1}),{state:'committed',bindingId:binding.id,templateVersion:2,bindingSha256:binding.bindingSha256});
    assert.deepEqual(await bindings.lookup(demoActors['admin-a'],{key:templateBindingCancelKey,draftId:templateSourceDraftId,templateVersion:2}),{state:'cancelled'});
    const bound=await bindings.load(demoActors['admin-a'],{draftId:templateSourceDraftId,templateVersion:2,bindingId:binding.id,bindingSha256:binding.bindingSha256});assert.deepEqual(bound.binding,binding);assert.deepEqual(bound.bytes,Buffer.from(templateSourceProfileRestoreBytes));bound.bytes.fill(0);
    const budgetDb=await assetRestorePool.connect();try{await budgetDb.query('BEGIN');await budgetDb.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,demoActors['admin-a'].id]);assert.equal((await budgetDb.query('SELECT app_check_template_binding_budget($1,$2,$3,true) state',[demoActors['admin-a'].membershipId,'agency_admin',templateSourceDraftId])).rows[0].state,'eligible');}finally{await budgetDb.query('ROLLBACK');budgetDb.release();}


  }finally{await assetRestorePool.end()}


  phase = 'compare-restored-database';
  const [source, restored] = await Promise.all([tableRowCounts(sourceName), tableRowCounts(restoreName, restoreAdminUrl)]);
  if(JSON.stringify(restored)!==JSON.stringify(source))process.stderr.write('RESTORE_SYNTHETIC_DIAGNOSTIC '+JSON.stringify({differentKeys:Object.keys(source).filter(key=>JSON.stringify(source[key])!==JSON.stringify(restored[key])),schemaDeltas:Object.keys(source.schema).filter(key=>JSON.stringify(source.schema[key])!==JSON.stringify(restored.schema[key])).map(key=>({category:key,source:source.schema[key].filter(row=>!restored.schema[key].some(other=>JSON.stringify(other)===JSON.stringify(row))),restored:restored.schema[key].filter(row=>!source.schema[key].some(other=>JSON.stringify(other)===JSON.stringify(row)))})),tableCountDeltas:Object.keys(source.counts).filter(key=>source.counts[key]!==restored.counts[key]).map(key=>({table:key,source:source.counts[key],restored:restored.counts[key]})),fingerprintDeltas:Object.keys(source.rowFingerprints).filter(key=>JSON.stringify(source.rowFingerprints[key])!==JSON.stringify(restored.rowFingerprints[key]))})+'\n');
  assert.deepEqual(restored, source, 'restored public table names and row counts must match the synthetic source');
  assert.equal(restoreSummary.schemaFingerprint, createHash('sha256').update(JSON.stringify(source.schema)).digest('hex'));
  assert.equal(restoreSummary.recordFingerprint, createHash('sha256').update(JSON.stringify(source.rowFingerprints)).digest('hex'));
  const restoredSecurityFunction = new URL(restoreAdminUrl);
  restoredSecurityFunction.pathname = `/${restoreName}`;
  const verification = new Client({ connectionString: restoredSecurityFunction.href, application_name: 'ocs-backup-rehearsal-security-check' });
  let functionAvailable,keyRegistrationFunctionAvailable,restoredKeyRegistry,restoredKeyEvents,restoredKeyRequest,restoredKeyRequestEvents;
  try {
    await verification.connect();
    phase='verify-restored-source-provenance-and-ledgers';
    familyConsentRestoreEvidence=await verifyRestoredFamilyConsent(verification,familyConsentRestoreFixture);
    familyCheckpointRestoreEvidence=await verifyRestoredFamilyCheckpoint(verification,familyCheckpointRestoreFixture);
    customFieldIntentEvidence=await verifyRestoredCustomFieldIntents(verification,customFieldIntentFixture);
    backfillIntentEvidence=await verifyRestoredBackfillIntents(verification,backfillIntentFixture);
    automationRuleIntentEvidence=await verifyRestoredAutomationRuleIntents(verification,automationRuleIntentFixture);
    carrierIntentEvidence=await verifyRestoredCarrierIntents(verification,carrierIntentFixture);
    const partnerRestorePool=new pg.Pool({connectionString:assetRestoreUrl.href,max:1});
    try{mitigationPartnerIntentEvidence=await verifyRestoredMitigationPartnerIntents(verification,{pool:partnerRestorePool,expected:mitigationPartnerIntentFixture});mitigationShareIntentEvidence=await verifyRestoredMitigationShareIntents(verification,{pool:partnerRestorePool,expected:mitigationShareIntentFixture});mitigationRequestIntentEvidence=await verifyRestoredMitigationRequestIntents(verification,{pool:partnerRestorePool,expected:mitigationRequestIntentFixture});mitigationSessionEvidence=await verifyRestoredMitigationSessions(verification,{pool:partnerRestorePool,expected:mitigationSessionFixture});mitigationRequestCreationEvidence=await verifyRestoredMitigationRequestCreations(verification,{pool:partnerRestorePool,expected:mitigationRequestCreationFixture});mitigationRecoveryScopeEvidence=await verifyRestoredMitigationRecoveryScopeProofs(verification,{pool:partnerRestorePool,expected:mitigationRecoveryScopeFixture});mitigationDocumentEvidence=await verifyRestoredMitigationDocuments(verification,{pool:partnerRestorePool,expected:mitigationDocumentFixture,root:storageRestore});financeAnnotationIntentEvidence=await verifyRestoredFinanceAnnotationIntents(verification,{pool:partnerRestorePool,expected:financeAnnotationIntentFixture});importBatchCreationEvidence=await verifyRestoredImportBatchCreations(verification,{pool:partnerRestorePool,expected:importBatchCreationFixture});}finally{await partnerRestorePool.end();}
    assert.deepEqual((await verification.query('SELECT * FROM agency_retention_policy_approvals WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,metadataPolicyRestoreApproval])).rows,metadataPolicyRestoreRows);
    await assert.rejects(verification.query('UPDATE agency_retention_policy_approvals SET retention_days=retention_days WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,metadataPolicyRestoreApproval]),e=>e.code==='55000');
    await assert.rejects(verification.query('DELETE FROM agency_retention_policy_approvals WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,metadataPolicyRestoreApproval]),e=>e.code==='55000');
    assert.deepEqual((await verification.query("SELECT * FROM audit_events WHERE agency_id=$1 AND event_type='agency.retention_policy.approved' AND object_id=$2",[taskOriginAgencyId,metadataPolicyRestoreApproval])).rows,metadataPolicyRestoreAuditRows);
    for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker','ocs_backup_retention_guard'])for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query("SELECT has_table_privilege($1,'agency_retention_policy_approvals',$2)allowed",[role,privilege])).rows[0].allowed,false);
    for(const role of ['ocs_scanner','ocs_document_blob_retention_worker','ocs_backup_retention_guard'])assert.equal((await verification.query("SELECT has_function_privilege($1,'app_approve_document_retention_policy(uuid,uuid,integer,uuid)','EXECUTE')allowed",[role])).rows[0].allowed,false);

    const restoredVersions=(await verification.query('SELECT * FROM document_versions WHERE agency_id=$1 AND document_id=$2 ORDER BY blob_ordinal',[taskOriginAgencyId,documentVersionRestoreId])).rows;
    assert.deepEqual(restoredVersions,documentVersionRestoreRows,'immutable artifact UUIDs/ordinals/private identities/provenance survive fresh-cluster restore exactly');
    assert.deepEqual((await verification.query('SELECT * FROM document_archive_observations WHERE agency_id=$1 AND document_id=$2 ORDER BY ordinal',[taskOriginAgencyId,documentVersionRestoreId])).rows,documentArchiveRestoreRows,'archive/restore observations preserve their exact source facts and actor provenance without becoming policy approval');
    await assert.rejects(verification.query("UPDATE document_archive_observations SET observed_at='2000-01-01' WHERE agency_id=$1 AND document_id=$2",[taskOriginAgencyId,documentVersionRestoreId]),e=>e.code==='42501');
    assert.deepEqual((await verification.query('SELECT * FROM document_family_proposal_evidence WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,familyProposalRestoreId])).rows,familyProposalRestoreRows);
    await assert.rejects(verification.query('UPDATE document_family_proposal_evidence SET document_id=document_id WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
    await assert.rejects(verification.query('DELETE FROM document_family_proposal_evidence WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
    for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'document_family_proposal_evidence',privilege])).rows[0].allowed,false);
    assert.deepEqual((await verification.query('SELECT * FROM document_family_disposition_plans WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,familyDispositionRestoreId])).rows,familyDispositionRestoreRows);
    for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker','ocs_backup_retention_guard'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'document_family_disposition_plans',privilege])).rows[0].allowed,false);
    await assert.rejects(verification.query('UPDATE document_family_disposition_plans SET plan=plan WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
    await assert.rejects(verification.query('DELETE FROM document_family_disposition_plans WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
    await verification.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    try{
      const familyWorkerActor='00000000-0000-4000-8000-000000000019',familyRole=(await verification.query('SELECT session_user AS role')).rows[0].role;
      await verification.query("INSERT INTO auth_principals(id,status)VALUES($1,'active')ON CONFLICT(id)DO NOTHING",[familyWorkerActor]);
      await verification.query("INSERT INTO document_blob_retention_worker_identities(agency_id,db_role,worker_actor_id,status)VALUES($1,$2,$3,'active')ON CONFLICT(agency_id,db_role)DO UPDATE SET status='active'",[taskOriginAgencyId,familyRole,familyWorkerActor]);
      await verification.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,familyWorkerActor]);
      await verification.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
      const family=(await verification.query('SELECT app_read_document_family_retention_inventory($1,$2,1000) AS inventory',[taskOriginAgencyId,documentVersionRestoreId])).rows[0].inventory;
      assert.equal(family.observations.length,restoredVersions.length);assert.equal(family.objects.length,new Set(restoredVersions.map(v=>v.storage_key)).size);
      assert.equal(family.executionAllowed,false);assert.equal(family.retentionClock,'unverified');assert.equal(family.storageInspection,'not_performed');
      assert.equal(family.archiveEvidence.state,'active');assert.equal(family.archiveEvidence.archiveTransitionObservedAt,null);assert.equal(family.archiveEvidence.retentionStartApproved,false);assert.equal(family.archiveEvidence.latestFact.id,documentArchiveRestoreRows.at(-1).id);
      assert.deepEqual(family.observations.map(v=>v.artifactId),restoredVersions.map(v=>v.id));restoredFamilyInventoryReads++;
      const restoredEvidence=(await verification.query('SELECT app_read_document_family_proposal($1,$2,$3) AS evidence',[taskOriginAgencyId,documentVersionRestoreId,familyProposalRestoreId])).rows[0].evidence;
      assert.deepEqual(restoredEvidence,familyProposalRestoreEvidence);assert.equal(restoredEvidence.proposal.executionAllowed,false);assert.equal(restoredEvidence.proposal.durableAuthorization,false);assert.equal(restoredEvidence.inventoryCurrent,true);

      const planRead=(await verification.query('SELECT app_read_document_family_disposition_plan($1,$2,$3)r',[taskOriginAgencyId,documentVersionRestoreId,familyDispositionRestoreId])).rows[0].r;
      assert.deepEqual(planRead,familyDispositionRestoreRecord);assert.equal(planRead.planCurrent,true);assert.equal(planRead.plan.effectAuthorization,false);
      const planReplay=(await verification.query('SELECT app_record_document_family_disposition_plan($1,$2,$3,$4::jsonb)r',[taskOriginAgencyId,documentVersionRestoreId,familyDispositionRestoreId,JSON.stringify(planRead.plan)])).rows[0].r;
      assert.deepEqual(planReplay,planRead);

    }finally{await verification.query('ROLLBACK');}

    for(const [table,rows,id]of[['document_family_review_requests',familyReviewRequestRows,familyReviewRequestId],['document_family_review_decisions',familyReviewDecisionRows,familyReviewDecisionId]]){
      assert.deepEqual((await verification.query('SELECT * FROM '+table+' WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,id])).rows,rows);
      await assert.rejects(verification.query('UPDATE '+table+' SET id=id WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
      await assert.rejects(verification.query('DELETE FROM '+table+' WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
      for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,table,privilege])).rows[0].allowed,false);
    }
    assert.deepEqual((await verification.query('SELECT * FROM document_family_review_cancellations WHERE agency_id=$1 ORDER BY command_kind',[taskOriginAgencyId])).rows,familyReviewCancellationRows);
    for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'document_family_review_cancellations',privilege])).rows[0].allowed,false);
    await assert.rejects(verification.query('UPDATE document_family_review_cancellations SET id=id WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
    await assert.rejects(verification.query('DELETE FROM document_family_review_cancellations WHERE agency_id=$1',[taskOriginAgencyId]),e=>e.code==='42501');
    const humanReviewApp=new Client({connectionString:assetRestoreUrl.href,application_name:'ocs-backup-rehearsal-human-review'});
    try {
      await humanReviewApp.connect();await humanReviewApp.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await humanReviewApp.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[taskOriginAgencyId,demoActors['admin-reviewer-demo'].id]);
      const review=(await humanReviewApp.query('SELECT app_read_document_family_review($1,$2,$3,$4) AS review',[taskOriginAgencyId,documentVersionRestoreId,familyReviewRequestId,demoActors['admin-reviewer-demo'].membershipId])).rows[0].review;
      assert.deepEqual(review,familyReviewRestoreProjection);assert.equal(review.inventoryCurrent,true);assert.equal(review.requesterCurrent,true);assert.equal(review.effectAuthorization,false);
      const replay=(await humanReviewApp.query('SELECT app_decide_document_family_review($1,$2,$3,$4,$5,$6) AS review',[taskOriginAgencyId,documentVersionRestoreId,familyReviewRequestId,familyReviewDecisionId,demoActors['admin-reviewer-demo'].membershipId,'accepted_for_planning'])).rows[0].review;
      assert.deepEqual(replay,review);
      const summary=(await humanReviewApp.query('SELECT app_read_document_family_evidence_summary($1,$2,$3,$4) AS value',[taskOriginAgencyId,documentVersionRestoreId,familyProposalRestoreId,demoActors['admin-reviewer-demo'].membershipId])).rows[0].value;
      assert.equal(summary.id,familyProposalRestoreId);assert.equal(summary.effectAuthorization,false);assert.equal(summary.inventoryCurrent,true);assert.ok(!JSON.stringify(summary).includes('storageKey'));
      const evidencePage=(await humanReviewApp.query('SELECT app_list_document_family_evidence($1,$2,$3,1,NULL) AS value',[taskOriginAgencyId,documentVersionRestoreId,demoActors['admin-reviewer-demo'].membershipId])).rows[0].value;
      assert.deepEqual(evidencePage,{items:[summary],nextCursor:null});
      const reviewPage=(await humanReviewApp.query('SELECT app_list_document_family_reviews($1,$2,$3,1,NULL) AS value',[taskOriginAgencyId,documentVersionRestoreId,demoActors['admin-reviewer-demo'].membershipId])).rows[0].value;
      assert.deepEqual(reviewPage,{items:[review],nextCursor:null});
      for(const out of familyReviewCancelledOutcomes){
        const who=out.commandKind==='request'?demoActors['admin-a']:demoActors['admin-reviewer-demo'];
        await humanReviewApp.query("SELECT set_config('ocs.actor_id',$1,true)",[who.id]);
        const args=[taskOriginAgencyId,out.documentId,out.requestId,out.commandId,who.membershipId,out.commandKind,out.evidenceId,out.proposalFingerprint,out.result];
        for(const mode of ['read','cancel'])assert.deepEqual((await humanReviewApp.query('SELECT app_'+mode+'_document_family_review_command($1,$2,$3,$4,$5,$6,$7,$8,$9) value',args)).rows[0].value,out);
        await humanReviewApp.query('SAVEPOINT late_family_command');
        if(out.commandKind==='request')await assert.rejects(humanReviewApp.query('SELECT app_request_document_family_review($1,$2,$3,$4,$5,$6)',[taskOriginAgencyId,out.documentId,out.evidenceId,out.commandId,who.membershipId,out.proposalFingerprint]),e=>e.code==='P2219');
        else await assert.rejects(humanReviewApp.query('SELECT app_decide_document_family_review($1,$2,$3,$4,$5,$6)',[taskOriginAgencyId,out.documentId,out.requestId,out.commandId,who.membershipId,out.result]),e=>e.code==='P2219');
        await humanReviewApp.query('ROLLBACK TO SAVEPOINT late_family_command');
      }
      await humanReviewApp.query('ROLLBACK');

    } finally {await humanReviewApp.end();}
    const reviewAudits=(await verification.query("SELECT event_type,object_id,changes,request_id FROM audit_events WHERE agency_id=$1 AND event_type IN('document.family_review.requested','document.family_review.decided')ORDER BY event_type",[taskOriginAgencyId])).rows;
    assert.deepEqual(reviewAudits,[{event_type:'document.family_review.decided',object_id:familyReviewDecisionId,changes:{},request_id:familyReviewDecisionId},{event_type:'document.family_review.requested',object_id:familyReviewRequestId,changes:{},request_id:familyReviewRequestId}]);
    const cancellationAudits=(await verification.query("SELECT object_id,changes,request_id FROM audit_events WHERE agency_id=$1 AND event_type='document.family_review.intent_cancelled' ORDER BY object_id",[taskOriginAgencyId])).rows;assert.deepEqual(cancellationAudits,[familyReviewCancelledRequestId,familyReviewCancelledDecisionId].sort().map(id=>({object_id:id,changes:{},request_id:id})));

    assert.deepEqual((await verification.query('SELECT * FROM document_version_scan_results WHERE agency_id=$1 AND document_id=$2 ORDER BY observed_at',[taskOriginAgencyId,documentVersionRestoreId])).rows,documentVersionScanRestoreRows);
    assert.deepEqual((await verification.query('SELECT * FROM document_version_receive_receipts WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId])).rows,documentVersionReceiveRestoreRows);
    assert.deepEqual((await verification.query('SELECT * FROM document_version_creation_cancellations WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId])).rows,documentVersionCancellationRestoreRows);
    await assert.rejects(verification.query('DELETE FROM document_version_creation_cancellations WHERE agency_id=$1',[taskOriginAgencyId]),error=>error.code==='42501');
    assert.deepEqual((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('document.version_creation_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('document.version_creation_intent_cancelled','{}'::jsonb) empty,public.ocs_audit_changes_are_safe('document.version_creation_intent_cancelled','{\"fileName\":\"PRIVATE\"}'::jsonb) payload")).rows[0],{reviewed:true,empty:true,payload:false});
    assert.equal((await verification.query('SELECT scan_artifact_id FROM documents WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,documentVersionRestoreId])).rows[0].scan_artifact_id,restoredVersions[1].id);
    for(const table of ['document_version_scan_results','document_version_receive_receipts']){
      await assert.rejects(verification.query('UPDATE '+table+' SET document_id=document_id WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId]),error=>error.code==='42501');
      await assert.rejects(verification.query('DELETE FROM '+table+' WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId]),error=>error.code==='42501');
    }
    for(const role of ['ocs_app','ocs_scanner'])assert.equal((await verification.query("SELECT has_table_privilege($1,'document_version_scan_results','SELECT') allowed",[role])).rows[0].allowed,false);
    for(const name of ['lease_document_scan_job_unbound_private(uuid,uuid,integer)','finish_document_scan_unbound_private(uuid,uuid,uuid,text,text,text)'])assert.equal((await verification.query("SELECT has_function_privilege('ocs_scanner',$1,'EXECUTE') allowed",[name])).rows[0].allowed,false);
    for(let i=0;i<restoredVersions.length;i++)assert.deepEqual(await createLocalPrivateStorageAdapter({root:storageRestore}).read({storageKey:restoredVersions[i].storage_key,expectedSha256:restoredVersions[i].content_sha256,expectedSize:Number(restoredVersions[i].byte_size)}),documentVersionRestoreBytes[i]);
    await assert.rejects(verification.query("UPDATE document_versions SET file_name='forged' WHERE agency_id=$1 AND document_id=$2",[taskOriginAgencyId,documentVersionRestoreId]),error=>error.code==='42501');
    await assert.rejects(verification.query('DELETE FROM document_versions WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,documentVersionRestoreId]),error=>error.code==='42501');
    for(const role of['ocs_app','ocs_scanner'])for(const privilege of['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'document_versions',privilege])).rows[0].allowed,false);
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='document_versions'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});

    const generatedSource=(await verification.query('SELECT * FROM document_template_artifact_sources WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,templateClaimArtifactRestoreFixture.document.id])).rows[0];assert.equal(generatedSource.source_binding_id,templateBindingRestoreFixture.binding.id);assert.equal(generatedSource.source_binding_sha256,templateBindingRestoreFixture.binding.bindingSha256);assert.equal(generatedSource.source_review_sha256,templateClaimArtifactRestoreFixture.review.sourceReviewSha256);assert.deepEqual(generatedSource.template_snapshot.sourceBinding,templateBindingRestoreFixture.binding);
    await assert.rejects(verification.query("UPDATE document_template_artifact_sources SET source_review_sha256=repeat('a',64) WHERE agency_id=$1 AND document_id=$2",[taskOriginAgencyId,templateClaimArtifactRestoreFixture.document.id]),error=>error.code==='23514');
    const generatedDoc=(await verification.query('SELECT * FROM documents WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,templateClaimArtifactRestoreFixture.document.id])).rows[0];assert.equal(generatedDoc.scan_status,'pending');assert.equal(generatedDoc.status,'quarantined');
    const generatedBytes=await createLocalPrivateStorageAdapter({root:storageRestore}).read({storageKey:generatedDoc.storage_key,expectedSha256:generatedDoc.content_sha256,expectedSize:Number(generatedDoc.byte_size)});const generatedPdf=await PDFDocument.load(generatedBytes);assert.equal(generatedPdf.getForm().getTextField('Synthetic Reference').getText(),templateClaimArtifactRestoreFixture.review.mappedFields[0].value);generatedBytes.fill(0);
    assert.equal(Number((await verification.query('SELECT count(*) n FROM claim_template_artifact_receipts WHERE agency_id=$1 AND document_id=$2',[taskOriginAgencyId,generatedDoc.id])).rows[0].n),1,'restored source artifact retains its spent receipt');

    const boundParent=(await verification.query('SELECT render_mode,source_binding_id,version FROM agency_document_template_drafts WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,templateSourceDraftId])).rows[0];assert.deepEqual(boundParent,{render_mode:'acroform-text-v1',source_binding_id:templateBindingRestoreFixture.binding.id,version:2});
    const fence=(await verification.query('SELECT draft_id,template_version,source_sha256,byte_size FROM template_source_creation_fences WHERE agency_id=$1',[taskOriginAgencyId])).rows;assert.deepEqual(fence,[{draft_id:templateSourceCancellationFixture.draftId,template_version:1,source_sha256:templateSourceCancellationFixture.sha256,byte_size:templateSourceCancellationFixture.byteSize}]);
    await assert.rejects(verification.query('DELETE FROM template_source_creation_fences WHERE agency_id=$1',[taskOriginAgencyId]),error=>error.code==='23514');
    for(const role of ['ocs_app','ocs_scanner'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,'template_source_creation_fences',privilege])).rows[0].allowed,false);
    assert.deepEqual((await verification.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolbypassrls FROM pg_roles WHERE rolname='ocs_template_source_intent_transition'")).rows,[{rolcanlogin:false,rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false,rolbypassrls:true}]);
    assert.deepEqual((await verification.query("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('template_source_binding_budget','template_source_binding_intent_budget') ORDER BY tgname")).rows,[{tgname:'template_source_binding_budget'},{tgname:'template_source_binding_intent_budget'}]);
    for(const table of ['template_source_bindings','template_source_binding_intents']){
      await assert.rejects(verification.query('DELETE FROM '+table+' WHERE agency_id=$1',[taskOriginAgencyId]),error=>error.code==='23514');
      for(const role of ['ocs_app','ocs_scanner'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,table,privilege])).rows[0].allowed,false,'restored binding history remains sealed');
    }

    const profileProof=(await verification.query('SELECT i.*,j.status FROM template_source_profile_inventories i JOIN template_source_profile_jobs j USING(agency_id,asset_id) WHERE i.agency_id=$1 AND i.asset_id=$2',[taskOriginAgencyId,templateSourceProfileRestoreFixture.id])).rows[0];
    assert.equal(profileProof.status,'accepted');assert.equal(profileProof.source_version,2);assert.equal(profileProof.content_sha256,templateSourceProfileRestoreFixture.sha256);assert.equal(profileProof.inspector_version,'acroform-inspector-v1');assert.equal(profileProof.inventory.pages,1);assert.equal(profileProof.inventory.fields[0].name,'Synthetic Reference');assert.equal(profileProof.inventory.fields[0].maxLength,40);assert.equal(profileProof.inventory.source.id,templateSourceProfileRestoreFixture.id);
    await assert.rejects(verification.query("UPDATE template_source_profile_inventories SET inspector_version='other' WHERE agency_id=$1",[taskOriginAgencyId]),error=>error.code==='23514');
    for(const table of ['template_source_profile_jobs','template_source_profile_inventories'])for(const role of ['ocs_app','ocs_scanner'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,table,privilege])).rows[0].allowed,false,'restored logins cannot fabricate profile inventories');

    const sourceScanProof=(await verification.query('SELECT a.outcome,a.source_version,a.content_sha256,j.status FROM template_source_scan_attestations a JOIN template_source_scan_jobs j USING(agency_id,asset_id) WHERE a.agency_id=$1 AND a.asset_id=$2',[taskOriginAgencyId,templateSourceRestoreFixture.id])).rows;
    assert.deepEqual(sourceScanProof,[{outcome:'rejected',source_version:1,content_sha256:templateSourceRestoreFixture.sha256,status:'rejected'}],'restored source attestation and terminal job preserve the exact immutable source snapshot');
    await assert.rejects(verification.query("UPDATE template_source_scan_attestations SET outcome='clean' WHERE agency_id=$1",[taskOriginAgencyId]),error=>error.code==='23514');
    for(const table of ['template_source_scan_jobs','template_source_scan_attestations'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await verification.query("SELECT has_table_privilege('ocs_app',$1,$2) allowed",[table,privilege])).rows[0].allowed,false,'restored app role has no raw source scanner evidence access');

    for(const [i,entity]of ['property','policy'].entries())assert.deepEqual((await verification.query(`SELECT kind,state,request_hash,record_id,expected_version FROM ${entity}_write_intents WHERE agency_id=$1 ORDER BY kind`,[taskOriginAgencyId])).rows,[{kind:'create',state:'committed',request_hash:'b'.repeat(64),record_id:`f2016000-2222-4222-8222-22222222222${i}`,expected_version:null},{kind:'update',state:'cancelled',request_hash:null,record_id:null,expected_version:2}],'asset spent/fenced nonce facts survive restore independently of business records');
    assert.deepEqual((await verification.query('SELECT kind,state,request_hash,record_id,property_id,expected_version FROM mortgage_write_intents WHERE agency_id=$1 ORDER BY kind',[taskOriginAgencyId])).rows,[{kind:'create',state:'committed',request_hash:'e'.repeat(64),record_id:'f2018000-3333-4333-8333-333333333333',property_id:'f2018000-2222-4222-8222-222222222222',expected_version:null},{kind:'update',state:'cancelled',request_hash:null,record_id:null,property_id:'f2018000-5555-4555-8555-555555555555',expected_version:2}],'Mortgage minimal spent/fenced facts survive restore without lender/loan payload or parent FK');
    const holderFacts=(await verification.query('SELECT kind,state,result_version,result_updated_at FROM policyholder_write_intents WHERE agency_id=$1 ORDER BY kind',[taskOriginAgencyId])).rows;
    assert.equal(holderFacts.length,3);assert.deepEqual(holderFacts.map(row=>[row.kind,row.state,row.result_version]),[['create','committed',null],['delete','committed',3],['update','cancelled',null]]);assert.equal(holderFacts[1].result_updated_at.toISOString(),'2026-11-13T12:00:00.000Z','restore preserves original DELETE terminal proof independently of parents and snapshots');
    const draftWriteFacts=(await verification.query('SELECT kind,state,request_hash,applied_refs FROM policy_extraction_write_intents WHERE agency_id=$1 ORDER BY kind,state',[taskOriginAgencyId])).rows;
    assert.equal(draftWriteFacts.length,8,'all four command spent/fenced nonces survive source/Draft erasure and encrypted restore');
    for(const row of draftWriteFacts){assert.equal(row.request_hash,row.state==='committed'?'a'.repeat(64):null);assert.deepEqual(row.applied_refs,row.kind==='apply'&&row.state==='committed'?{client:{id:taskOriginClientId,created:false}}:{});}
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('policy.extraction_draft.write_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('policy.extraction_draft.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','policy_extraction_write_intents','SELECT') r,has_table_privilege('ocs_app','policy_extraction_write_intents','INSERT') i")).rows[0],{r:true,i:true});
    await assert.rejects(verification.query("INSERT INTO policy_extraction_write_intents(id,agency_id,actor_id,kind,key_hash,client_id,document_id,draft_id,expected_version,state) SELECT 'f2046000-ffff-4000-8000-000000000001',agency_id,actor_id,kind,key_hash,client_id,document_id,draft_id,expected_version,'cancelled' FROM policy_extraction_write_intents WHERE id='f2046000-0001-4000-8000-000000000001'"),e=>e.code==='23505','restored single ledger primary key excludes opposite facts');
    const noteIntents=(await verification.query("SELECT kind,state,key_hash,request_hash,target_id,record_id FROM claim_note_write_intents WHERE agency_id=$1 ORDER BY kind",[taskOriginAgencyId])).rows;
    assert.equal(noteIntents.length,2,'minimal Note committed and cancelled facts restored');
    assert.equal(noteIntents[0].state,'committed');assert.equal(noteIntents[0].request_hash,'a'.repeat(64));assert.equal(noteIntents[1].state,'cancelled');assert.equal(noteIntents[1].request_hash,null);
    const activationIntents=(await verification.query('SELECT kind,state,target_id,expected_version,target_version,request_hash,workflow_id,workflow_version FROM workflow_activation_write_intents WHERE agency_id=$1 ORDER BY kind,state',[taskOriginAgencyId])).rows;
    assert.equal(activationIntents.length,4,'publish/rollback committed/cancelled facts restored without graph payload or target FK');
    for(const row of activationIntents){assert.equal(row.target_id,row.kind==='publish'?'f2088000-1111-4111-8111-111111111111':'f2088000-2222-4222-8222-222222222222');assert.equal(row.expected_version,row.kind==='publish'?1:2);assert.equal(row.target_version,row.kind==='publish'?null:1);assert.equal(row.request_hash,row.state==='committed'?'a'.repeat(64):null);assert.equal(row.workflow_id,row.state==='committed'?'f2088000-2222-4222-8222-222222222222':null);assert.equal(row.workflow_version,row.state==='committed'?3:null)}
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('agency.workflow.activation_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('agency.workflow.activation_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','workflow_activation_write_intents','SELECT') r,has_table_privilege('ocs_app','workflow_activation_write_intents','INSERT') i")).rows[0],{r:true,i:true});
    const workflowDraftIntents=(await verification.query('SELECT kind,state,target_id,expected_version,request_hash,record_id FROM workflow_draft_write_intents WHERE agency_id=$1 ORDER BY kind,state',[taskOriginAgencyId])).rows;
    assert.equal(workflowDraftIntents.length,4,'create/update committed/cancelled workflow nonces survive encrypted restore without graph payload or target FK');
    for(const row of workflowDraftIntents){assert.equal(row.expected_version,row.kind==='create'?null:2);assert.equal(row.target_id,row.kind==='create'?null:'f2085000-1111-4111-8111-111111111111');assert.equal(row.request_hash,row.state==='committed'?'a'.repeat(64):null);assert.equal(row.record_id,row.state==='cancelled'?null:row.kind==='create'?'f2085000-2222-4222-8222-222222222222':'f2085000-1111-4111-8111-111111111111')}
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('agency.workflow_draft.write_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('agency.workflow_draft.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','workflow_draft_write_intents','SELECT') r,has_table_privilege('ocs_app','workflow_draft_write_intents','INSERT') i")).rows[0],{r:true,i:true});
    const claimTemplateFences=(await verification.query('SELECT key_hash,claim_id,template_id,expected_template_version,expected_claim_version FROM claim_template_artifact_cancellations WHERE agency_id=$1 ORDER BY key_hash',[taskOriginAgencyId])).rows;
    assert.deepEqual(claimTemplateFences,[null,3].map((claimVersion,i)=>({key_hash:String(i+2).repeat(64),claim_id:'f2112000-1111-4111-8111-111111111111',template_id:'f2112000-2222-4222-8222-222222222222',expected_template_version:2,expected_claim_version:claimVersion})),'legacy and reviewed future fences survive encrypted restore without payload or target FK');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_template_artifact_cancellations','SELECT') r,has_table_privilege('ocs_app','claim_template_artifact_cancellations','INSERT') i")).rows[0],{r:true,i:true});
    assert.deepEqual((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('document.template_artifact.creation_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('document.template_artifact.creation_intent_cancelled','{}'::jsonb) safe,public.ocs_audit_changes_are_safe('document.template_artifact.creation_intent_cancelled','{\"content\":\"private\"}'::jsonb) unsafe")).rows[0],{reviewed:true,safe:true,unsafe:false});
    const claimTemplateReceipts=(await verification.query('SELECT key_hash,request_hash,claim_id,template_id,expected_template_version,expected_claim_version,document_id FROM claim_template_artifact_receipts WHERE agency_id=$1 AND document_id<>$2 ORDER BY key_hash',[taskOriginAgencyId,templateClaimArtifactRestoreFixture.document.id])).rows;
    assert.deepEqual(claimTemplateReceipts,[null,3].map((claimVersion,i)=>({key_hash:String(i).repeat(64),request_hash:'a'.repeat(64),claim_id:'f2111000-1111-4111-8111-111111111111',template_id:'f2111000-2222-4222-8222-222222222222',expected_template_version:2,expected_claim_version:claimVersion,document_id:'f2111000-3333-4333-8333-333333333333'})),'legacy and reviewed Claim template receipts survive encrypted restore without target FK, content or raw nonce');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_template_artifact_receipts','SELECT') r,has_table_privilege('ocs_app','claim_template_artifact_receipts','INSERT') i")).rows[0],{r:true,i:true});
    const templateDraftIntents=(await verification.query('SELECT kind,state,target_id,expected_version,request_hash,record_id FROM document_template_draft_write_intents WHERE agency_id=$1 ORDER BY kind,state',[taskOriginAgencyId])).rows;
    assert.equal(templateDraftIntents.length,4,'create/update committed/cancelled template nonces survive encrypted restore without content or mappings or target FK');
    for(const row of templateDraftIntents){assert.equal(row.expected_version,row.kind==='create'?null:2);assert.equal(row.target_id,row.kind==='create'?null:'f2107000-1111-4111-8111-111111111111');assert.equal(row.request_hash,row.state==='committed'?'a'.repeat(64):null);assert.equal(row.record_id,row.state==='cancelled'?null:row.kind==='create'?'f2107000-2222-4222-8222-222222222222':'f2107000-1111-4111-8111-111111111111')}
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('agency.document_template_draft.write_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('agency.document_template_draft.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','document_template_draft_write_intents','SELECT') r,has_table_privilege('ocs_app','document_template_draft_write_intents','INSERT') i")).rows[0],{r:true,i:true});
    const taskIntents=(await verification.query("SELECT kind,state,expected_version,request_hash,record_id,item_id FROM task_write_intents WHERE agency_id=$1 ORDER BY kind",[taskOriginAgencyId])).rows;
    assert.deepEqual(taskIntents,[{kind:'checklist-update',state:'cancelled',expected_version:3,request_hash:null,record_id:null,item_id:'f2072000-2222-4222-8222-222222222222'},{kind:'reopen',state:'committed',expected_version:2,request_hash:'a'.repeat(64),record_id:taskOriginFixtureId,item_id:null},{kind:'update',state:'committed',expected_version:1,request_hash:'a'.repeat(64),record_id:taskOriginFixtureId,item_id:null}],'Task command spent/fenced nonce facts survive encrypted restore without private payload');
    const portalIntents=(await verification.query("SELECT kind,state,request_hash,record_id FROM portal_request_write_intents WHERE agency_id=$1 ORDER BY kind",[taskOriginAgencyId])).rows;
    assert.deepEqual(portalIntents,[{kind:'schedule',state:'cancelled',request_hash:null,record_id:null},{kind:'update',state:'committed',request_hash:'5'.repeat(64),record_id:'f2013000-2222-4222-8222-222222222222'}],'Portal write spent/fenced nonces survive restore without body or parent FK');
    const claimUpdateIntents=(await verification.query('SELECT owner_membership_id,claim_id,client_id,expected_version,state,key_hash,request_hash FROM claim_update_write_intents WHERE agency_id=$1 ORDER BY state',[taskOriginAgencyId])).rows;
    assert.deepEqual(claimUpdateIntents,['cancelled','committed'].map(state=>({owner_membership_id:'71111111-1111-4111-8111-111111111111',claim_id:'d2167000-2222-4222-8222-222222222222',client_id:'d2167000-3333-4333-8333-333333333333',expected_version:3,state,key_hash:(state==='committed'?'1':'2').repeat(64),request_hash:state==='committed'?'a'.repeat(64):null})),'Claim PATCH facts and fences retain opaque parent/version without metadata or relationship payload after fresh encrypted restore');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_update_write_intents','SELECT')r,has_table_privilege('ocs_app','claim_update_write_intents','INSERT')i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('claim.update_intent_cancelled','{}'::jsonb)safe")).rows[0].safe,true);
    const claimCommandIntents=(await verification.query('SELECT owner_membership_id,kind,claim_id,client_id,expected_version,requires_reopen,state,key_hash,request_hash FROM claim_command_write_intents WHERE agency_id=$1 ORDER BY kind,requires_reopen,state',[taskOriginAgencyId])).rows;
    const expectedClaimCommandIntents=[['assign',false],['transition',false],['transition',true]].flatMap(([kind,reopen],i)=>['committed','cancelled'].map((state,n)=>({owner_membership_id:'71111111-1111-4111-8111-111111111111',kind,claim_id:'d2164000-2222-4222-8222-222222222222',client_id:'d2164000-3333-4333-8333-333333333333',expected_version:i+1,requires_reopen:reopen,state,key_hash:String(i*2+n+1).repeat(64),request_hash:state==='committed'?'a'.repeat(64):null}))).sort((a,b)=>a.kind.localeCompare(b.kind)||Number(a.requires_reopen)-Number(b.requires_reopen)||a.state.localeCompare(b.state));
    assert.deepEqual(claimCommandIntents,expectedClaimCommandIntents,'Claim assign/transition/reopen immutable facts and fences survive fresh encrypted restore without reason, transition key or assignment payload');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_command_write_intents','SELECT')r,has_table_privilege('ocs_app','claim_command_write_intents','INSERT')i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('claim.command_intent_cancelled','{}'::jsonb)safe")).rows[0].safe,true);
    const labelRestoreIntents=(await verification.query('SELECT owner_membership_id,membership_id,expected_version,history_version,state,key_hash,request_hash FROM membership_label_restore_intents WHERE agency_id=$1 ORDER BY state',[taskOriginAgencyId])).rows;
    assert.deepEqual(labelRestoreIntents,['cancelled','committed'].map(state=>({owner_membership_id:'71111111-1111-4111-8111-111111111111',membership_id:'d2162000-2222-4222-8222-222222222222',expected_version:3,history_version:2,state,key_hash:(state==='committed'?'1':'2').repeat(64),request_hash:state==='committed'?'a'.repeat(64):null})),'Membership label restore committed/fenced references survive encrypted fresh-cluster restore without private labels');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','membership_label_restore_intents','SELECT') r,has_table_privilege('ocs_app','membership_label_restore_intents','INSERT') i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('agency.membership.label_restore_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    const invitationIntents=(await verification.query('SELECT kind,state,owner_membership_id,draft_id,expected_version,key_hash,request_hash,record_id FROM invitation_draft_write_intents WHERE agency_id=$1 ORDER BY kind,state',[taskOriginAgencyId])).rows;
    const expectedInvitationIntents=['create','update','cancel'].flatMap((kind,i)=>['committed','cancelled'].map((state,n)=>({kind,state,owner_membership_id:'71111111-1111-4111-8111-111111111111',draft_id:kind==='create'?null:'d2160000-2222-4222-8222-222222222222',expected_version:kind==='create'?null:i,key_hash:String(i*2+n+1).repeat(64),request_hash:state==='committed'?'a'.repeat(64):null,record_id:state==='committed'?'d2160000-2222-4222-8222-222222222222':null}))).sort((a,b)=>a.kind.localeCompare(b.kind)||a.state.localeCompare(b.state));
    assert.deepEqual(invitationIntents,expectedInvitationIntents,'All invitation draft command facts/fences survive encrypted fresh-cluster restore without recipient, role, expiry or raw nonce');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','invitation_draft_write_intents','SELECT') r,has_table_privilege('ocs_app','invitation_draft_write_intents','INSERT') i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('agency.invitation_draft.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    const licenseIntents=(await verification.query('SELECT kind,state,owner_membership_id,membership_id,license_id,expected_version,history_version,key_hash,request_hash,record_id FROM adjuster_license_write_intents WHERE agency_id=$1 ORDER BY kind,state',[taskOriginAgencyId])).rows;
    const expectedLicenseIntents=['create','update','restore'].flatMap((kind,i)=>['committed','cancelled'].map((state,n)=>({kind,state,owner_membership_id:'71111111-1111-4111-8111-111111111111',membership_id:'71111111-1111-4111-8111-aaaaaaaaaaaa',license_id:kind==='create'?null:'d2158000-2222-4222-8222-222222222222',expected_version:kind==='create'?null:i,history_version:kind==='restore'?1:null,key_hash:String(i*2+n+1).repeat(64),request_hash:state==='committed'?'a'.repeat(64):null,record_id:state==='committed'?'d2158000-2222-4222-8222-222222222222':null}))).sort((a,b)=>a.kind.localeCompare(b.kind)||a.state.localeCompare(b.state));
    assert.deepEqual(licenseIntents,expectedLicenseIntents,'All three license command references and committed/cancelled facts survive encrypted fresh-cluster restore without region, dates or license payload');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','adjuster_license_write_intents','SELECT') r,has_table_privilege('ocs_app','adjuster_license_write_intents','INSERT') i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('agency.adjuster_license.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    const membershipUpdateIntents=(await verification.query('SELECT state,membership_id,owner_membership_id,expected_version,key_hash,request_hash FROM membership_update_intents WHERE agency_id=$1 ORDER BY expected_version',[taskOriginAgencyId])).rows;
    assert.deepEqual(membershipUpdateIntents,[{state:'committed',membership_id:'71111111-1111-4111-8111-aaaaaaaaaaaa',owner_membership_id:'71111111-1111-4111-8111-111111111111',expected_version:1,key_hash:'3'.repeat(64),request_hash:'b'.repeat(64)},{state:'cancelled',membership_id:'71111111-1111-4111-8111-aaaaaaaaaaaa',owner_membership_id:'71111111-1111-4111-8111-111111111111',expected_version:2,key_hash:'4'.repeat(64),request_hash:null}],'Membership update owned spent/fenced references survive encrypted fresh-cluster restore without labels, roles or status payload');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','membership_update_intents','SELECT') r,has_table_privilege('ocs_app','membership_update_intents','INSERT') i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('agency.membership.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    const clientUpdateIntents=(await verification.query('SELECT state,client_id,expected_version,key_hash,request_hash FROM client_update_intents WHERE agency_id=$1 ORDER BY expected_version',[taskOriginAgencyId])).rows;
    assert.deepEqual(clientUpdateIntents,[{state:'committed',client_id:taskOriginClientId,expected_version:1,key_hash:'1'.repeat(64),request_hash:'a'.repeat(64)},{state:'cancelled',client_id:taskOriginClientId,expected_version:2,key_hash:'2'.repeat(64),request_hash:null}],'Client update spent and fenced keys survive encrypted fresh-cluster restore without profile/contact payload');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','client_update_intents','SELECT') r,has_table_privilege('ocs_app','client_update_intents','INSERT') i")).rows[0],{r:true,i:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_changes_are_safe('client.write_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    const clientReceipt=(await verification.query(`SELECT key_hash,request_hash,client_id FROM client_creation_receipts WHERE agency_id=$1 AND key_hash=repeat('8',64)`,[taskOriginAgencyId])).rows;
    assert.equal(clientReceipt.length,1);assert.equal(clientReceipt[0].request_hash,'9'.repeat(64));assert.equal(typeof clientReceipt[0].client_id,'string');
    assert.deepEqual((await verification.query(`SELECT actor_id,key_hash FROM client_creation_cancellations WHERE agency_id=$1 AND id='d1980000-1111-4111-8111-111111111111'`,[taskOriginAgencyId])).rows,[{actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'7'.repeat(64)}]);
    for(const table of ['claim_update_write_intents','claim_template_artifact_cancellations','claim_template_artifact_receipts','document_template_draft_write_intents','workflow_activation_write_intents','workflow_draft_write_intents','task_write_intents','claim_note_write_intents','policy_extraction_write_intents','client_creation_receipts','client_creation_cancellations','client_update_intents','membership_update_intents','membership_label_restore_intents','claim_command_write_intents','invitation_draft_write_intents','adjuster_license_write_intents','portal_request_write_intents','property_write_intents','policy_write_intents','mortgage_write_intents','policyholder_write_intents']){
      assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app',$1,'UPDATE') u,has_table_privilege('ocs_app',$1,'DELETE') d",[table])).rows[0],{u:false,d:false});
      assert.deepEqual((await verification.query('SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass',[table])).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    }
    const receipt=(await verification.query(`SELECT key_hash,request_hash,task_id FROM task_creation_receipts WHERE agency_id=$1 AND key_hash=repeat('a',64)`,[taskOriginAgencyId])).rows;
    assert.deepEqual(receipt,[{key_hash:'a'.repeat(64),request_hash:'b'.repeat(64),task_id:taskOriginFixtureId}],'spent Task nonce survives encrypted backup/restore independently of snapshots');
    const claimFence=(await verification.query("SELECT client_id,key_hash FROM claim_creation_cancellations WHERE id='d2025000-1111-4111-8111-111111111111'")).rows;assert.deepEqual(claimFence,[{client_id:taskOriginClientId,key_hash:'e'.repeat(64)}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_creation_cancellations','SELECT') read,has_table_privilege('ocs_app','claim_creation_cancellations','INSERT') insert,has_table_privilege('ocs_app','claim_creation_cancellations','UPDATE') update,has_table_privilege('ocs_app','claim_creation_cancellations','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_creation_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('claim.creation_intent_cancelled') allowed,public.ocs_audit_changes_are_safe('claim.creation_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    assert.deepEqual((await verification.query("SELECT client_id,key_hash FROM policy_source_upload_cancellations WHERE id='f2035000-1111-4111-8111-111111111111'")).rows,[{client_id:taskOriginClientId,key_hash:'5'.repeat(64)}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','policy_source_upload_cancellations','SELECT') read,has_table_privilege('ocs_app','policy_source_upload_cancellations','INSERT') insert,has_table_privilege('ocs_app','policy_source_upload_cancellations','UPDATE') update,has_table_privilege('ocs_app','policy_source_upload_cancellations','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='policy_source_upload_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('policy.document.upload_intent_cancelled') allowed,public.ocs_audit_changes_are_safe('policy.document.upload_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    await assert.rejects(verification.query("INSERT INTO policy_source_upload_receipts(agency_id,actor_id,key_hash,request_hash,client_id,document_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('5',64),repeat('6',64),$2,'f2035000-2222-4222-8222-222222222222')",[taskOriginAgencyId,taskOriginClientId]),e=>e.code==='23514');
    assert.deepEqual((await verification.query("SELECT key_hash,request_hash,client_id,document_id FROM policy_source_upload_receipts WHERE agency_id=$1",[taskOriginAgencyId])).rows,[{key_hash:'3'.repeat(64),request_hash:'4'.repeat(64),client_id:taskOriginClientId,document_id:'f2034000-1111-4111-8111-111111111111'}],'upload spent nonce survives encrypted restore independently of response snapshots and Document erasure');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','policy_source_upload_receipts','SELECT') read,has_table_privilege('ocs_app','policy_source_upload_receipts','INSERT') insert,has_table_privilege('ocs_app','policy_source_upload_receipts','UPDATE') update,has_table_privilege('ocs_app','policy_source_upload_receipts','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='policy_source_upload_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query("SELECT key_hash,request_hash,client_id,document_id,draft_id FROM policy_extraction_creation_receipts WHERE agency_id=$1",[taskOriginAgencyId])).rows,[{key_hash:'6'.repeat(64),request_hash:'7'.repeat(64),client_id:taskOriginClientId,document_id:'f2038000-1111-4111-8111-111111111111',draft_id:'f2038000-2222-4222-8222-222222222222'}],'manual draft spent nonce survives encrypted restore without source/draft or candidate payload');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','policy_extraction_creation_receipts','SELECT') read,has_table_privilege('ocs_app','policy_extraction_creation_receipts','INSERT') insert,has_table_privilege('ocs_app','policy_extraction_creation_receipts','UPDATE') update,has_table_privilege('ocs_app','policy_extraction_creation_receipts','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='policy_extraction_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query("SELECT key_hash,client_id,document_id FROM policy_extraction_creation_cancellations WHERE agency_id=$1",[taskOriginAgencyId])).rows,[{key_hash:'8'.repeat(64),client_id:taskOriginClientId,document_id:'f2038000-1111-4111-8111-111111111111'}],'manual draft future fence survives encrypted restore independently of source erasure');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','policy_extraction_creation_cancellations','SELECT') read,has_table_privilege('ocs_app','policy_extraction_creation_cancellations','INSERT') insert,has_table_privilege('ocs_app','policy_extraction_creation_cancellations','UPDATE') update,has_table_privilege('ocs_app','policy_extraction_creation_cancellations','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='policy_extraction_creation_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.equal((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('policy.extraction_draft.creation_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('policy.extraction_draft.creation_intent_cancelled','{}'::jsonb) safe")).rows[0].safe,true);
    await assert.rejects(verification.query("INSERT INTO policy_extraction_creation_receipts(agency_id,actor_id,key_hash,request_hash,client_id,document_id,draft_id) VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('8',64),repeat('a',64),$2,'f2038000-1111-4111-8111-111111111111','f2039000-2222-4222-8222-222222222222')",[taskOriginAgencyId,taskOriginClientId]),e=>e.code==='23514');
    await assert.rejects(verification.query("INSERT INTO policy_extraction_creation_cancellations(id,agency_id,actor_id,key_hash,client_id,document_id) VALUES('f2039000-3333-4333-8333-333333333333',$1,'81111111-1111-4111-8111-111111111111',repeat('6',64),$2,'f2038000-1111-4111-8111-111111111111')",[taskOriginAgencyId,taskOriginClientId]),e=>e.code==='23514');
    const claimReceipt=(await verification.query("SELECT key_hash,request_hash,client_id,claim_id FROM claim_creation_receipts WHERE agency_id=$1",[taskOriginAgencyId])).rows;
    assert.equal(claimReceipt.length,1);assert.equal(claimReceipt[0].key_hash,'c'.repeat(64));assert.equal(claimReceipt[0].request_hash,'d'.repeat(64));
    const restoredClaim=(await verification.query('SELECT id,client_id FROM claims WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,claimReceipt[0].claim_id])).rows[0];assert.ok(restoredClaim);assert.equal(restoredClaim.client_id,claimReceipt[0].client_id);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_creation_receipts','SELECT') read,has_table_privilege('ocs_app','claim_creation_receipts','INSERT') insert,has_table_privilege('ocs_app','claim_creation_receipts','UPDATE') update,has_table_privilege('ocs_app','claim_creation_receipts','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query('SELECT ticket_id,body,author_actor_id,author_membership_id FROM agency_support_ticket_comments WHERE agency_id=$1',[taskOriginAgencyId])).rows,[{ticket_id:'d2189000-1111-4111-8111-111111111111',body:'Synthetic <script>restore comment</script>',author_actor_id:'81111111-1111-4111-8111-111111111111',author_membership_id:'71111111-1111-4111-8111-111111111111'}]);
    const restoredCommentIntents=(await verification.query('SELECT state,ticket_id,expected_version,record_id,key_hash,request_hash FROM support_comment_write_intents WHERE agency_id=$1 ORDER BY state',[taskOriginAgencyId])).rows;
    assert.deepEqual(restoredCommentIntents,['cancelled','committed'].map(state=>({state,ticket_id:'d2189000-1111-4111-8111-111111111111',expected_version:1,record_id:state==='committed'?'d2189000-2222-4222-8222-222222222222':null,key_hash:(state==='committed'?'1':'2').repeat(64),request_hash:state==='committed'?'a'.repeat(64):null})));
    for(const table of['agency_support_ticket_comments','support_comment_write_intents']){
      assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app',$1,'SELECT') read,has_table_privilege('ocs_app',$1,'INSERT') insert,has_table_privilege('ocs_app',$1,'UPDATE') update,has_table_privilege('ocs_app',$1,'DELETE') delete",[table])).rows[0],{read:true,insert:true,update:false,delete:false});
      assert.deepEqual((await verification.query('SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass',[table])).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    }
    for(const event of['support_ticket.comment_created','support_ticket.comment_intent_cancelled'])assert.deepEqual((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed($1) reviewed,public.ocs_audit_changes_are_safe($1,'{}'::jsonb) safe,public.ocs_audit_changes_are_safe($1,'{\"body\":\"PRIVATE\"}'::jsonb) unsafe",[event])).rows[0],{reviewed:true,safe:true,unsafe:false});
    assert.deepEqual((await verification.query('SELECT ticket_id,expected_version,requires_assign,state,key_hash,request_hash FROM support_update_write_intents WHERE agency_id=$1 ORDER BY state',[taskOriginAgencyId])).rows,['cancelled','committed'].map(state=>({ticket_id:'d2186000-2222-4222-8222-222222222222',expected_version:3,requires_assign:state==='committed',state,key_hash:(state==='committed'?'1':'2').repeat(64),request_hash:state==='committed'?'a'.repeat(64):null})));
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','support_update_write_intents','SELECT') read,has_table_privilege('ocs_app','support_update_write_intents','INSERT') insert,has_table_privilege('ocs_app','support_update_write_intents','UPDATE') update,has_table_privilege('ocs_app','support_update_write_intents','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='support_update_write_intents'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('support_ticket.update_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('support_ticket.update_intent_cancelled','{}'::jsonb) safe,public.ocs_audit_changes_are_safe('support_ticket.update_intent_cancelled','{\"subject\":\"PRIVATE\"}'::jsonb) unsafe")).rows[0],{reviewed:true,safe:true,unsafe:false});
    assert.deepEqual((await verification.query('SELECT id,actor_id,key_hash,claim_id FROM support_ticket_creation_cancellations WHERE agency_id=$1',[taskOriginAgencyId])).rows,[{id:'d2183000-1111-4111-8111-111111111111',actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'c'.repeat(64),claim_id:null}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','support_ticket_creation_cancellations','SELECT') read,has_table_privilege('ocs_app','support_ticket_creation_cancellations','INSERT') insert,has_table_privilege('ocs_app','support_ticket_creation_cancellations','UPDATE') update,has_table_privilege('ocs_app','support_ticket_creation_cancellations','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='support_ticket_creation_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query('SELECT id,actor_id,key_hash,claim_id FROM claim_document_metadata_creation_cancellations WHERE agency_id=$1',[taskOriginAgencyId])).rows,[{id:'d2193000-3333-4333-8333-333333333333',actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'c'.repeat(64),claim_id:'d2193000-1111-4111-8111-111111111111'}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_document_metadata_creation_cancellations','SELECT') read,has_table_privilege('ocs_app','claim_document_metadata_creation_cancellations','INSERT') insert,has_table_privilege('ocs_app','claim_document_metadata_creation_cancellations','UPDATE') update,has_table_privilege('ocs_app','claim_document_metadata_creation_cancellations','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_document_metadata_creation_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query("SELECT public.ocs_audit_event_type_is_reviewed('document.metadata_creation_intent_cancelled') reviewed,public.ocs_audit_changes_are_safe('document.metadata_creation_intent_cancelled','{}'::jsonb) empty,public.ocs_audit_changes_are_safe('document.metadata_creation_intent_cancelled','{\"fileName\":\"PRIVATE\"}'::jsonb) payload")).rows[0],{reviewed:true,empty:true,payload:false});
    assert.deepEqual((await verification.query('SELECT actor_id,key_hash,request_hash,claim_id,document_id FROM claim_document_metadata_creation_receipts WHERE agency_id=$1',[taskOriginAgencyId])).rows,[{actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'a'.repeat(64),request_hash:'b'.repeat(64),claim_id:'d2192000-1111-4111-8111-111111111111',document_id:'d2192000-2222-4222-8222-222222222222'}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_document_metadata_creation_receipts','SELECT') read,has_table_privilege('ocs_app','claim_document_metadata_creation_receipts','INSERT') insert,has_table_privilege('ocs_app','claim_document_metadata_creation_receipts','UPDATE') update,has_table_privilege('ocs_app','claim_document_metadata_creation_receipts','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_document_metadata_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query('SELECT actor_id,key_hash,request_hash,ticket_id FROM support_ticket_creation_receipts WHERE agency_id=$1',[taskOriginAgencyId])).rows,[{actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'a'.repeat(64),request_hash:'b'.repeat(64),ticket_id:'d2182000-1111-4111-8111-111111111111'}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','support_ticket_creation_receipts','SELECT') read,has_table_privilege('ocs_app','support_ticket_creation_receipts','INSERT') insert,has_table_privilege('ocs_app','support_ticket_creation_receipts','UPDATE') update,has_table_privilege('ocs_app','support_ticket_creation_receipts','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='support_ticket_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    const exportReceipts=(await verification.query('SELECT operation,key_hash,request_hash,record_id FROM claim_export_creation_receipts WHERE agency_id=$1 ORDER BY operation',[taskOriginAgencyId])).rows;
    assert.deepEqual(exportReceipts,['claim-export-job.create','claim-export.create'].map(operation=>({operation,key_hash:'e'.repeat(64),request_hash:'f'.repeat(64),record_id:'d2174000-1111-4111-8111-111111111111'})),'spent export nonces survive restore without artifacts or response snapshots');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','claim_export_creation_receipts','SELECT') read,has_table_privilege('ocs_app','claim_export_creation_receipts','INSERT') insert,has_table_privilege('ocs_app','claim_export_creation_receipts','UPDATE') update,has_table_privilege('ocs_app','claim_export_creation_receipts','DELETE') delete")).rows[0],{read:true,insert:true,update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='claim_export_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    const checklistReceipt=(await verification.query(`SELECT key_hash,request_hash,task_id,item_id FROM task_checklist_creation_receipts WHERE agency_id=$1 AND key_hash=repeat('d',64)`,[taskOriginAgencyId])).rows;
    assert.deepEqual(checklistReceipt,[{key_hash:'d'.repeat(64),request_hash:'e'.repeat(64),task_id:taskOriginFixtureId,item_id:'d1941000-1111-4111-8111-111111111111'}],'spent Checklist nonce survives encrypted backup/restore independently of snapshots');
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','task_checklist_creation_receipts','UPDATE') update,has_table_privilege('ocs_app','task_checklist_creation_receipts','DELETE') delete")).rows[0],{update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='task_checklist_creation_receipts'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    assert.deepEqual((await verification.query("SELECT agency_id,actor_id,key_hash,task_id FROM task_checklist_creation_cancellations WHERE id='d1942000-1111-4111-8111-111111111111'")).rows,[{agency_id:taskOriginAgencyId,actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'f'.repeat(64),task_id:taskOriginFixtureId}]);
    assert.deepEqual((await verification.query("SELECT has_table_privilege('ocs_app','task_checklist_creation_cancellations','UPDATE') update,has_table_privilege('ocs_app','task_checklist_creation_cancellations','DELETE') delete")).rows[0],{update:false,delete:false});
    assert.deepEqual((await verification.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='task_checklist_creation_cancellations'::regclass")).rows[0],{relrowsecurity:true,relforcerowsecurity:true});
    const agencyTaskFence=(await verification.query("SELECT claim_id,client_id,key_hash FROM task_creation_cancellations WHERE id='f2078000-1111-4111-8111-111111111111'")).rows;
    assert.deepEqual(agencyTaskFence,[{claim_id:null,client_id:null,key_hash:'2078'.repeat(16)}],'restore preserves a parentless agency Task future fence');
    assert.equal((await verification.query("SELECT has_table_privilege('ocs_app','task_creation_cancellations','UPDATE') allowed")).rows[0].allowed,false);
    assert.equal((await verification.query("SELECT relforcerowsecurity FROM pg_class WHERE oid='task_creation_cancellations'::regclass")).rows[0].relforcerowsecurity,true);
    const clientTaskFence=(await verification.query("SELECT claim_id,client_id,key_hash FROM task_creation_cancellations WHERE id='f2020000-1111-4111-8111-111111111111'")).rows;
    assert.equal(clientTaskFence.length,1,'restore preserves direct Client future fence');assert.equal(clientTaskFence[0].claim_id,null);assert.equal(clientTaskFence[0].client_id,taskOriginClientId);assert.equal(clientTaskFence[0].key_hash,'b'.repeat(64));
    const cancellation=(await verification.query(`SELECT agency_id,actor_id,key_hash FROM task_creation_cancellations WHERE id='d1937000-1111-4111-8111-111111111111'`)).rows;
    assert.deepEqual(cancellation,[{agency_id:taskOriginAgencyId,actor_id:'81111111-1111-4111-8111-111111111111',key_hash:'c'.repeat(64)}],'cancelled Task creation nonce survives restore independently of Task content');
    assert.equal((await verification.query("SELECT has_table_privilege('ocs_app','task_creation_cancellations','DELETE') AS allowed")).rows[0].allowed,false,'restored web role cannot retire a cancellation fence');
    const restoredTaskOrigin=(await verification.query('SELECT source_task_id,source_task_version,client_id,claim_id FROM approval_requests WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,taskApprovalFixtureId])).rows;
    assert.deepEqual(restoredTaskOrigin,[{source_task_id:taskOriginFixtureId,source_task_version:1,client_id:taskOriginClientId,claim_id:null}],'typed Task source and direct-client parent survive restore');
    await assert.rejects(verification.query('UPDATE approval_requests SET source_task_version=2 WHERE agency_id=$1 AND id=$2',[taskOriginAgencyId,taskApprovalFixtureId]),error=>error.code==='23514');
    const claimOrigin=(await verification.query(`SELECT a.claim_id,a.source_task_id,a.source_task_version,a.client_id,t.claim_id AS source_claim_id FROM approval_requests a JOIN tasks t ON t.agency_id=a.agency_id AND t.id=a.source_task_id WHERE a.id='a1876000-1111-4111-8111-111111111111'`)).rows[0];
    assert.ok(claimOrigin?.claim_id);assert.equal(claimOrigin.claim_id,claimOrigin.source_claim_id);assert.equal(claimOrigin.source_task_version,1);assert.equal(claimOrigin.client_id,null);
    await assert.rejects(verification.query("UPDATE approval_requests SET claim_id=NULL WHERE id='a1876000-1111-4111-8111-111111111111'"),error=>error.code==='23514');
    const replacement=(await verification.query("SELECT replaces_approval_id,source_task_id,source_task_version,client_id,status,version FROM approval_requests WHERE agency_id=$1 AND id='a1868000-1111-4111-8111-111111111111'",[taskOriginAgencyId])).rows;
    assert.deepEqual(replacement,[{replaces_approval_id:taskApprovalFixtureId,source_task_id:taskOriginFixtureId,source_task_version:2,client_id:taskOriginClientId,status:'draft',version:1}],'explicit replacement lineage and fresh review state survive restore');
    await assert.rejects(verification.query("UPDATE approval_requests SET replaces_approval_id=NULL WHERE agency_id=$1 AND id='a1868000-1111-4111-8111-111111111111'",[taskOriginAgencyId]),error=>error.code==='23514');
    await assert.rejects(verification.query(`INSERT INTO approval_requests(id,agency_id,action_type,title,preview,created_by,source_task_id,source_task_version,client_id,replaces_approval_id)
      SELECT 'a1868000-1111-4111-8111-222222222222',agency_id,action_type,title,preview,created_by,source_task_id,source_task_version,client_id,replaces_approval_id FROM approval_requests WHERE agency_id=$1 AND id='a1868000-1111-4111-8111-111111111111'`,[taskOriginAgencyId]),error=>error.code==='23505');
    const restoredScheduledSource=(await verification.query("SELECT source_task_id,source_version,client_id,status FROM agency_automation_scheduled_actions WHERE agency_id=$1 AND id='b1865000-1111-4111-8111-111111111111'",[taskOriginAgencyId])).rows;
    assert.deepEqual(restoredScheduledSource,[{source_task_id:taskOriginFixtureId,source_version:1,client_id:taskOriginClientId,status:'queued'}],'typed scheduled Task source and parent survive restore');
    await assert.rejects(verification.query("UPDATE agency_automation_scheduled_actions SET source_version=2 WHERE agency_id=$1 AND id='b1865000-1111-4111-8111-111111111111'",[taskOriginAgencyId]),error=>error.code==='23514');
    const claimScheduled=(await verification.query("SELECT source_task_id,source_version,client_id,event_type,event_data->>'claimId' AS claim_id,status FROM agency_automation_scheduled_actions WHERE id='b1878000-1111-4111-8111-111111111111'")).rows[0];
    assert.equal(claimScheduled.source_task_id,null);assert.equal(claimScheduled.source_version,1);assert.equal(claimScheduled.client_id,null);assert.equal(claimScheduled.claim_id,claimOrigin.claim_id);assert.equal(claimScheduled.status,'queued');
    await assert.rejects(verification.query("UPDATE agency_automation_scheduled_actions SET source_version=2 WHERE id='b1878000-1111-4111-8111-111111111111'"),error=>error.code==='23514');
    functionAvailable = (await verification.query("SELECT to_regprocedure('app_lock_auth_session(bytea)') IS NOT NULL AS available")).rows[0].available;
    keyRegistrationFunctionAvailable=(await verification.query("SELECT to_regprocedure('app_register_contact_challenge_keyring(bytea,text[],bytea[],text)') IS NOT NULL AS available")).rows[0].available;
    restoredKeyRegistry=(await verification.query('SELECT key_id,key_commitment FROM contact_challenge_key_registry WHERE key_id=$1',[keyRegistryFixtureId])).rows;
    restoredKeyEvents=(await verification.query('SELECT event_type,operator_id,reason_code,provider_kind FROM contact_challenge_key_registry_events WHERE key_id=$1 ORDER BY event_type',[keyRegistryFixtureId])).rows;
    restoredKeyRequest=(await verification.query('SELECT id,requester_id,key_ids,reason_code,status,version FROM contact_challenge_key_registration_requests WHERE id=$1',[keyRequestFixtureId])).rows;
    restoredKeyRequestEvents=(await verification.query('SELECT actor_principal_id,event_type,prior_status,next_status,next_version FROM contact_challenge_key_registration_events WHERE request_id=$1 ORDER BY next_version',[keyRequestFixtureId])).rows;
    await verification.query('BEGIN');
    await assert.rejects(verification.query('UPDATE contact_challenge_key_registry SET key_commitment=$2 WHERE key_id=$1',[keyRegistryFixtureId,randomBytes(32)]),error=>error.code==='55000');
    await verification.query('ROLLBACK');
    await verification.query('BEGIN');
    await assert.rejects(verification.query("UPDATE contact_challenge_key_registration_events SET event_type='rejected' WHERE request_id=$1",[keyRequestFixtureId]),error=>error.code==='55000');
    await verification.query('ROLLBACK');
    await verification.query('BEGIN');
    await assert.rejects(verification.query("DELETE FROM contact_challenge_key_registry_events WHERE key_id=$1",[keyRegistryFixtureId]),error=>error.code==='55000');
    await verification.query('ROLLBACK');
  } finally {
    await verification.end();
  }
  assert.equal(functionAvailable, true, 'the restored database must contain the session-lock security function');
  assert.equal(keyRegistrationFunctionAvailable,true,'the lower-level key registration transition remains present for nested security-definer use');
  assert.deepEqual(restoredKeyRegistry,[{key_id:keyRegistryFixtureId,key_commitment:keyRegistryFixtureCommitment}],'key commitment tombstones survive restore byte-for-byte');
  assert.deepEqual(restoredKeyEvents,[
    {event_type:'key_id_reuse_rejected',operator_id:keyRegistryFixtureOperatorId,reason_code:'planned_rotation',provider_kind:'local-environment'},
    {event_type:'key_registered',operator_id:keyRegistryFixtureOperatorId,reason_code:'initial_setup',provider_kind:'local-environment'},
  ],'key change audit events survive restore');
  assert.deepEqual(restoredKeyRequest,[{id:keyRequestFixtureId,requester_id:keyRegistryFixtureOperatorId,key_ids:[keyRegistryFixtureId],reason_code:'initial_setup',status:'requested',version:1}], 'the pending two-person request survives restore');
  assert.deepEqual(restoredKeyRequestEvents,[{actor_principal_id:keyRegistryFixtureOperatorId,event_type:'requested',prior_status:null,next_status:'requested',next_version:1}], 'the request audit trail survives restore and remains append-only');
  const restoredAppUrl = new URL(restoreAppUrl);
  restoredAppUrl.pathname = `/${restoreName}`;
  const application = new Client({ connectionString: restoredAppUrl.href, application_name: 'ocs-backup-rehearsal-app-check' });
  try {
    await application.connect();
    const role = (await application.query('SELECT current_user AS role,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.deepEqual(role, { role: 'ocs_app', rolsuper: false, rolbypassrls: false }, 'restored app credentials must remain least-privileged');
    const versionViewOwner=(await application.query("SELECT r.rolname,r.rolsuper,r.rolbypassrls,c.reloptions FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner WHERE c.oid='document_version_metadata'::regclass")).rows[0];
    assert.deepEqual(versionViewOwner,{rolname:'ocs_backup_retention_guard',rolsuper:false,rolbypassrls:false,reloptions:['security_barrier=true']},'restored projection retains its RLS-bound owner and security barrier');
    const versionViewPrivileges=(await application.query("SELECT has_table_privilege(current_user,'document_version_metadata','SELECT') AS metadata,has_table_privilege(current_user,'document_versions','SELECT') AS private,has_table_privilege(current_user,'document_version_metadata','UPDATE') AS write")).rows[0];
    assert.deepEqual(versionViewPrivileges,{metadata:true,private:false,write:false},'restored history grants expose only read-only metadata');
    await assert.rejects(application.query('SELECT storage_key FROM document_version_metadata'),error=>error.code==='42703');
    await application.query('BEGIN');
    await application.query("SELECT set_config('ocs.agency_id',$1,true)",[taskOriginAgencyId]);
    await application.query("SELECT set_config('ocs.actor_id','81111111-1111-4111-8111-111111111111',true)");
    for(const artifact of documentVersionRestoreRows){const exact=(await application.query('SELECT artifact_id,storage_key,content_sha256,byte_size,scan_outcome FROM app_read_document_version_content($1,$2)',[documentVersionRestoreId,artifact.id])).rows;assert.equal(exact.length,1);assert.equal(exact[0].artifact_id,artifact.id);assert.equal(exact[0].storage_key,artifact.storage_key);assert.equal(exact[0].content_sha256,artifact.content_sha256);assert.equal(exact[0].scan_outcome,'clean');}
    assert.equal((await application.query('SELECT * FROM app_read_document_version_content($1,$2)',[documentVersionRestoreId,'a2208000-1111-4111-8111-111111111111'])).rowCount,0);
    assert.deepEqual((await application.query("SELECT has_function_privilege(current_user,'app_read_document_version_content(uuid,uuid)','EXECUTE') app,has_function_privilege('ocs_scanner','app_read_document_version_content(uuid,uuid)','EXECUTE') scanner,has_table_privilege(current_user,'document_version_scan_results','SELECT') ledger")).rows[0],{app:true,scanner:false,ledger:false});
    assert.equal((await application.query('SELECT count(*)::int n FROM document_version_receive_receipts WHERE document_id=$1',[documentVersionRestoreId])).rows[0].n,1,'restored owner sees its minimal spent nonce');
    await application.query('SAVEPOINT receipt_actor');
    await application.query("SELECT set_config('ocs.actor_id','82111111-1111-4111-8111-111111111111',true)");
    assert.equal((await application.query('SELECT count(*)::int n FROM document_version_receive_receipts WHERE document_id=$1',[documentVersionRestoreId])).rows[0].n,0,'restored receipt RLS isolates another actor in the same agency');
    await assert.rejects(application.query("INSERT INTO document_version_receive_receipts(agency_id,actor_id,key_hash,request_hash,document_id,artifact_id)VALUES($1,'81111111-1111-4111-8111-111111111111',repeat('f',64),repeat('e',64),$2,$3)",[taskOriginAgencyId,documentVersionRestoreId,documentVersionRestoreRows[1].id]),error=>error.code==='42501');
    await application.query('ROLLBACK TO SAVEPOINT receipt_actor');
    assert.equal((await application.query('SELECT count(*)::int n FROM document_version_creation_cancellations WHERE document_id=$1',[documentVersionRestoreId])).rows[0].n,1);
    await application.query('SAVEPOINT version_fence_actor');await application.query("SELECT set_config('ocs.actor_id','82111111-1111-4111-8111-111111111111',true)");
    assert.equal((await application.query('SELECT count(*)::int n FROM document_version_creation_cancellations WHERE document_id=$1',[documentVersionRestoreId])).rows[0].n,0);
    await assert.rejects(application.query("INSERT INTO document_version_creation_cancellations(id,agency_id,actor_id,claim_id,document_id,key_hash) VALUES(gen_random_uuid(),$1,'81111111-1111-4111-8111-111111111111','61111111-1111-4111-8111-111111111111',$2,repeat('f',64))",[taskOriginAgencyId,documentVersionRestoreId]),error=>error.code==='42501');
    await application.query('ROLLBACK TO SAVEPOINT version_fence_actor');
    assert.equal((await application.query("SELECT count(*)::int n FROM pg_constraint WHERE conrelid='document_version_receive_receipts'::regclass AND contype='f' AND confrelid IN('documents'::regclass,'document_versions'::regclass)")).rows[0].n,0,'spent receipt identity never blocks authorized target erasure');
    const versionMetadata=(await application.query('SELECT id,is_current FROM document_version_metadata WHERE document_id=$1 ORDER BY blob_ordinal',[documentVersionRestoreId])).rows;
    assert.deepEqual(versionMetadata,documentVersionRestoreRows.map((v,i)=>({id:v.id,is_current:i===1})),'restored view resolves both observations and current reference');
    assert.equal((await application.query('SELECT id FROM document_version_metadata WHERE agency_id<>$1',[taskOriginAgencyId])).rowCount,0,'restored view preserves tenant RLS');
    for(const artifact of documentVersionRestoreRows)assert.equal((await application.query('SELECT app_storage_reference_removal_allowed($1,$2) AS allowed',[taskOriginAgencyId,artifact.storage_key])).rows[0].allowed,false,'restored gate protects both historical and current referenced bytes');
    const orphanKey=taskOriginAgencyId+'/d2203000-1111-4111-8111-111111111111/'+('c'.repeat(64))+'.quarantine';
    assert.equal((await application.query('SELECT app_storage_reference_removal_allowed($1,$2) AS allowed',[taskOriginAgencyId,orphanKey])).rows[0].allowed,true,'restored gate can authorize a genuinely unreferenced object, without creating a deletion effect');
    const referenceGateOwner=(await application.query("SELECT r.rolname,r.rolsuper,r.rolbypassrls,p.prosecdef FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid='app_storage_reference_removal_allowed(uuid,text)'::regprocedure")).rows[0];
    assert.deepEqual(referenceGateOwner,{rolname:'ocs_backup_retention_guard',rolsuper:false,rolbypassrls:false,prosecdef:true});
    assert.equal((await application.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname IN('document_incoming_storage_reference','version_incoming_storage_reference','export_incoming_storage_reference') AND tgenabled='O'")).rows[0].n,3,'all incoming reference fences survive restore');
    await application.query('ROLLBACK');
    const registryPrivileges=(await application.query(`SELECT has_table_privilege(current_user,'contact_challenge_key_registry','SELECT') AS can_read_registry,
      has_table_privilege(current_user,'contact_challenge_key_registry_events','SELECT') AS can_read_events,
      has_table_privilege(current_user,'contact_challenge_key_registry_events','INSERT') AS can_write_events,
      has_function_privilege(current_user,'app_register_contact_challenge_keyring(bytea,text[],bytea[],text)','EXECUTE') AS can_use_transition,
      has_function_privilege(current_user,'app_request_contact_key_registration(bytea,uuid,text[],bytea[],text,bytea,bytea,uuid)','EXECUTE') AS can_request,
      has_function_privilege(current_user,'app_list_contact_key_registration_requests(bytea)','EXECUTE') AS can_list,
      has_function_privilege(current_user,'app_review_contact_key_registration(bytea,uuid,integer,text,text,text[],bytea[],uuid)','EXECUTE') AS can_review,
      has_function_privilege(current_user,'app_cancel_contact_key_registration(bytea,uuid,integer,uuid)','EXECUTE') AS can_cancel`)).rows[0];
    assert.deepEqual(registryPrivileges,{can_read_registry:false,can_read_events:false,can_write_events:false,can_use_transition:false,can_request:true,can_list:true,can_review:true,can_cancel:true},'restore preserves the two-person key registry privilege boundaries');
    const unauthenticatedRequest=(await application.query('SELECT outcome FROM app_request_contact_key_registration($1,$2,$3::text[],$4::bytea[],$5,$6,$7,$8)',[Buffer.alloc(32),'91111111-1111-4111-8111-555555555556',[],[],'recovery_restore',Buffer.alloc(32,1),Buffer.alloc(32,2),'91111111-1111-4111-8111-555555555557'])).rows[0].outcome;
    assert.equal(unauthenticatedRequest,'forbidden','restored request transition still requires a verified operator session');
    const unauthenticatedCancellation=(await application.query('SELECT outcome FROM app_cancel_contact_key_registration($1,$2,1,$3)',[Buffer.alloc(32),keyRequestFixtureId,'91111111-1111-4111-8111-555555555558'])).rows[0].outcome;
    assert.equal(unauthenticatedCancellation,'forbidden','restored cancellation still requires a verified operator session');
    const withoutAgencyContext = await application.query(`SELECT
        (SELECT count(*) FROM clients) AS clients,
        (SELECT count(*) FROM claims) AS claims,
        (SELECT count(*) FROM documents) AS documents`);
    assert.deepEqual(withoutAgencyContext.rows[0], { clients: '0', claims: '0', documents: '0' }, 'restored RLS denies client, claim, and document records when no verified agency context exists');
    await application.query('BEGIN');
    await application.query("SELECT set_config('ocs.agency_id',$1,true)", ['11111111-1111-4111-8111-111111111111']);
    assert.equal(Number((await application.query('SELECT count(*) FROM portal_request_write_intents')).rows[0].count),0,'restored nonce RLS requires actor context');
    assert.equal(Number((await application.query('SELECT count(*) FROM policy_extraction_write_intents')).rows[0].count),0,'restored Draft command actor/agency RLS');
    for(const table of ['property_write_intents','policy_write_intents','mortgage_write_intents','policyholder_write_intents'])assert.equal(Number((await application.query('SELECT count(*) FROM '+table)).rows[0].count),0,'restored actor/agency RLS for asset facts');
    await application.query("SELECT set_config('ocs.actor_id',$1,true)",['81111111-1111-4111-8111-111111111111']);
    assert.equal(Number((await application.query('SELECT count(*) FROM portal_request_write_intents')).rows[0].count),2,'restored owner sees only own minimal facts');
    assert.equal(Number((await application.query('SELECT count(*) FROM policy_extraction_write_intents')).rows[0].count),8,'restored Draft command actor/agency RLS');
    for(const table of ['property_write_intents','policy_write_intents','mortgage_write_intents','policyholder_write_intents'])assert.equal(Number((await application.query('SELECT count(*) FROM '+table)).rows[0].count),table==='policyholder_write_intents'?3:2,'restored actor/agency RLS for asset facts');
    await application.query("SELECT set_config('ocs.actor_id',$1,true)",['81111111-1111-4111-8111-222222222222']);
    assert.equal(Number((await application.query('SELECT count(*) FROM portal_request_write_intents')).rows[0].count),0,'restored nonce RLS hides another actor facts');
    assert.equal(Number((await application.query('SELECT count(*) FROM policy_extraction_write_intents')).rows[0].count),0,'restored Draft command actor/agency RLS');
    for(const table of ['property_write_intents','policy_write_intents','mortgage_write_intents','policyholder_write_intents'])assert.equal(Number((await application.query('SELECT count(*) FROM '+table)).rows[0].count),0,'restored actor/agency RLS for asset facts');
    await application.query("SELECT set_config('ocs.actor_id','',true)");
    const ownClient = Number((await application.query('SELECT count(*) FROM clients WHERE id=$1', ['21111111-1111-4111-8111-111111111111'])).rows[0].count);
    const foreignClient = Number((await application.query('SELECT count(*) FROM clients WHERE id=$1', ['21111111-1111-4111-8111-222222222222'])).rows[0].count);
    const ownClaim = Number((await application.query('SELECT count(*) FROM claims WHERE id=$1', ['61111111-1111-4111-8111-111111111111'])).rows[0].count);
    const foreignClaim = Number((await application.query('SELECT count(*) FROM claims WHERE id=$1', ['61111111-1111-4111-8111-222222222222'])).rows[0].count);
    const ownDocument = Number((await application.query('SELECT count(*) FROM documents WHERE id=$1', ['a1111111-1111-4111-8111-111111111111'])).rows[0].count);
    const foreignDocument = Number((await application.query('SELECT count(*) FROM documents WHERE agency_id=$1', ['11111111-1111-4111-8111-222222222222'])).rows[0].count);
    const deletedClientState = (await application.query('SELECT status FROM clients WHERE id=$1', [deletedFixtureId])).rows[0]?.status;
    const deletedClientVisibleInActiveList = Number((await application.query("SELECT count(*) FROM clients WHERE id=$1 AND status <> 'deleted'", [deletedFixtureId])).rows[0].count);
    assert.equal(ownClient, 1, 'restored RLS exposes the fixture owned by the current agency context');
    assert.equal(foreignClient, 0, 'restored RLS continues to hide a second agency fixture');
    assert.equal(ownClaim, 1, 'restored RLS exposes the claim owned by the current agency context');
    assert.equal(foreignClaim, 0, 'restored RLS hides a claim owned by a second agency');
    assert.equal(ownDocument, 1, 'restored RLS exposes a document linked to the current agency claim');
    assert.equal(foreignDocument, 0, 'restored RLS hides documents owned by a second agency');
    assert.equal(deletedClientState, 'deleted', 'restore preserves the soft-deletion marker for the synthetic fixture');
    assert.equal(deletedClientVisibleInActiveList, 0, 'the deleted fixture remains excluded from active client projections');
    await application.query('ROLLBACK');
    await application.query('BEGIN');
    await application.query("SELECT set_config('ocs.agency_id',$1,true)", ['11111111-1111-4111-8111-222222222222']);
    const secondTenantClaim = Number((await application.query('SELECT count(*) FROM claims WHERE id=$1', ['61111111-1111-4111-8111-222222222222'])).rows[0].count);
    const firstTenantClaim = Number((await application.query('SELECT count(*) FROM claims WHERE id=$1', ['61111111-1111-4111-8111-111111111111'])).rows[0].count);
    const firstTenantDocument = Number((await application.query('SELECT count(*) FROM documents WHERE id=$1', ['a1111111-1111-4111-8111-111111111111'])).rows[0].count);
    const foreignDeletedClient = Number((await application.query('SELECT count(*) FROM clients WHERE id=$1', [deletedFixtureId])).rows[0].count);
    assert.equal(Number((await application.query('SELECT count(*) FROM approval_requests WHERE id=$1',[taskApprovalFixtureId])).rows[0].count),0,'restored typed Task approvals remain isolated from the other tenant');
    assert.equal(Number((await application.query("SELECT count(*) FROM approval_requests WHERE id='a1868000-1111-4111-8111-111111111111'")).rows[0].count),0,'restored replacement successor remains isolated from the other tenant');
    assert.equal(secondTenantClaim, 1, 'a different verified agency context exposes only its own claim');
    assert.equal(firstTenantClaim, 0, 'the second agency cannot read the first agency claim');
    assert.equal(firstTenantDocument, 0, 'the second agency cannot read a document linked to the first agency claim');
    assert.equal(foreignDeletedClient, 0, 'a second agency cannot read another tenant\'s deleted fixture');
    await application.query('ROLLBACK');
  } finally {
    await application.end();
  }
  // Baseline rows/catalog and private bytes were compared above. These functional
  // HTTP checks deliberately append two new minimized download audits afterward.
  phase='verify-restored-historical-content-http';
  const contentRestorePool=new pg.Pool({connectionString:restoredAppUrl.href,max:1}),contentRestoreApp=await buildApp({pool:contentRestorePool,resolveActor:()=>demoActors['admin-a'],privateStorageAdapter:createLocalPrivateStorageAdapter({root:storageRestore}),globalRateLimitMax:10000});
  try{const metadataRead=await contentRestoreApp.inject({method:'GET',url:'/v1/agency/retention-policy-drafts/'+metadataPolicyRestoreDraft+'/approval'});assert.equal(metadataRead.statusCode,200,metadataRead.body);assert.deepEqual(metadataRead.json().approval,{...metadataPolicyRestoreSnapshot,isCurrent:true,externalServices:false});
  for(let i=0;i<documentVersionRestoreRows.length;i++){const r=await contentRestoreApp.inject({method:'GET',url:'/v1/claims/61111111-1111-4111-8111-111111111111/documents/'+documentVersionRestoreId+'/versions/'+documentVersionRestoreRows[i].id+'/content'});assert.equal(r.statusCode,200,r.body);assert.deepEqual(r.rawPayload,documentVersionRestoreBytes[i]);assert.equal(r.headers.etag,'"'+documentVersionRestoreRows[i].id+'"');}}
  finally{await contentRestoreApp.close();await contentRestorePool.end();}
  const securedTables = source.rowSecurity.filter((table) => table.enabled && table.forced).length;
  const appGrantCount = source.grants.tables.length + source.grants.columns.length + source.grants.functions.length;
  process.stdout.write(`CANONICAL_REHEARSAL_FACTS ${JSON.stringify({ importBatchCreationEvidence, financeAnnotationIntentEvidence, fixture: 'synthetic', source: canonicalSourceEvidence, restored: canonicalRestoreEvidence, targetBootstrap: targetBootstrapEvidence, sameClusterRestore: false, freshClusterRestore: true, separateCredentials: true, globalsOrPasswordsExported: false, tables: source.tables.length, syntheticRows: Object.values(source.counts).reduce((sum, count) => sum + count, 0), forcedRlsTables: securedTables, policies: source.policies.length, appSecurityFunctions: source.authFunctions.length, appScannerGrants: appGrantCount, catalogCategoryCounts: Object.fromEntries(Object.entries(source.schema).map(([key, values]) => [key, values.length])), databaseRowsAndCatalogMatch: true, baselineComparedBeforePostRestoreFunctionalAudits: true, restoredExactArtifactHttpReads: 2, postRestoreDownloadAudits: 2, restoredFamilyConsent:familyConsentRestoreEvidence, restoredFamilyCheckpoint:familyCheckpointRestoreEvidence, restoredCustomFieldIntents:customFieldIntentEvidence, restoredBackfillWriteIntents:backfillIntentEvidence, restoredAutomationRuleWriteIntents:automationRuleIntentEvidence,restoredCarrierCatalogAndIntents:carrierIntentEvidence,restoredMitigationPartnerCatalogAndIntents:mitigationPartnerIntentEvidence,restoredMitigationShareAndIntents:mitigationShareIntentEvidence, restoredMitigationRequestAndIntents:mitigationRequestIntentEvidence, restoredMitigationSessions:mitigationSessionEvidence, restoredExternalMitigationRequestCreations:mitigationRequestCreationEvidence, restoredMitigationRecoveryScopeProofs:mitigationRecoveryScopeEvidence, restoredMitigationDocumentPublications:mitigationDocumentEvidence, restoredMetadataPolicyApprovalRows:metadataPolicyRestoreRows.length, restoredMetadataPolicyApprovalAuditRows:metadataPolicyRestoreAuditRows.length, restoredFamilyInventoryReads, restoredArchiveObservationRows:documentArchiveRestoreRows.length, restoredFamilyProposalEvidenceRows:familyProposalRestoreRows.length, restoredFamilyReviewRequestRows:familyReviewRequestRows.length, restoredFamilyReviewDecisionRows:familyReviewDecisionRows.length, restoredFamilyReviewAuditRows:2, restoredFamilyReviewCancellationRows:familyReviewCancellationRows.length, restoredFamilyReviewCancellationAuditRows:2, restoredFamilyLateCommandsDenied:2, restoredFamilySafeSummaryReads:1, privateStorageEntries: storageManifest.entryCount, privateStorageContentAndModesMatch: true, productionEvidence: false })}\n`);
  process.stdout.write('Family disposition candidate restored: 1 immutable record, native read/replay exact, planCurrent true, all effect authority false.\n');
  process.stdout.write(`Backup/restore rehearsal passed: ${migrationCount} migrations, ${source.tables.length} public tables, ${Object.values(source.counts).reduce((sum, count) => sum + count, 0)} synthetic rows, ${securedTables} forced-RLS tables, ${source.policies.length} RLS policies, ${source.authFunctions.length} app security functions, ${appGrantCount} app/scanner grants; typed Task approval/scheduled provenance and their immutable guards, key commitments, two-person registration requests, and append-only approval audit events survived restore and remain inaccessible except through guarded platform transitions; restored ocs_app remains least-privileged, tenant RLS and deleted-record behavior match the source, and PostgreSQL plus ${storageManifest.entryCount} private-storage entries (content and modes) match their scratch restores.\n`);
} catch (error) {
  failed = true;
  process.stderr.write(`Backup/restore rehearsal failed during ${phase} [code=${safeOperationalErrorCode(error)}].\n`);
} finally {
  for (const buffer of plaintextBuffers) buffer.fill(0);
  backupKey.fill(0);
  try { if (storageScratch) await rm(storageScratch, { recursive: true, force: true }); }
  catch (error) { process.stderr.write(`Could not remove temporary storage rehearsal files [code=${safeOperationalErrorCode(error)}].\n`); failed = true; }
  for (const [name, created, connection] of [[restoreName, restoreCreated, restoreAdmin], [sourceName, sourceCreated, admin]]) {
    if (!created) continue;
    try { await dropDatabase(name, connection); }
    catch (error) { process.stderr.write(`Could not remove scratch database [code=${safeOperationalErrorCode(error)}].\n`); failed = true; }
  }
  if (admin) await admin.end().catch((error) => { process.stderr.write(`Could not close disposable admin connection [code=${safeOperationalErrorCode(error)}].\n`); failed = true; });
  if (restoreAdmin) await restoreAdmin.end().catch((error) => { process.stderr.write(`Could not close fresh restore admin connection [code=${safeOperationalErrorCode(error)}].\n`); failed = true; });
  if (cluster) await cluster.cleanup().catch((error) => { process.stderr.write(`Could not remove disposable PostgreSQL resources [code=${safeOperationalErrorCode(error)}].\n`); failed = true; });
  if (restoreCluster) await restoreCluster.cleanup().catch((error) => { process.stderr.write(`Could not remove fresh restore PostgreSQL resources [code=${safeOperationalErrorCode(error)}].\n`); failed = true; });
  adminPassword = '';
  appPassword = '';
  restoreAdminPassword = '';
  restoreAppPassword = '';
}
if (failed) process.exitCode = 1;
