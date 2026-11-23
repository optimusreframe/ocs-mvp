import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  RETENTION_DATA_CLASSES,
  RETENTION_POLICY_DRAFTABLE_CLASSES,
  RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS,
} from '../../packages/ocs-domain/src/retention-policy.js';
import { PERSISTENCE_TABLE_CLASSIFICATION } from '../../packages/ocs-domain/src/persistence-inventory.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const migrationRoot = path.join(root, 'server/db/migrations');
const readOnlySources = () => {
  const app = readFileSync(path.join(root, 'server/app.js'), 'utf8');
  return app.match(/const retentionPreviewSources=\{([\s\S]*?)\n  \};/)?.[1] || '';
};

function migrationTables() {
  const tables = new Map();
  for (const name of readdirSync(migrationRoot).filter(file => file.endsWith('.sql'))) {
    const sql = readFileSync(path.join(migrationRoot, name), 'utf8');
    for (const match of sql.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([\w."]+)\s*\(([\s\S]*?)\n\);/gi)) {
      tables.set(match[1].split('.').at(-1).replaceAll('"', ''), { migration: name, definition: match[2] });
    }
  }
  return tables;
}

test('every persisted migration table has an explicit retention class and scope', () => {
  const tables = migrationTables();
  assert.deepEqual(Object.keys(PERSISTENCE_TABLE_CLASSIFICATION).sort(), [...tables.keys()].sort());
  const knownClasses = new Set(RETENTION_DATA_CLASSES);
  for (const [table, { definition }] of tables) {
    const classification = PERSISTENCE_TABLE_CLASSIFICATION[table];
    const classes = classification.dataClasses;
    assert.ok(classes.length > 0, `${table} has at least one data class`);
    for (const dataClass of classes) assert.ok(knownClasses.has(dataClass), `${table} maps to known class ${dataClass}`);
    const expectedScope = /(^|\n)\s*agency_id\s+uuid\b/i.test(definition) ? 'agency' : table === 'agencies' ? 'agency_root' : 'platform';
    assert.equal(classification.scope, expectedScope, `${table} scope matches its schema`);
  }
});

test('automation schedule queue, transition history, and worker identity have distinct retention classifications',()=>{
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.agency_automation_scheduled_actions.dataClasses[0],'agency_configuration');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.agency_automation_scheduled_action_events.dataClasses[0],'audit_event');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.agency_automation_scheduled_worker_identities.dataClasses[0],'worker_identity');
});

