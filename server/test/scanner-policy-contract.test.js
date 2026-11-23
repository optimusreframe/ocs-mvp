import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const migrationPath = new URL('../db/migrations/081_restrict_scanner_document_reads.sql', import.meta.url);
const transitionMigrationPath = new URL('../db/migrations/082_scanner_sealed_transition.sql', import.meta.url);
const workerPath = new URL('../documents/scan-worker.js', import.meta.url);
const integrationPath = new URL('./scanner-worker.test.js', import.meta.url);
const outcomePath = new URL('../documents/scanner-outcome.js', import.meta.url);

test('scanner read scope stays pending-only and final states use a tenant-bound audited transition', async () => {
  const [migration, transitionMigration, worker, integration, outcome] = await Promise.all([
    readFile(migrationPath, 'utf8'),
    readFile(transitionMigrationPath, 'utf8'),
    readFile(workerPath, 'utf8'),
    readFile(integrationPath, 'utf8'),
    readFile(outcomePath, 'utf8'),
  ]);

  assert.match(migration, /DROP POLICY scanner_document_select_scope ON documents/);
  assert.match(migration, /CREATE POLICY scanner_document_select_scope ON documents\s+AS RESTRICTIVE FOR SELECT TO ocs_scanner\s+USING \(agency_id = app_current_agency\(\) AND status = 'quarantined' AND scan_status = 'pending'\)/);
  assert.match(transitionMigration, /REVOKE UPDATE \(status, scan_status, content_version\) ON documents FROM ocs_scanner/);
  assert.match(transitionMigration, /CREATE FUNCTION app_finish_document_scan[\s\S]*SECURITY DEFINER[\s\S]*session_user <> 'ocs_scanner'[\s\S]*p_agency_id <> app_current_agency\(\)[\s\S]*document\.scan_clean[\s\S]*INSERT INTO public\.audit_events/);
  assert.match(transitionMigration, /REVOKE ALL ON FUNCTION app_finish_document_scan\(uuid,uuid,uuid,text,text,text\) FROM PUBLIC/);
  assert.match(transitionMigration, /GRANT EXECUTE ON FUNCTION app_finish_document_scan\(uuid,uuid,uuid,text,text,text\) TO ocs_scanner/);
  const fencedMigration = await readFile(new URL('../db/migrations/219_fence_expired_document_scan_leases.sql', import.meta.url), 'utf8');
  const latestTransitionMigration = await readFile(new URL('../db/migrations/230_document_history_version_markers.sql', import.meta.url), 'utf8');
  assert.match(fencedMigration, /CREATE FUNCTION app_finish_document_scan_fenced[\s\S]*lease_expires_at <= clock_timestamp\(\)[\s\S]*app_finish_document_scan\(/);
  assert.match(fencedMigration, /REVOKE EXECUTE ON FUNCTION app_finish_document_scan\(uuid,uuid,uuid,text,text,text\) FROM ocs_scanner/);
  assert.match(latestTransitionMigration, /CREATE OR REPLACE FUNCTION app_finish_document_scan[\s\S]*REVOKE EXECUTE ON FUNCTION app_finish_document_scan\(uuid,uuid,uuid,text,text,text\) FROM ocs_scanner/,
    'the latest replacement must preserve the direct-execution revoke so the scanner cannot bypass expiry fencing');
  assert.doesNotMatch(latestTransitionMigration, /GRANT EXECUTE ON FUNCTION app_finish_document_scan\(uuid,uuid,uuid,text,text,text\) TO ocs_scanner/);
  const identityMigration = await readFile(new URL('../db/migrations/220_document_scan_worker_identity.sql', import.meta.url), 'utf8');
  const verifyIdentityMigration = await readFile(new URL('../db/migrations/221_verify_scanner_worker_identity.sql', import.meta.url), 'utf8');
  assert.match(identityMigration, /CREATE TABLE document_scan_worker_identities[\s\S]*PRIMARY KEY \(agency_id,db_role\)/);
  assert.match(identityMigration, /CREATE FUNCTION app_lease_document_scan_job[\s\S]*identity\.db_role=session_user[\s\S]*FOR UPDATE OF document SKIP LOCKED/);
  assert.match(identityMigration, /REVOKE SELECT \(id,agency_id,storage_key,content_sha256/);
  assert.match(identityMigration, /REVOKE UPDATE \(status,scan_status/);
  assert.match(verifyIdentityMigration, /CREATE FUNCTION app_verify_document_scan_worker_identity[\s\S]*RETURNS boolean[\s\S]*identity\.db_role=session_user[\s\S]*identity\.status='active'/);
  assert.match(verifyIdentityMigration, /REVOKE ALL ON FUNCTION app_verify_document_scan_worker_identity\(uuid\) FROM PUBLIC/);
  assert.match(worker, /app_finish_document_scan_fenced\(\$1,\$2,\$3,\$4,\$5,\$6\)/);
  assert.match(worker, /app_lease_document_scan_job\(\$1,\$2,\$3\)/);
  assert.match(worker, /outcome = normalizeScannerOutcome\(outcome\)/);
  assert.match(outcome, /allowedReasons = new Set/);
  assert.match(outcome, /scanner_rejection_unclassified/);
  assert.match(outcome, /scanner_failure_unclassified/);
  assert.match(integration, /document_scan_worker_identities/);
  assert.match(integration, /permission denied/);
  assert.match(integration, /scanner_direct_transition/);
  assert.match(integration, /scanner_cross_tenant_transition/);
});
