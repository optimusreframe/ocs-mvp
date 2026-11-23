import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { migrateControlPlaneDatabase } from './migrate-control-plane.js';

const migrationPath = fileURLToPath(new URL('./migrations/001_tenant_deployment_registry.sql', import.meta.url));
const signingKeyMigrationPath = fileURLToPath(new URL('./migrations/002_signing_key_state.sql', import.meta.url));
const attestationKeyMigrationPath = fileURLToPath(new URL('./migrations/003_resource_attestation_key_lifecycle.sql', import.meta.url));
const attestationIncidentMigrationPath = fileURLToPath(new URL('./migrations/004_resource_attestation_key_incidents.sql', import.meta.url));
const attestationRecoveryAuthorityMigrationPath = fileURLToPath(new URL('./migrations/005_resource_attestation_recovery_authority.sql', import.meta.url));
const runtimeLeaseMigrationPath = fileURLToPath(new URL('./migrations/006_runtime_lease_events.sql', import.meta.url));
const backupRestoreSessionMigrationPath = fileURLToPath(new URL('./migrations/007_backup_restore_sessions.sql', import.meta.url));
const backupRestoreReconcilerMigrationPath = fileURLToPath(new URL('./migrations/008_backup_restore_session_reconciler_worker.sql', import.meta.url));
const providerSyncWorkerMigrationPath = fileURLToPath(new URL('./migrations/009_provider_sync_worker.sql', import.meta.url));
const documentBlobRetentionWorkerMigrationPath = fileURLToPath(new URL('./migrations/010_document_blob_retention_worker.sql', import.meta.url));
const tenantMigrationsPath = fileURLToPath(new URL('../db/migrations/', import.meta.url));