test('every draftable retention class has a tenant preview source and governance-only classes stay non-draftable', () => {
  const sourceBlock = readOnlySources();
  const sourcePairs = [...sourceBlock.matchAll(/(?:^|,)\s*([a-z_]+):\{table:'([a-z_]+)'/g)].map(([, dataClass, table]) => [dataClass, table]);
  assert.deepEqual(sourcePairs.map(([dataClass]) => dataClass).sort(), [...RETENTION_POLICY_DRAFTABLE_CLASSES].sort());
  const sourceByClass = new Map(sourcePairs);
  const unsupported = new Set(Object.keys(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS));
  for (const dataClass of RETENTION_DATA_CLASSES) {
    assert.ok(sourceByClass.has(dataClass) || unsupported.has(dataClass), `${dataClass} has either a scoped preview or an explicit governance caveat`);
  }
  for (const [table, classification] of Object.entries(PERSISTENCE_TABLE_CLASSIFICATION)) {
    for (const dataClass of classification.dataClasses) {
      if (!RETENTION_POLICY_DRAFTABLE_CLASSES.includes(dataClass)) assert.ok(unsupported.has(dataClass), `${table}/${dataClass} explains why no policy preview is available`);
    }
  }
});

test('class-wide hold migration accepts exactly the canonical retention taxonomy and no broader scope',()=>{
  const migration=readFileSync(path.join(migrationRoot,'247_agency_retention_holds.sql'),'utf8');
  const taxonomyMigration=readFileSync(path.join(migrationRoot,'374_staff_shared_views.sql'),'utf8');
  const taxonomy=taxonomyMigration.match(/ALTER TABLE agency_retention_holds ADD CONSTRAINT agency_retention_holds_data_class_check CHECK \(data_class=ANY\(ARRAY\[([\s\S]*?)\]::text\[\]\)\)/i)?.[1];
  assert.ok(taxonomy,'hold rows constrain their class against an explicit allowlist');
  assert.deepEqual([...taxonomy.matchAll(/'([a-z_]+)'/g)].map(([,value])=>value),RETENTION_DATA_CLASSES);
  assert.match(migration,/COMMENT ON TABLE agency_retention_holds IS[\s\S]*class-wide hold markers/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/REVOKE ALL ON agency_retention_holds,agency_retention_hold_events FROM PUBLIC,ocs_app/);
  assert.doesNotMatch(migration,/DELETE\s+FROM|TRUNCATE\s+TABLE/i);
});

test('document blob tombstone persistence is tenant-scoped, append-only, event-coupled, and has no app write or delete path',()=>{
  const migration=readFileSync(path.join(migrationRoot,'252_document_blob_deletion_intents.sql'),'utf8');
  assert.match(migration,/CREATE TABLE document_blob_deletion_intents/);
  assert.match(migration,/UNIQUE \(agency_id,document_id,document_version\)/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/REVOKE ALL ON document_blob_deletion_intents,document_blob_deletion_intent_events FROM PUBLIC,ocs_app/);
  assert.match(migration,/guard_document_blob_deletion_intent_update/);
  assert.match(migration,/prevent_document_blob_deletion_intent_delete/);
  assert.match(migration,/prevent_document_blob_deletion_event_mutation/);
  assert.match(migration,/DEFERRABLE INITIALLY DEFERRED/);
  assert.match(migration,/require_document_blob_deletion_intent_event/);
  assert.doesNotMatch(migration,/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[\s\S]{0,100}document_blob_deletion_intents[\s\S]{0,50}TO\s+ocs_app/i);
  assert.doesNotMatch(migration,/DELETE\s+FROM\s+documents|DELETE\s+FROM\s+document_blob_deletion_intents/i);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.document_blob_deletion_intents.dataClasses[0],'document_blob');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.document_blob_deletion_intent_events.dataClasses[0],'document_blob');
});

test('document blob lease capability is a hold-aware worker-only transition with no storage operation',()=>{
  const migration=readFileSync(path.join(migrationRoot,'253_document_blob_retention_worker_lease.sql'),'utf8');
  assert.match(migration,/CREATE TABLE document_blob_retention_worker_identities/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT \(agency_id,db_role,worker_actor_id,status\)[\s\S]*TO ocs_backup_retention_guard/);
  assert.match(migration,/identity\.status='active'\s+FOR SHARE/,'revocation must serialize with an in-flight lease transaction');
  assert.match(migration,/app_lock_storage_scope_retention\(p_agency_id,'document_blob'\)/);
  assert.match(migration,/app_storage_scope_retention_unheld\(p_agency_id,'document_blob'\)/);
  const leaseBody=migration.split('CREATE FUNCTION public.app_lease_document_blob_deletion_intent',2)[1]?.split('ALTER FUNCTION public.app_lease_document_blob_deletion_intent',1)[0]??'';
  assert.ok(leaseBody.indexOf("app_lock_storage_scope_retention(p_agency_id,'document_blob')")<leaseBody.indexOf("app_storage_scope_retention_unheld(p_agency_id,'document_blob')"),
    'the tenant/class lock must be held before the active hold check');
  assert.doesNotMatch(leaseBody,/\b(?:COMMIT|ROLLBACK)\b/i,'the surrounding transaction retains both locks through its commit');
  assert.match(migration,/document\.content_version=intent\.document_version/);
  assert.match(migration,/draft\.version=intent\.policy_version/);
  assert.match(migration,/approval\.policy_version=intent\.policy_version/);
  assert.match(migration,/intent\.status='leased' AND intent\.lease_expires_at<=now_at/,'expired leases may be reclaimed only after their lease deadline');
  assert.match(migration,/FOR UPDATE OF intent,document SKIP LOCKED/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_lease_document_blob_deletion_intent\(uuid,integer\) TO ocs_document_blob_retention_worker/);
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.app_lease_document_blob_deletion_intent\(uuid,integer\) FROM PUBLIC,ocs_app,ocs_backup_retention_guard/);
  assert.doesNotMatch(migration,/DELETE\s+FROM|removeIfUnchanged|storage\.delete|GRANT\s+SELECT\s+ON\s+documents\s+TO\s+ocs_document_blob_retention_worker/i);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.document_blob_retention_worker_identities.dataClasses[0],'worker_identity');
});

test('portal delivery worker can only lease encrypted intents and expired leases require reconciliation',()=>{
  const migration=readFileSync(path.join(migrationRoot,'259_portal_delivery_worker_lease.sql'),'utf8');
  assert.match(migration,/CREATE ROLE ocs_portal_delivery_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS/);
  assert.match(migration,/CREATE TABLE portal_delivery_worker_identities[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/CREATE TABLE portal_delivery_outbox_events[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/CREATE TRIGGER portal_delivery_events_immutable/);
  assert.match(migration,/CREATE TRIGGER portal_delivery_outbox_transition_event_required/);
  assert.match(migration,/outbox\.status='processing'[\s\S]*outbox\.lease_expires_at<=now_at/);
  assert.match(migration,/lease_expired_review','processing','review_required'[\s\S]*SET status='review_required',failure_code='provider_ambiguous'/);
  assert.match(migration,/encrypted_payload,outbox\.attempts,outbox\.lease_actor_id/);
  assert.match(migration,/p_outcome='provider_retryable' AND item\.attempts<5/);
  assert.match(migration,/ELSE\s+next_status:='review_required';next_failure:='provider_ambiguous'/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_lease_portal_delivery\(uuid,integer\) TO ocs_portal_delivery_worker/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_finish_portal_delivery\(uuid,uuid,uuid,text,text\) TO ocs_portal_delivery_worker/);
  assert.doesNotMatch(migration,/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[\s\S]{0,120}portal_delivery_outbox\s+TO\s+ocs_portal_delivery_worker/i);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_delivery_worker_identities.dataClasses[0],'worker_identity');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_delivery_outbox_events.dataClasses[0],'portal_delivery_outbox');
});

test('Portal credential references are resolved only by an active tenant worker and return no secret bytes',()=>{
  const migration=readFileSync(path.join(migrationRoot,'288_portal_provider_credential_reference_reader.sql'),'utf8');
  const resolver=migration.split('CREATE FUNCTION public.app_resolve_portal_provider_credential',2)[1]?.split('ALTER FUNCTION public.app_resolve_portal_provider_credential',1)[0]??'';
  assert.match(migration,/RETURNS TABLE\([\s\S]*?credential_version text,credential_row_version integer,[\s\S]*?public_config jsonb,secret_references jsonb/);
  assert.match(resolver,/session_user<>'ocs_portal_delivery_worker'/);
  assert.match(resolver,/pg_has_role\(session_user,'ocs_portal_delivery_worker','MEMBER'\)/);
  assert.match(resolver,/identity\.db_role=session_user[\s\S]*?identity\.status='active'[\s\S]*?agency\.status='active'/);
  assert.match(resolver,/p_expected_status NOT IN \('active','awaiting_verification'\)/);
  assert.match(resolver,/credential\.status=p_expected_status/);
  assert.doesNotMatch(resolver,/secret_provider|read_secret|http|https|secret_value|token_value/i);
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.app_resolve_portal_provider_credential\(uuid,text,text\)[\s\S]*?FROM PUBLIC,ocs_app,ocs_portal_delivery_transition/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_resolve_portal_provider_credential\(uuid,text,text\) TO ocs_portal_delivery_worker/);
});

test('Portal verification queue is version-fenced, worker-only, and excluded from generic tenant purge',()=>{
  const migration=readFileSync(path.join(migrationRoot,'289_portal_provider_credential_verification_jobs.sql'),'utf8');
  const jobTable=migration.split('CREATE TABLE public.portal_provider_credential_verification_jobs',2)[1]?.split('\n);',1)[0]??'';
  const eventTable=migration.split('CREATE TABLE public.portal_provider_credential_verification_job_events',2)[1]?.split('\n);',1)[0]??'';
  assert.ok(jobTable&&eventTable,'verification job and event table definitions remain discoverable');
  assert.match(migration,/CREATE TABLE public\.portal_provider_credential_verification_jobs[\s\S]*?FORCE ROW LEVEL SECURITY/);
  assert.match(jobTable,/REFERENCES public\.portal_provider_credentials\(agency_id,provider\) ON DELETE RESTRICT/,
    'credential references cannot cascade away verification jobs');
  assert.match(eventTable,/REFERENCES public\.portal_provider_credential_verification_jobs\(agency_id,job_id\) ON DELETE RESTRICT/,
    'immutable job events keep their parent job lineage');
  assert.match(migration,/CREATE TRIGGER portal_provider_credential_verification_job_events_immutable\s+BEFORE UPDATE OR DELETE/);
  assert.match(migration,/UNIQUE\(agency_id,provider,credential_version,credential_row_version\)/);
  assert.match(migration,/CREATE TRIGGER portal_provider_credential_verification_job_enqueue[\s\S]*?AFTER INSERT OR UPDATE OF status,version/);
  assert.match(migration,/FOR UPDATE OF job SKIP LOCKED/);
  assert.match(migration,/credential\.status='awaiting_verification'[\s\S]*?credential\.version=job\.credential_row_version/);
  assert.match(migration,/IF job\.status='completed' AND job\.verification_id=p_verification_id/);
  assert.match(migration,/lease_expires_at<=clock_timestamp\(\)/);
  assert.match(migration,/REVOKE ALL ON public\.portal_provider_credential_verification_jobs,public\.portal_provider_credential_verification_job_events[\s\S]*?FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_lease_portal_provider_credential_verification_job\(uuid,integer,integer\) TO ocs_portal_delivery_worker/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_complete_portal_provider_credential_verification_job\(uuid,uuid,uuid,uuid\) TO ocs_portal_delivery_worker/);
  assert.doesNotMatch(migration,/GRANT\s+(?:DELETE|ALL)[^;]*portal_provider_credential_verification_jobs/i,
    'neither app nor worker receives direct delete privileges for verification history');
  assert.doesNotMatch(migration,/\b(?:DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+(?:public\.)?portal_provider_credential_verification_(?:jobs|job_events)\b/i,
    'the queue migration has no physical cleanup path');
  assert.doesNotMatch(migration,/secret_value|secret_bytes|provider_response|public_config|secret_references/i);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_provider_credential_verification_jobs.dataClasses[0],'portal_provider_credential_verification_job');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_provider_credential_verification_job_events.dataClasses[0],'portal_provider_credential_verification_job');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.portal_provider_credential_verification_job,'no_safe_terminal_state');
});