test('control-plane registry schema is separate, append-only where immutable, and scoped to dedicated agency resources', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS ocs_control/);
  assert.match(sql, /tenant_deployments_one_active_agency[\s\S]*?WHERE status = 'active'/);
  assert.match(sql, /CREATE TABLE ocs_control\.resource_owners \([\s\S]*?resource_id text PRIMARY KEY[\s\S]*?agency_id uuid NOT NULL[\s\S]*?resource_kind text NOT NULL[\s\S]*?UNIQUE \(resource_id, agency_id, resource_kind\)/);
  assert.match(sql, /FOREIGN KEY \(resource_id, agency_id, resource_kind\)[\s\S]*?resource_owners/);
  assert.match(sql, /tenant_deployment_events_append_only[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(sql, /tenant_deployment_operations_append_only[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(sql, /tenant_deployment_identity_update_guard[\s\S]*?BEFORE UPDATE/);
  for (const worker of ['idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention', 'claimExportRetention', 'contactChallengeExpiry']) assert.match(sql, new RegExp(worker));
  assert.match(sql, /REVOKE ALL ON ALL TABLES IN SCHEMA ocs_control FROM PUBLIC/);
  assert.equal(migrationPath.startsWith(tenantMigrationsPath), false, 'registry must not be applied to tenant claim databases');
});

test('restore reconciler worker kind is added through an append-only control-plane migration', async () => {
  const sql = await readFile(backupRestoreReconcilerMigrationPath, 'utf8');
  assert.match(sql, /ALTER TABLE ocs_control\.tenant_deployment_workers[\s\S]*?DROP CONSTRAINT tenant_deployment_workers_worker_kind_check/);
  assert.match(sql, /CHECK \(worker_kind IN \([\s\S]*?backupRestoreSessionReconciliation[\s\S]*?\)\)/);
  assert.equal(backupRestoreReconcilerMigrationPath.startsWith(tenantMigrationsPath), false);
});

test('provider sync worker kind is added through an append-only control-plane migration', async () => {
  const sql = await readFile(providerSyncWorkerMigrationPath, 'utf8');
  assert.match(sql, /ALTER TABLE ocs_control\.tenant_deployment_workers[\s\S]*?DROP CONSTRAINT tenant_deployment_workers_worker_kind_check/);
  assert.match(sql, /CHECK \(worker_kind IN \([\s\S]*?providerSync[\s\S]*?backupRestoreSessionReconciliation[\s\S]*?\)\)/);
  assert.equal(providerSyncWorkerMigrationPath.startsWith(tenantMigrationsPath), false);
});

test('document blob retention worker kind is added by a dedicated control-plane migration', async () => {
  const sql = await readFile(documentBlobRetentionWorkerMigrationPath, 'utf8');
  assert.match(sql, /ALTER TABLE ocs_control\.tenant_deployment_workers[\s\S]*?DROP CONSTRAINT tenant_deployment_workers_worker_kind_check/);
  assert.match(sql, /CHECK \(worker_kind IN \([\s\S]*?backupRestoreSessionReconciliation[\s\S]*?documentBlobRetention[\s\S]*?\)\)/);
  assert.equal(documentBlobRetentionWorkerMigrationPath.startsWith(tenantMigrationsPath), false,
    'worker identity is registered only in the isolated control plane, never the tenant claim database');
});

test('signing key state has one active generation and an append-only rotation ledger', async () => {
  const sql = await readFile(signingKeyMigrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE ocs_control\.signing_key_state[\s\S]*?singleton boolean PRIMARY KEY[\s\S]*?active_key_id text NOT NULL[\s\S]*?generation bigint NOT NULL/);
  assert.match(sql, /generation bigint NOT NULL UNIQUE CHECK \(generation > 0\)/);
  assert.match(sql, /CREATE TABLE ocs_control\.signing_key_events[\s\S]*?authorization_signature bytea[\s\S]*?next_key_proof_signature bytea NOT NULL/);
  assert.match(sql, /signing_key_events_append_only[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(sql, /signing_key_state_generation_guard[\s\S]*?BEFORE UPDATE/);
  assert.match(sql, /signing_key_state_event_guard[\s\S]*?DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /REVOKE ALL ON ocs_control\.signing_key_state, ocs_control\.signing_key_events FROM PUBLIC/);
  assert.equal(signingKeyMigrationPath.startsWith(tenantMigrationsPath), false, 'signing state must remain in the isolated control plane');
});

test('resource-attestation key lifecycle is agency-scoped, append-only, generation-guarded, and requires a proof event', async () => {
  const sql = await readFile(attestationKeyMigrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE ocs_control\.resource_attestation_key_state \([\s\S]*?agency_id uuid PRIMARY KEY[\s\S]*?active_key_id text NOT NULL[\s\S]*?generation bigint NOT NULL/);
  assert.match(sql, /CREATE TABLE ocs_control\.resource_attestation_key_events \([\s\S]*?agency_id uuid NOT NULL[\s\S]*?authorization_signature bytea[\s\S]*?next_key_proof_signature bytea NOT NULL/);
  assert.match(sql, /resource_attestation_key_events_append_only[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(sql, /resource_attestation_key_state_generation_guard[\s\S]*?BEFORE UPDATE/);
  assert.match(sql, /resource_attestation_key_state_event_guard[\s\S]*?DEFERRABLE INITIALLY DEFERRED/);
  assert.match(sql, /REVOKE ALL ON ocs_control\.resource_attestation_key_state, ocs_control\.resource_attestation_key_events FROM PUBLIC/);
  assert.equal(attestationKeyMigrationPath.startsWith(tenantMigrationsPath), false, 'attestation authority must remain in the isolated control plane');
});

test('agency key compromise cutoff is unique, append-only, independently signed, and local to the control plane', async () => {
  const sql = await readFile(attestationIncidentMigrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE ocs_control\.resource_attestation_key_incidents \([\s\S]*?agency_id uuid NOT NULL[\s\S]*?key_id text NOT NULL[\s\S]*?effective_at timestamptz NOT NULL[\s\S]*?recovery_key_id text NOT NULL[\s\S]*?recovery_signature bytea NOT NULL/);
  assert.match(sql, /UNIQUE \(agency_id,key_id\)/);
  assert.match(sql, /CHECK \(effective_at <= occurred_at\)/);
  assert.match(sql, /resource_attestation_key_incidents_append_only[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(sql, /REVOKE ALL ON ocs_control\.resource_attestation_key_incidents FROM PUBLIC/);
  assert.equal(attestationIncidentMigrationPath.startsWith(tenantMigrationsPath), false, 'incident authority must remain in the isolated control plane');
});

test('agency key recovery records which independent authority signed the generation event', async () => {
  const sql = await readFile(attestationRecoveryAuthorityMigrationPath, 'utf8');
  assert.match(sql, /ADD COLUMN authorization_key_id text/);
  assert.match(sql, /SET authorization_key_id=prior_key_id[\s\S]*?WHERE generation > 1/);
  assert.match(sql, /resource_attestation_key_events_authorization_contract/);
  assert.match(sql, /UNIQUE INDEX resource_attestation_key_events_agency_generation/);
  assert.equal(attestationRecoveryAuthorityMigrationPath.startsWith(tenantMigrationsPath), false);
});

test('runtime lease history is isolated to the dedicated control plane and append-only', async () => {
  const sql = await readFile(runtimeLeaseMigrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE ocs_control\.tenant_runtime_lease_events[\s\S]*?agency_id uuid NOT NULL[\s\S]*?deployment_id uuid NOT NULL[\s\S]*?worker_runtime_id uuid NOT NULL[\s\S]*?generation bigint NOT NULL[\s\S]*?event_type text NOT NULL CHECK \(event_type IN \('acquired','renewed','released','revoked'\)\)/);
  assert.match(sql, /tenant_runtime_lease_events_append_only[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(sql, /REVOKE ALL ON ocs_control\.tenant_runtime_lease_events FROM PUBLIC/);
  assert.equal(runtimeLeaseMigrationPath.startsWith(tenantMigrationsPath), false);
});

test('backup restore sessions persist agency/deployment/database scope and terminal cleanup state in the control plane', async () => {
  const sql = await readFile(backupRestoreSessionMigrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE ocs_control\.tenant_backup_restore_sessions \([\s\S]*?session_id uuid PRIMARY KEY[\s\S]*?agency_id uuid NOT NULL[\s\S]*?deployment_id uuid NOT NULL[\s\S]*?database_resource_id text NOT NULL[\s\S]*?artifact_id uuid NOT NULL[\s\S]*?status text NOT NULL CHECK \(status IN \('intent','prepared','removed'\)\)[\s\S]*?expires_at timestamptz NOT NULL/);
  assert.match(sql, /FOREIGN KEY \(deployment_id, agency_id\)[\s\S]*?tenant_deployments\(deployment_id, agency_id\)/);
  assert.match(sql, /tenant_backup_restore_sessions_expiry/);
  assert.match(sql, /tenant_backup_restore_sessions_transition_guard/);
  assert.match(sql, /removed backup restore sessions are terminal/);
  assert.match(sql, /backup restore removal timestamp is immutable/);
  assert.match(sql, /resource_kind='database'[\s\S]*?resource_id=NEW\.database_resource_id/);
  assert.match(sql, /REVOKE ALL ON ocs_control\.tenant_backup_restore_sessions FROM PUBLIC/);
  assert.equal(backupRestoreSessionMigrationPath.startsWith(tenantMigrationsPath), false);
});

test('control-plane migrator requires an injected pool and absolute directory before acquiring a connection', async () => {
  let connects = 0;
  const pool = { async connect() { connects += 1; throw new Error('should not connect'); } };
  await assert.rejects(migrateControlPlaneDatabase(), /dedicated pool/);
  await assert.rejects(migrateControlPlaneDatabase({ pool, directory: './relative' }), /dedicated pool/);
  assert.equal(connects, 0);
});