test('Portal provider verification history remains immutable audit evidence outside generic retention purge',()=>{
  const evidenceMigration=readFileSync(path.join(migrationRoot,'287_portal_provider_credential_verification.sql'),'utf8');
  const historyMigration=readFileSync(path.join(migrationRoot,'292_portal_provider_credential_admin_history.sql'),'utf8');
  const evidenceTable=evidenceMigration.split('CREATE TABLE public.portal_provider_credential_verification_events',2)[1]?.split(');',1)[0]??'';
  const historyFunction=historyMigration.split('CREATE FUNCTION public.app_list_portal_provider_credential_verification_history',2)[1]?.split('ALTER FUNCTION public.app_list_portal_provider_credential_verification_history',1)[0]??'';
  assert.ok(evidenceTable);
  assert.match(evidenceMigration,/portal_provider_credential_verification_events ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY/);
  assert.match(evidenceMigration,/CREATE TRIGGER portal_provider_credential_verification_events_immutable\s+BEFORE UPDATE OR DELETE/);
  assert.match(evidenceMigration,/REVOKE ALL ON public\.portal_provider_credential_verification_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_provider_credential_verification_events.dataClasses[0],'audit_event');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.audit_event,'lineage_requires_manual_review');
  assert.ok(!RETENTION_POLICY_DRAFTABLE_CLASSES.includes('audit_event'),'generic tenant retention must not draft deletion of immutable audit evidence');
  assert.match(historyFunction,/p_agency_id IS DISTINCT FROM app_current_agency\(\)/);
  assert.match(historyFunction,/membership\.role='agency_admin'[\s\S]*?membership\.status='active'/);
  assert.match(historyFunction,/event\.agency_id=p_agency_id/);
  assert.doesNotMatch(historyFunction,/credential_version|secret_references|secret_value|worker_actor_id|checked_secret_version_count|adapter_error/i);
  const migrationSources=readdirSync(migrationRoot).filter(name=>name.endsWith('.sql')).map(name=>readFileSync(path.join(migrationRoot,name),'utf8')).join('\n');
  assert.doesNotMatch(migrationSources,/\b(?:DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+(?:public\.)?portal_provider_credential_verification_events\b/i,
    'no generic or ad hoc migration may silently purge the verification ledger');
  assert.doesNotMatch(readOnlySources(),/portal_provider_credential_verification_events/,
    'the generic retention preview must not infer a destructive source for this ledger');
});

test('portal delivery worker identity readiness is tenant-bound, read-only, and unavailable to app logins',()=>{
  const migration=readFileSync(path.join(migrationRoot,'261_portal_delivery_worker_identity_preflight.sql'),'utf8');
  assert.match(migration,/CREATE FUNCTION public\.app_verify_portal_delivery_worker_identity\(p_agency_id uuid\)[\s\S]*RETURNS boolean/);
  assert.match(migration,/p_agency_id IS DISTINCT FROM app_current_agency\(\)/);
  assert.match(migration,/identity\.db_role=session_user\s+AND identity\.worker_actor_id='00000000-0000-4000-8000-000000000021'/);
  assert.match(migration,/identity\.status='active' AND agency\.status='active'/);
  assert.match(migration,/pg_has_role\(session_user,'ocs_portal_delivery_worker','MEMBER'\)/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_verify_portal_delivery_worker_identity\(uuid\) TO ocs_portal_delivery_worker/);
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.app_verify_portal_delivery_worker_identity\(uuid\) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition/);
  assert.doesNotMatch(migration,/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b/i);
});

test('portal delivery key usage exposes only retained counts for a future key retirement preflight',()=>{
  const migration=readFileSync(path.join(migrationRoot,'262_portal_delivery_key_retirement_usage.sql'),'utf8');
  assert.match(migration,/CREATE FUNCTION public\.app_portal_delivery_key_usage\(p_agency_id uuid\)[\s\S]*RETURNS TABLE\(encryption_key_id text,retained_ciphertexts bigint\)/);
  assert.match(migration,/p_agency_id IS DISTINCT FROM app_current_agency\(\)/);
  assert.match(migration,/identity\.db_role=session_user[\s\S]*identity\.status='active' AND agency\.status='active'/);
  assert.match(migration,/outbox\.encryption_key_id IS NOT NULL AND outbox\.encrypted_payload IS NOT NULL/);
  assert.match(migration,/GROUP BY outbox\.encryption_key_id/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_portal_delivery_key_usage\(uuid\) TO ocs_portal_delivery_worker/);
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.app_portal_delivery_key_usage\(uuid\) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition/);
  assert.doesNotMatch(migration,/encrypted_payload\s*,\s*id|SELECT\s+outbox\.id/i);
});

test('portal delivery key lifecycle is tenant-scoped and serializes new ciphertext against key state changes',()=>{
  const migration=readFileSync(path.join(migrationRoot,'263_portal_delivery_encryption_key_lifecycle.sql'),'utf8');
  assert.match(migration,/CREATE TABLE portal_delivery_encryption_key_versions[\s\S]*status IN \('active','decrypt_only','retired'\)/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY[\s\S]*CREATE POLICY tenant_isolation ON portal_delivery_encryption_key_versions[\s\S]*app_current_agency\(\)/);
  assert.match(migration,/SELECT DISTINCT agency_id,encryption_key_id,'decrypt_only'[\s\S]*encrypted_payload IS NOT NULL/);
  assert.match(migration,/FOREIGN KEY\(agency_id,encryption_key_id\)[\s\S]*REFERENCES portal_delivery_encryption_key_versions/);
  assert.match(migration,/SELECT version\.status[\s\S]*FOR SHARE[\s\S]*key_status IS DISTINCT FROM 'active'/);
  assert.match(migration,/CREATE TRIGGER portal_delivery_active_key_required_insert[\s\S]*BEFORE INSERT/);
  assert.match(migration,/CREATE TRIGGER portal_delivery_active_key_required_update[\s\S]*BEFORE UPDATE OF agency_id,encryption_key_id,encrypted_payload,delivery_mode/);
  assert.match(migration,/CREATE UNIQUE INDEX portal_delivery_one_active_key_per_agency/);
  assert.match(migration,/GRANT INSERT\(agency_id,key_id,status\),UPDATE\(status,updated_at\) ON portal_delivery_encryption_key_versions TO ocs_portal_delivery_transition/);
  assert.match(migration,/OLD\.status='active' AND NEW\.status='decrypt_only'[\s\S]*OLD\.status='decrypt_only' AND NEW\.status='retired'/);
  assert.match(migration,/OLD\.status='decrypt_only' AND NEW\.status='retired'[\s\S]*retained_count<>0/);
  assert.match(migration,/CREATE FUNCTION public\.app_retire_portal_delivery_encryption_key\(p_agency_id uuid,p_key_id text\)[\s\S]*FOR UPDATE[\s\S]*retained_count<>0[\s\S]*SET status='retired'/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_delivery_encryption_key_versions.dataClasses[0],'cryptographic_key_registry');
});

test('portal delivery key lifecycle ledger is append-only, tenant-scoped, and records only actor and status metadata',()=>{
  const migration=readFileSync(path.join(migrationRoot,'264_portal_delivery_key_lifecycle_ledger.sql'),'utf8');
  assert.match(migration,/CREATE TABLE portal_delivery_encryption_key_events[\s\S]*FOREIGN KEY\(agency_id,key_id\)[\s\S]*portal_delivery_encryption_key_versions/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY[\s\S]*CREATE POLICY tenant_isolation ON portal_delivery_encryption_key_events[\s\S]*app_current_agency\(\)/);
  assert.match(migration,/TG_OP IN \('UPDATE','DELETE'\)[\s\S]*pg_trigger_depth\(\)<2/);
  assert.match(migration,/CREATE TRIGGER portal_delivery_key_transition_audit[\s\S]*AFTER UPDATE OF status[\s\S]*app_record_portal_delivery_key_transition/);
  assert.match(migration,/actor_text !~ '\^\[0-9a-f\]/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_delivery_encryption_key_events.dataClasses[0],'cryptographic_key_registry');
  assert.doesNotMatch(migration,/encrypted_payload|encryption_nonce|provider_receipt|destination|body/i);
});

test('portal delivery key changes enforce distinct human approval and apply approved state atomically',()=>{
  const migration=readFileSync(path.join(migrationRoot,'265_portal_delivery_key_change_requests.sql'),'utf8');
  assert.match(migration,/CREATE TABLE portal_delivery_key_change_requests[\s\S]*UNIQUE INDEX portal_delivery_one_pending_key_change/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY[\s\S]*CREATE POLICY tenant_isolation ON portal_delivery_key_change_requests[\s\S]*app_current_agency\(\)/);
  assert.match(migration,/actor_id IS NULL THEN RAISE EXCEPTION 'portal delivery key reviewer is required'/);
  assert.match(migration,/membership\.user_id=actor_id AND membership\.role='agency_admin'[\s\S]*membership\.status='active' AND agency\.status='active'/);
  assert.match(migration,/item\.requested_by=actor_id THEN RAISE EXCEPTION 'requester cannot review their own key change'/);
  assert.match(migration,/IF item\.action='deactivate' THEN[\s\S]*status='decrypt_only'[\s\S]*ELSE[\s\S]*app_retire_portal_delivery_encryption_key/);
  assert.match(migration,/CREATE FUNCTION public\.app_list_portal_delivery_key_changes[\s\S]*p_limit>101/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_request_portal_delivery_key_change[^;]*TO ocs_app/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_decide_portal_delivery_key_change[^;]*TO ocs_app/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_delivery_key_change_requests.dataClasses[0],'cryptographic_key_registry');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.portal_delivery_key_change_events.dataClasses[0],'cryptographic_key_registry');
  assert.doesNotMatch(migration,/encrypted_payload|encryption_nonce|secret_bytes|private_key/i);
});

test('portal delivery key inventory is tenant-bound Admin metadata with aggregate ciphertext counts only',()=>{
  const migration=readFileSync(path.join(migrationRoot,'266_portal_delivery_key_inventory_read.sql'),'utf8');
  assert.match(migration,/CREATE FUNCTION public\.app_list_portal_delivery_key_inventory/);
  assert.match(migration,/membership\.role='agency_admin'[\s\S]*membership\.status='active'/);
  assert.match(migration,/count\(outbox\.id\)::bigint/);
  assert.match(migration,/outbox\.encrypted_payload IS NOT NULL/);
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.app_list_portal_delivery_key_inventory/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_list_portal_delivery_key_inventory[^;]*TO ocs_app/);
  const historyMigration=readFileSync(path.join(migrationRoot,'267_portal_delivery_key_history_read.sql'),'utf8');
  assert.match(historyMigration,/CREATE FUNCTION public\.app_list_portal_delivery_key_history[\s\S]*p_agency_id IS DISTINCT FROM app_current_agency\(\)[\s\S]*membership\.role='agency_admin'/);
  assert.match(historyMigration,/portal_delivery_encryption_key_events[\s\S]*ORDER BY event\.occurred_at DESC,event\.event_id DESC/);
  assert.match(historyMigration,/REVOKE ALL ON FUNCTION public\.app_list_portal_delivery_key_history[\s\S]*GRANT EXECUTE ON FUNCTION public\.app_list_portal_delivery_key_history[^;]*TO ocs_app/);
  assert.doesNotMatch(migration,/RETURNS TABLE\([^)]*\b(?:encrypted_payload|ciphertext|intent_id|key_material)\b/i);
});

test('document blob CAS effect guard binds hold checks and minimized receipts to fenced worker transitions',()=>{
  const migration=readFileSync(path.join(migrationRoot,'254_document_blob_removal_effect_guard.sql'),'utf8');
  assert.match(migration,/CREATE FUNCTION public\.app_begin_document_blob_removal_effect/);
  assert.match(migration,/CREATE FUNCTION public\.app_finish_document_blob_removal_effect/);
  assert.match(migration,/intent\.lease_token=p_lease_token AND intent\.lease_fence=p_lease_fence/);
  assert.match(migration,/FOR UPDATE OF intent,document/);
  assert.match(migration,/document\.status='archived' AND document\.scan_status='clean'/);
  assert.match(migration,/approval\.policy_version=intent\.policy_version/);
  assert.match(migration,/app_storage_scope_retention_unheld\(p_agency_id,'document_blob'\)/);
  assert.match(migration,/jsonb_build_object\('intentId',current_intent\.id::text[\s\S]*'receiptId',p_receipt->>'receiptId'/,
    'the persisted removal receipt must be rebuilt from an allowlist');
  assert.match(migration,/next_event,'leased',next_status,current_intent\.version\+1,p_lease_fence,event_details/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_begin_document_blob_removal_effect\(uuid,uuid,uuid,bigint\) TO ocs_document_blob_retention_worker/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_finish_document_blob_removal_effect\(uuid,uuid,uuid,bigint,text,jsonb,integer,text\) TO ocs_document_blob_retention_worker/);
  assert.doesNotMatch(migration,/GRANT EXECUTE ON FUNCTION public\.app_(?:begin|finish)_document_blob_removal_effect[^;]*TO ocs_app/i);
  assert.doesNotMatch(migration,/removeIfUnchanged|storage\.delete|DELETE\s+FROM/i,'the database effect guard records a result but does not delete storage or rows');
});

 test('persistence inventory taxonomy is admitted by the final database constraint without adding a purge path', () => {
  const migration = readFileSync(path.join(migrationRoot, '205_immutable_contact_challenge_key_registry.sql'), 'utf8');
  const taxonomyMigration = readFileSync(path.join(migrationRoot, '244_ai_usage_ledger_retention_class.sql'), 'utf8');
  const attachmentQuarantineMigration=readFileSync(path.join(migrationRoot,'306_email_attachment_quarantine_records.sql'),'utf8');
  const currentTaxonomyMigration=readFileSync(path.join(migrationRoot,'374_staff_shared_views.sql'),'utf8');
  const accepted = new Set([...`${migration}\n${taxonomyMigration}\n${attachmentQuarantineMigration}\n${currentTaxonomyMigration}`.matchAll(/'([a-z_]+)'/g)].map(([, value]) => value));
  for (const dataClass of RETENTION_DATA_CLASSES) assert.ok(accepted.has(dataClass), `${dataClass} is accepted by the DB taxonomy`);
  assert.match(migration, /DROP CONSTRAINT agency_retention_policy_drafts_data_class_check/);
  assert.match(migration, /ADD CONSTRAINT agency_retention_policy_drafts_data_class_check/);
  assert.doesNotMatch(migration, /DELETE\s+FROM|DROP\s+TABLE/i);
  assert.equal(RETENTION_DATA_CLASSES.length, 69);
});

test('cryptographic key registries remain permanent tombstones outside tenant retention',()=>{
  const tables=Object.entries(PERSISTENCE_TABLE_CLASSIFICATION)
    .filter(([,classification])=>classification.dataClasses.includes('cryptographic_key_registry'));
  assert.equal(tables.length,12,'contact, rate-limit, and Portal key material registries are all classified');
  assert.ok(tables.some(([table,classification])=>table==='contact_challenge_key_registry'&&classification.scope==='platform'));
  assert.ok(tables.some(([table,classification])=>table==='ocs_rate_limit_retired_keys'&&classification.scope==='platform'));
  assert.ok(tables.some(([table,classification])=>table==='portal_delivery_encryption_key_versions'&&classification.scope==='agency'));
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.cryptographic_key_registry,'source_not_tenant_scoped');
  assert.ok(!RETENTION_POLICY_DRAFTABLE_CLASSES.includes('cryptographic_key_registry'));

  const migrations=readdirSync(migrationRoot).filter(name=>name.endsWith('.sql'))
    .map(name=>readFileSync(path.join(migrationRoot,name),'utf8')).join('\n');
  for(const [table] of tables){
    const escaped=table.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    assert.match(migrations,new RegExp(`\\bCREATE TABLE(?: public)?\\.${escaped}\\b|\\bCREATE TABLE ${escaped}\\b`),`${table} is present in the migration inventory`);
    assert.doesNotMatch(migrations,new RegExp(`\\b(?:DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?|DROP\\s+TABLE)\\s+(?:public\\.)?${escaped}\\b`,'i'),
      `${table} cannot be physically purged or have its permanent key ID forgotten`);
  }
  const contactRegistry=readFileSync(path.join(migrationRoot,'205_immutable_contact_challenge_key_registry.sql'),'utf8');
  const contactAudit=readFileSync(path.join(migrationRoot,'206_contact_challenge_key_registry_audit.sql'),'utf8');
  const portalKey=readFileSync(path.join(migrationRoot,'263_portal_delivery_encryption_key_lifecycle.sql'),'utf8');
  assert.match(contactRegistry,/contact_challenge_key_registry_immutable[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(contactAudit,/contact_challenge_key_registry_events_immutable[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(portalKey,/OLD\.status='active' AND NEW\.status='decrypt_only'[\s\S]*?OLD\.status='decrypt_only' AND NEW\.status='retired'/);
});

test('archive observations inherit document metadata/blob governance without an independent retention class',()=>{
  assert.deepEqual(PERSISTENCE_TABLE_CLASSIFICATION.document_archive_observations.dataClasses,['document_metadata','document_blob']);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.document_archive_observations.scope,'agency');
  assert.equal(RETENTION_DATA_CLASSES.includes('document_archive_observations'),false);
});

test('private durable family evidence inherits metadata/blob lifecycle without independent disposal approval',()=>{assert.deepEqual(PERSISTENCE_TABLE_CLASSIFICATION.document_family_proposal_evidence.dataClasses,['document_metadata','document_blob']);assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.document_family_proposal_evidence.scope,'agency');assert.equal(RETENTION_DATA_CLASSES.includes('document_family_proposal_evidence'),false)});

test('family human review requests and decisions inherit metadata/blob lifecycle without independent purge authority',()=>{for(const table of ['document_family_review_requests','document_family_review_decisions']){assert.deepEqual(PERSISTENCE_TABLE_CLASSIFICATION[table].dataClasses,['document_metadata','document_blob']);assert.equal(PERSISTENCE_TABLE_CLASSIFICATION[table].scope,'agency');assert.equal(RETENTION_DATA_CLASSES.includes(table),false)}});


test('immutable document family disposition candidates inherit both parent classes at agency scope', () => {
  assert.deepEqual(PERSISTENCE_TABLE_CLASSIFICATION.document_family_disposition_plans, {
    dataClasses: ['document_metadata', 'document_blob'], scope: 'agency',
  });
  assert.ok(!RETENTION_DATA_CLASSES.includes('document_family_disposition_plan'));
  assert.ok(!RETENTION_POLICY_DRAFTABLE_CLASSES.includes('document_family_disposition_plan'));
});

test('durable family consent facts inherit the parent metadata/blob lifecycle without an independent retention class',()=>{
 for(const table of ['document_family_consent_requests','document_family_consent_decisions','document_family_consent_revocations','document_family_consent_cancellations'])assert.deepEqual(PERSISTENCE_TABLE_CLASSIFICATION[table],PERSISTENCE_TABLE_CLASSIFICATION.documents);
 assert.ok(!RETENTION_DATA_CLASSES.includes('document_family_consent'));assert.ok(!RETENTION_POLICY_DRAFTABLE_CLASSES.includes('document_family_consent'));
});
