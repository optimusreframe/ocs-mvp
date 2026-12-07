import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PERSISTENCE_TABLE_CLASSIFICATION } from '../../packages/ocs-domain/src/persistence-inventory.js';
import { RETENTION_AGENCY_HOLDABLE_CLASSES, RETENTION_HOLD_ENFORCEMENT_PATHS, RETENTION_POLICY_DRAFTABLE_CLASSES, RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS } from '../../packages/ocs-domain/src/retention-policy.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8');
const app = read('server/app.js');

function route(method, pathName) {
  const start = app.indexOf(`app.${method}('${pathName}'`);
  assert.notEqual(start, -1, `${method.toUpperCase()} ${pathName} is registered`);
  const next = app.indexOf('\n  app.', start + 1);
  return app.slice(start, next === -1 ? undefined : next);
}

test('business-data deletion sinks remain connected to the tenant retention hold inventory', () => {
  const importReversal = route('post', '/v1/import-center/batches/:batchId/reverse');
  assert.match(importReversal, /lockImportReversalRetentionHolds\(db,request\.actor\.agencyId,check\.items\)/);
  assert.match(importReversal, /addImportReversalHoldBlockers\(lockedCheck,held\.activeClasses\)/);
  for(const table of ['claim_policyholders','claims','properties','policyholders','clients'])assert.match(importReversal,new RegExp(`DELETE FROM ${table}`),`${table} is an import-reversal sink protected by per-item hold blockers`);

  const annotationDelete = route('delete', '/v1/finance/source-rows/:sourceRowId/annotation');
  assert.match(annotationDelete, /lockRetentionHoldClass\(db,request\.actor\.agencyId,'finance_annotation'\)/);
  assert.match(annotationDelete, /DELETE FROM finance_reconciliation_annotations/);

  const clientDelete = route('delete', '/v1/clients/:clientId');
  assert.match(clientDelete, /lockRetentionHoldClass\(db,request\.actor\.agencyId,'client_record'\)/,
    'direct client soft deletion must serialize with class-wide legal holds');
  assert.match(clientDelete, /UPDATE clients SET status='deleted'/);
  for(const [routePath,dataClass] of [
    ['/v1/clients/:clientId/policyholders/:policyholderId','policyholder_record'],
    ['/v1/properties/:propertyId','property_record'],
    ['/v1/policies/:policyId','policy_record'],
    ['/v1/properties/:propertyId/mortgages/:mortgageId','mortgage_record'],
  ])assert.match(route('delete',routePath),new RegExp(`lockRetentionHoldClass\\(db,request\\.actor\\.agencyId,'${dataClass}'\\)`),`${dataClass} deletion must serialize with its tenant hold`);

  const claimUpdate = route('patch', '/v1/claims/:claimId');
  assert.match(claimUpdate, /lockRetentionHoldClass\(db,request\.actor\.agencyId,'claim_relationship_record'\)/);
  assert.match(claimUpdate, /DELETE FROM claim_policyholders/);

  const exportRevoke = route('delete', '/v1/exports/:exportId');
  assert.match(exportRevoke, /UPDATE claim_exports SET status='revoked'/,
    'export revoke changes access state but does not remove the held artifact');
  assert.doesNotMatch(exportRevoke, /DELETE\s+FROM|privateStorageAdapter\.remove/,
    'the HTTP revoke route is not a physical-retention sink');
  const calendarCancel = route('delete', '/v1/calendar/events/:eventId');
  assert.match(calendarCancel, /status='cancelled'/,
    'calendar DELETE is a reversible lifecycle transition that retains event history');
  assert.doesNotMatch(calendarCancel, /DELETE\s+FROM/,
    'calendar cancellation is not a physical-retention sink');

  const personalClientViewDelete=route('delete','/v1/client-views/:viewId');
  assert.match(personalClientViewDelete,/lockRetentionHoldClass\(db,request.actor.agencyId,'staff_client_view'\)/);
  assert.match(personalClientViewDelete,/name=NULL,configuration=NULL,status='deleted'/);
  assert.doesNotMatch(personalClientViewDelete,/DELETE\s+FROM/);
  const personalViewDelete=route('delete','/v1/claim-views/:viewId');
  assert.match(personalViewDelete,/lockRetentionHoldClass\(db,request.actor.agencyId,'staff_claim_view'\)/);
  assert.match(personalViewDelete,/name=NULL,configuration=NULL,status='deleted'/);
  const publicDeletePaths = [...app.matchAll(/app\.delete\('([^']+)'/g)].map(([, pathName]) => pathName).sort();
  assert.deepEqual(publicDeletePaths, [
    '/v1/agency/invitation-drafts/:draftId',
    '/v1/calendar/events/:eventId',
    '/v1/claim-views/:viewId',
    '/v1/client-views/:viewId',
    '/v1/clients/:clientId',
    '/v1/clients/:clientId/policyholders/:policyholderId',
    '/v1/exports/:exportId',
    '/v1/finance/source-rows/:sourceRowId/annotation',
    '/v1/policies/:policyId',
    '/v1/properties/:propertyId',
    '/v1/properties/:propertyId/mortgages/:mortgageId',
    '/v1/shared-claim-views/:viewId',
    '/v1/shared-claim-views/:viewId/grants/:grantId',
    '/v1/shared-client-views/:viewId',
    '/v1/shared-client-views/:viewId/grants/:grantId',
  ], 'new public DELETE routes require an explicit retention classification');
});

test('Admin hold enforcement inventory names only reviewed tenant deletion and cleanup consumers',()=>{
  const expected=['staff_shared_view','staff_client_view','staff_claim_view','claim_export','claim_export_job','claim_record','claim_relationship_record','client_record','document_blob','finance_annotation','idempotency_snapshot','mortgage_record','policy_extraction_job','policy_record','policyholder_record','property_record'].sort();
  assert.deepEqual(Object.keys(RETENTION_HOLD_ENFORCEMENT_PATHS).sort(),expected);
  for(const dataClass of expected){
    assert.ok(RETENTION_AGENCY_HOLDABLE_CLASSES.includes(dataClass),`${dataClass} is eligible for an agency-scoped hold`);
    assert.ok(RETENTION_HOLD_ENFORCEMENT_PATHS[dataClass].length>0,`${dataClass} describes at least one known consumer`);
    assert.equal(new Set(RETENTION_HOLD_ENFORCEMENT_PATHS[dataClass]).size,RETENTION_HOLD_ENFORCEMENT_PATHS[dataClass].length,`${dataClass} has no duplicate consumer label`);
  }
  for(const pathId of ['request_retry_after_expiry','idempotency_retention_worker'])assert.ok(RETENTION_HOLD_ENFORCEMENT_PATHS.idempotency_snapshot.includes(pathId));
  assert.match(read('server/db/purge-expired-idempotency.js'),/data_class='idempotency_snapshot'/);
  assert.match(route('delete','/v1/finance/source-rows/:sourceRowId/annotation'),/data_class|finance_annotation/);
  assert.match(read('server/exports/purge-expired-claim-exports.js'),/data_class='claim_export'/);
  assert.match(read('server/exports/purge-expired-claim-export-jobs.js'),/data_class='claim_export_job'/);
  assert.match(read('server/db/purge-expired-policy-extraction-jobs.js'),/data_class='policy_extraction_job'/);
  assert.match(read('server/documents/storage-reconcile.js'),/agency_retention_holds/);
  assert.match(read('server/db/migrations/254_document_blob_removal_effect_guard.sql'),/document_blob/);
});

test('finance annotations and import staging keep their explicit, hold-aware lifecycles outside generic purge', () => {
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const finance=read('server/db/migrations/083_accounting_read_mirror.sql');
  const importSchema=read('server/db/migrations/044_import_center_batches.sql');
  const importReversal=read('server/db/migrations/046_import_reversal.sql');
  const annotationUpsert=route('put','/v1/finance/source-rows/:sourceRowId/annotation');
  const annotationDelete=route('delete','/v1/finance/source-rows/:sourceRowId/annotation');
  const importDecision=route('post','/v1/import-center/batches/:batchId/decision');
  const importReverse=route('post','/v1/import-center/batches/:batchId/reverse');

  assert.match(inventory,/finance_reconciliation_annotations: 'finance_annotation'/);
  assert.match(inventory,/import_batches: 'import_staging'/);
  assert.match(inventory,/import_source_records: 'import_source_map'/);
  assert.match(domain,/finance_annotation: 'no_safe_terminal_state'/);
  assert.match(domain,/import_staging: 'no_safe_terminal_state'/);
  assert.match(domain,/import_source_map: 'lineage_requires_manual_review'/);

  assert.match(finance,/GRANT SELECT ON finance_source_rows TO ocs_app/,
    'the source mirror stays read-only to the application');
  assert.match(finance,/GRANT SELECT,INSERT,UPDATE,DELETE ON finance_reconciliation_annotations TO ocs_app/,
    'local reconciliation is a separate tenant-scoped annotation');
  assert.match(annotationUpsert,/sourceVersion!==source\.sourceVersion/);
  assert.match(annotationUpsert,/expected===0[\s\S]*?INSERT INTO finance_reconciliation_annotations/);
  assert.match(annotationUpsert,/version=version\+1[\s\S]*?WHERE agency_id=\$1 AND source_row_id=\$2 AND version=\$3/,
    'editing an annotation requires an optimistic version match');
  assert.match(annotationDelete,/lockRetentionHoldClass\(db,request\.actor\.agencyId,'finance_annotation'\)/);
  assert.match(annotationDelete,/DELETE FROM finance_reconciliation_annotations/);
  assert.match(annotationDelete,/finance\.annotation\.deleted/);

  assert.match(importSchema,/status IN \('draft','pending','applied','rejected','cancelled'\)/);
  assert.match(importSchema,/status IN \('draft','pending'\).*jsonb_array_length\(items\)=item_count/);
  assert.match(importSchema,/status NOT IN \('draft','pending'\).*jsonb_array_length\(items\)=0/,
    'all terminal import decisions erase staged candidate payloads');
  assert.match(importSchema,/GRANT SELECT,INSERT ON import_source_records TO ocs_app/);
  assert.doesNotMatch(importSchema,/GRANT\s+(?:DELETE|ALL)[^;]*import_source_records\s+TO\s+ocs_app/i);
  assert.match(importDecision,/items=\x27\[\]\x27::jsonb/);
  assert.match(importReversal,/claim_id_snapshot uuid[\s\S]*?client_id_snapshot uuid/);
  assert.match(importReverse,/lockImportReversalRetentionHolds\(db,request\.actor\.agencyId,check\.items\)/);
  assert.match(importReverse,/evaluateImportReversal\(db,request\.actor\.agencyId,batch\)/);
  assert.match(importReverse,/import_batch\.reversed/);
  assert.doesNotMatch(`${app}\n${read('server/import-reversal.js')}`,
    /DELETE\s+FROM\s+(?:public\.)?import_(?:batches|source_records)\b/i,
    'batch payload and source lineage have no generic physical-purge sink');
});

test('finance source mirror is synthetic, immutable to the app role, and retained until a reviewed replacement lifecycle exists',()=>{
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const schema=read('server/db/migrations/083_accounting_read_mirror.sql');
  const seed=read('server/db/seed.sql');
  const sourceRead=route('get','/v1/finance/source-rows');
  const annotationUpsert=route('put','/v1/finance/source-rows/:sourceRowId/annotation');
  const annotationDelete=route('delete','/v1/finance/source-rows/:sourceRowId/annotation');

  assert.match(inventory,/finance_source_rows: 'finance_source_mirror'/);
  assert.match(domain,/finance_source_mirror: 'no_safe_terminal_state'/);
  assert.match(schema,/source_snapshot_id text[\s\S]*?source_version text[\s\S]*?UNIQUE \(agency_id,source_snapshot_id,source_reference\)/);
  assert.match(schema,/GRANT SELECT ON finance_source_rows TO ocs_app/);
  assert.doesNotMatch(schema,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*finance_source_rows\s+TO\s+ocs_app/i);
  assert.match(schema,/FOREIGN KEY \(agency_id,source_row_id\) REFERENCES finance_source_rows\(agency_id,id\)/,
    'reconciliation annotations block accidental source-row deletion by default');
  assert.match(schema,/PRIMARY KEY \(agency_id,id\)[\s\S]*?UNIQUE \(agency_id,source_row_id\)/,
    'annotation identity and one-to-one source association are tenant-scoped');
  assert.match(schema,/CHECK \(status<>'associated' OR claim_id IS NOT NULL\)/);
  assert.match(schema,/FOREIGN KEY \(agency_id,claim_id\) REFERENCES claims\(agency_id,id\)/,
    'claim associations cannot cross agency boundaries');
  assert.match(schema,/note text NOT NULL DEFAULT '' CHECK \(length\(note\) <= 500\)/);
  assert.match(schema,/source_version text NOT NULL[\s\S]*?version integer NOT NULL DEFAULT 1/);
  assert.match(seed,/All rows below are fabricated local fixtures/);
  assert.match(seed,/Read-only synthetic accounting mirror fixture/);
  assert.match(sourceRead,/requirePermission\(request,reply,'finance\.read'\)/);
  assert.match(sourceRead,/readFinanceContextPage\(db,\{agencyId:request\.actor\.agencyId/,'mirror read retains its tenant-bound atomic context helper');
  const mirrorContext=read('server/finance-read-context.js');
  assert.match(mirrorContext,/FROM finance_source_rows/);
  assert.doesNotMatch(mirrorContext,/(?:INSERT INTO|UPDATE|DELETE FROM)\s+finance_source_rows/,'read context cannot mutate the immutable mirror');
  assert.doesNotMatch(sourceRead,/\b(?:INSERT|UPDATE|DELETE)\s+(?:INTO\s+)?finance_source_rows\b/i);
  assert.match(annotationUpsert,/If-Match version required/);
  assert.match(annotationUpsert,/source\.sourceVersion!==request\.body\.sourceVersion/);
  assert.match(annotationUpsert,/WHERE agency_id=\$1 AND id=\$2 AND status<>'deleted'/,
    'claim association only accepts a live claim in the current agency');
  assert.match(annotationUpsert,/finance\.annotation\.created'[\s\S]*?sourceVersion:source\.sourceVersion,claimLinked:Boolean\(created\.claimId\),status:created\.status,notePresent:Boolean\(created\.note\)/);
  assert.doesNotMatch(annotationUpsert,/finance\.annotation\.(?:created|updated)'[^;]*note\s*:/,
    'annotation audit metadata records presence, never note contents');
  assert.match(annotationDelete,/finance\.annotation\.deleted'[\s\S]*?sourceVersion:current\.sourceVersion/);
  assert.doesNotMatch(annotationDelete,/audit\(db,request,[\s\S]*?note\s*:/,
    'annotation deletion audit excludes note contents');
  assert.doesNotMatch(app,/finance_source_mirror:\{table:/,'the mirror has no generic retention preview or cleanup source');
});

test('Mitigation partner and share records retain active access history while requests depend on the share',()=>{
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const schema=read('server/db/migrations/033_mitigation_partner_requests.sql');
  const shareLifecycle=read('server/db/migrations/034_mitigation_share_management.sql');
  const shareRead=route('get','/v1/claims/:claimId/mitigation-shares');
  const shareCreate=route('post','/v1/claims/:claimId/mitigation-shares');
  const shareUpdate=route('patch','/v1/claims/:claimId/mitigation-shares/:partnerId');

  assert.match(inventory,/mitigation_partners: 'mitigation_partner_record'/);
  assert.match(inventory,/claim_mitigation_partners: 'mitigation_share_record'/);
  assert.match(domain,/mitigation_partner_record: 'no_safe_terminal_state'/);
  assert.match(domain,/mitigation_share_record: 'no_safe_terminal_state'/);
  assert.match(schema,/CREATE TABLE mitigation_partners[\s\S]*?status IN \('active','suspended','archived'\)/);
  assert.match(schema,/GRANT SELECT ON mitigation_partners,claim_mitigation_partners TO ocs_app/);
  assert.match(shareLifecycle,/ADD COLUMN expires_at timestamptz[\s\S]*?ADD COLUMN version integer/);
  assert.match(schema,/FOREIGN KEY \(agency_id,claim_id,partner_id\)[\s\S]*?REFERENCES claim_mitigation_partners\(agency_id,claim_id,partner_id\)/,
    'request history prevents physical removal of the share relationship');
  assert.match(shareRead,/mitigation_shares\.manage/);
  assert.match(shareCreate,/mitigation_shares\.manage/);
  assert.match(shareUpdate,/status:\{type:'string',enum:\['active','revoked'\]\}/);
  assert.match(shareUpdate,/current\.status==='expired'\?'active':current\.status/,
    'expiry is a derived, restorable state rather than a terminal deletion state');
  assert.match(shareUpdate,/version=version\+1/);
  assert.doesNotMatch(`${app}\n${schema}\n${shareLifecycle}`,
    /DELETE\s+FROM\s+(?:public\.)?(?:mitigation_partners|claim_mitigation_partners)\b/i,
    'staff API and migrations do not provide a partner/share physical purge path');
  assert.doesNotMatch(app,/mitigation_partner_record:\{table:|mitigation_share_record:\{table:/,
    'partner/share records have no generic retention preview source');
});

test('Mitigation partner identity bindings remain security dependencies outside retention drafts',()=>{
  const binding=read('server/db/migrations/035_portal_principal_bindings.sql');
  const principal=read('server/db/migrations/036_auth_principal_registry.sql');
  const lock=read('server/db/migrations/062_lock_active_portal_identities.sql');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const archive=route('patch','/v1/agency/mitigation-partners/:partnerId');

  assert.match(binding,/CREATE TABLE mitigation_partner_identities \([\s\S]*?status text NOT NULL DEFAULT 'active' CHECK \(status IN \('active','suspended','revoked'\)\)/);
  assert.match(binding,/PRIMARY KEY \(agency_id, partner_id, identity_id\)/);
  assert.match(binding,/FOREIGN KEY \(agency_id, partner_id\) REFERENCES mitigation_partners\(agency_id,id\)/);
  assert.match(binding,/GRANT SELECT ON policyholder_portal_identities,mitigation_partner_identities TO ocs_app/);
  assert.match(binding,/CREATE POLICY tenant_isolation ON mitigation_partner_identities[\s\S]*?agency_id = app_current_agency\(\)/);
  assert.match(principal,/ADD CONSTRAINT mitigation_partner_identity_principal_fk[\s\S]*?FOREIGN KEY \(identity_id\) REFERENCES auth_principals\(id\)/);
  assert.match(lock,/identity_link\.status='active' AND partner\.status='active' AND agency\.status='active' AND principal\.status='active'/);
  assert.match(inventory,/mitigation_partner_identities: 'mitigation_identity_binding'/);
  assert.match(domain,/mitigation_identity_binding: 'no_safe_terminal_state'/);
  assert.doesNotMatch(archive,/mitigation_partner_identities|identity_id/,
    'directory archive does not rewrite a security-sensitive identity binding');
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?mitigation_partner_identities/i);
});

test('Global auth principals remain non-tenant-scoped and cannot enter agency retention drafts',()=>{
  const registry=read('server/db/migrations/036_auth_principal_registry.sql');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const migrations=readdirSync(path.join(root,'server/db/migrations'))
    .filter(name=>name.endsWith('.sql')).map(name=>read(`server/db/migrations/${name}`)).join('\n');

  assert.match(registry,/CREATE TABLE auth_principals \([\s\S]*?id uuid PRIMARY KEY,[\s\S]*?status text NOT NULL DEFAULT 'active' CHECK \(status IN \('active','suspended','revoked'\)\)/);
  assert.match(registry,/CREATE FUNCTION app_auth_principal_is_active\(principal_id uuid\)[\s\S]*?SELECT EXISTS \([\s\S]*?principal\.status = 'active'/);
  assert.match(registry,/GRANT EXECUTE ON FUNCTION app_auth_principal_is_active\(uuid\) TO ocs_app/);
  assert.doesNotMatch(registry,/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[\s\S]*?auth_principals\s+TO\s+ocs_app/i);
  assert.match(migrations,/FOREIGN KEY \(user_id\) REFERENCES auth_principals\(id\)/);
  assert.match(migrations,/FOREIGN KEY \(identity_id\) REFERENCES auth_principals\(id\)/);
  assert.match(migrations,/REFERENCES auth_principals\(id\)/);
  assert.doesNotMatch(migrations,/\b(?:UPDATE|DELETE)\s+FROM\s+(?:public\.)?auth_principals\b/i,
    'no application migration supplies a global principal mutation or purge lifecycle');
  assert.match(inventory,/auth_principals: 'auth_principal'/);
  assert.match(domain,/auth_principal: 'source_not_tenant_scoped'/);
  assert.doesNotMatch(app,/auth_principal:\{table:/,
    'global principal has no agency retention preview source');
});

test('OIDC issuer-subject bindings remain trusted global login dependencies outside tenant retention',()=>{
  const binding=read('server/db/migrations/037_verified_identity_bindings.sql');
  const sessions=read('server/db/migrations/039_oidc_staff_sessions.sql');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const migrations=readdirSync(path.join(root,'server/db/migrations'))
    .filter(name=>name.endsWith('.sql')).map(name=>read(`server/db/migrations/${name}`)).join('\n');

  assert.match(binding,/issuer text COLLATE "C" NOT NULL[\s\S]*?subject text COLLATE "C" NOT NULL[\s\S]*?principal_id uuid NOT NULL REFERENCES auth_principals\(id\)/);
  assert.match(binding,/PRIMARY KEY \(issuer, subject\)/);
  assert.match(binding,/COMMENT ON TABLE auth_identity_bindings IS[\s\S]*?not readable by ocs_app/);
  assert.doesNotMatch(binding,/GRANT\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[\s\S]*?auth_identity_bindings\s+TO\s+ocs_app/i);
  assert.match(sessions,/FOREIGN KEY \(issuer,subject\) REFERENCES auth_identity_bindings\(issuer,subject\)/);
  assert.match(sessions,/binding\.status='active'[\s\S]*?principal\.status='active'/);
  assert.doesNotMatch(migrations,/\b(?:UPDATE|DELETE)\s+FROM\s+(?:public\.)?auth_identity_bindings\b/i,
    'session/login migrations do not provide a global identity-binding purge or mutation lifecycle');
  assert.match(inventory,/auth_identity_bindings: 'auth_identity_binding'/);
  assert.match(domain,/auth_identity_binding: 'source_not_tenant_scoped'/);
  assert.doesNotMatch(app,/auth_identity_binding:\{table:/,
    'issuer-subject mappings have no agency retention preview source');
});

test('OIDC staff sessions use hashed short-lived credentials and remain outside agency retention',()=>{
  const sessions=read('server/db/migrations/039_oidc_staff_sessions.sql');
  const lock=read('server/db/migrations/047_lock_active_staff_session.sql');
  const service=read('server/auth/oidc-auth-service.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const migrations=readdirSync(path.join(root,'server/db/migrations'))
    .filter(name=>name.endsWith('.sql')).map(name=>read(`server/db/migrations/${name}`)).join('\n');

  assert.match(sessions,/session_hash bytea PRIMARY KEY CHECK \(octet_length\(session_hash\) = 32\)/);
  assert.match(sessions,/expires_at <= created_at \+ interval '8 hours'/);
  assert.match(sessions,/UPDATE public\.auth_sessions session SET revoked_at=clock_timestamp\(\)/);
  assert.match(sessions,/session\.revoked_at IS NULL AND session\.expires_at>clock_timestamp\(\)/);
  assert.match(lock,/FOR SHARE OF session,binding,principal/);
  assert.match(service,/createHash\('sha256'\)\.update\(token, 'ascii'\)\.digest\(\)/);
  assert.match(inventory,/auth_sessions: 'auth_session'/);
  assert.match(domain,/auth_session: 'source_not_tenant_scoped'/);
  assert.doesNotMatch(migrations,/DELETE\s+FROM\s+(?:public\.)?auth_sessions\b/i,
    'session expiry/revocation is operational and no global purge path is defined');
  assert.doesNotMatch(app,/auth_session:\{table:/,
    'global OIDC sessions have no agency retention preview source');
});

test('Worker identities remain tenant-scoped security controls without a safe tenant-retention terminal state',()=>{
  const identityTables=[
    ['policy_extraction_worker_identities','server/db/migrations/093_policy_extraction_worker_lease.sql'],
    ['claim_export_worker_identities','server/db/migrations/157_claim_export_worker_lease.sql'],
    ['document_scan_worker_identities','server/db/migrations/220_document_scan_worker_identity.sql'],
    ['document_blob_retention_worker_identities','server/db/migrations/253_document_blob_retention_worker_lease.sql'],
    ['portal_delivery_worker_identities','server/db/migrations/259_portal_delivery_worker_lease.sql'],
  ];
  for(const [table,migrationPath] of identityTables){
    const classification=PERSISTENCE_TABLE_CLASSIFICATION[table];
    const migration=read(migrationPath);
    assert.equal(classification.scope,'agency',`${table} is partitioned by tenant`);
    assert.deepEqual(classification.dataClasses,['worker_identity']);
    assert.match(migration,new RegExp(`CREATE TABLE ${table} \\([\\s\\S]*?agency_id uuid NOT NULL REFERENCES agencies\\(id\\)`));
    assert.match(migration,new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY[\\s\\S]*?FORCE ROW LEVEL SECURITY`));
    assert.match(migration,new RegExp(`CREATE POLICY tenant_isolation ON ${table}[\\s\\S]*?agency_id=app_current_agency\\(\\)`));
    assert.doesNotMatch(migration,new RegExp(`GRANT[\\s\\S]*?ON ${table}[\\s\\S]*?TO ocs_app`));
  }
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.worker_identity,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('worker_identity'),false);
  assert.doesNotMatch(app,/worker_identity:\{table:/,'no worker identity table is exposed to generic agency purge preview');
});

test('Platform operator authority and audit are global, versioned, and excluded from agency retention',()=>{
  const registry=read('server/db/migrations/162_platform_operators.sql');
  const lifecycle=read('server/db/migrations/163_platform_operator_management.sql');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const list=route('get','/v1/platform/operators');
  const create=route('post','/v1/platform/operators');
  const update=route('patch','/v1/platform/operators/:principalId');

  assert.match(registry,/CREATE TABLE platform_operators \([\s\S]*?principal_id uuid PRIMARY KEY REFERENCES auth_principals\(id\)/);
  assert.doesNotMatch(registry,/CREATE TABLE platform_operators \([\s\S]*?agency_id/,'operator authority is platform-global rather than a tenant role');
  assert.match(registry,/REVOKE ALL ON TABLE platform_operators FROM PUBLIC, ocs_app/);
  assert.match(lifecycle,/CREATE TABLE platform_operator_events \([\s\S]*?actor_principal_id uuid NOT NULL REFERENCES auth_principals\(id\)[\s\S]*?subject_principal_id uuid NOT NULL REFERENCES auth_principals\(id\)/);
  assert.match(lifecycle,/RAISE EXCEPTION 'platform operator audit events are immutable'/);
  assert.match(lifecycle,/BEFORE UPDATE OR DELETE ON platform_operator_events/);
  assert.match(lifecycle,/current_row\.version<>p_expected_version/);
  assert.match(lifecycle,/IF NOT other_manager THEN[\s\S]*?'last_manager'/);
  assert.match(list,/app_list_platform_operators/);
  assert.match(create,/app_create_platform_operator/);
  assert.match(update,/app_update_platform_operator/);
  assert.match(update,/If-Match operator version required/);
  for(const dataClass of ['platform_operator','platform_operator_event']){
    assert.match(inventory,new RegExp(`${dataClass==='platform_operator'?'platform_operators':'platform_operator_events'}: '${dataClass}'`));
    assert.equal(domain.includes(`${dataClass}: 'source_not_tenant_scoped'`),true);
    assert.doesNotMatch(app,new RegExp(`${dataClass}:\\{table:`),'global operator data has no agency retention source');
  }
  assert.doesNotMatch(`${registry}\n${lifecycle}`,/DELETE\s+FROM\s+(?:public\.)?(?:platform_operators|platform_operator_events)\b/i);
});

test('Support-access retention stays blocked because its record bundle crosses tenant and global control-plane scopes',()=>{
  const schema=read('server/db/migrations/164_persisted_support_access_grants.sql');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const create=route('post','/v1/platform/support-grants');
  const review=route('patch','/v1/agency/support-grants/:grantId/review');
  const idempotencyStart=schema.indexOf('CREATE TABLE support_access_grant_idempotency');
  const idempotencyEnd=schema.indexOf('\n);',idempotencyStart);
  const idempotencySchema=schema.slice(idempotencyStart,idempotencyEnd);

  assert.match(schema,/CREATE TABLE support_access_grants \([\s\S]*?agency_id uuid NOT NULL[\s\S]*?FOREIGN KEY \(agency_id,claim_id\) REFERENCES claims\(agency_id,id\)/);
  assert.match(schema,/ALTER TABLE support_access_grants ENABLE ROW LEVEL SECURITY[\s\S]*?CREATE POLICY tenant_isolation ON support_access_grants/);
  assert.match(schema,/CREATE TABLE support_access_grant_events \([\s\S]*?agency_id uuid NOT NULL[\s\S]*?actor_principal_id uuid NOT NULL REFERENCES auth_principals\(id\)/);
  assert.doesNotMatch(schema,/ALTER TABLE support_access_grant_events ENABLE ROW LEVEL SECURITY/,
    'grant events are read through controlled projections, not direct tenant-scoped table access');
  assert.match(schema,/BEFORE UPDATE OR DELETE ON support_access_grant_events/);
  assert.match(schema,/CREATE TABLE support_access_grant_idempotency \([\s\S]*?requester_id uuid NOT NULL REFERENCES auth_principals\(id\)/);
  assert.doesNotMatch(idempotencySchema,/agency_id/,
    'idempotency is keyed globally by requester principal');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.support_access_grants.scope,'agency');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.support_access_grant_events.scope,'agency');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.support_access_grant_idempotency.scope,'platform');
  for(const dataClass of ['support_access_grant','support_access_grant_event','support_access_grant_idempotency']){
    assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[dataClass],'source_not_tenant_scoped');
    assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes(dataClass),false);
    assert.doesNotMatch(app,new RegExp(`${dataClass}:\\{table:`));
  }
  assert.match(create,/app_request_support_access/);
  assert.match(review,/app_review_support_access/);
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?support_access_grants\b/i);
});

test('Agency root provisioning and status remain owner-controlled and outside tenant retention',()=>{
  const core=read('server/db/migrations/001_core.sql');
  const provisioning=read('server/db/migrations/077_first_agency_provisioning.sql');
  const profile=read('server/db/migrations/078_agency_onboarding_profile.sql');
  const grants=read('server/db/migrations/272_narrow_agency_root_mutation_grants.sql');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const domain=read('packages/ocs-domain/src/retention-policy.js');

  assert.match(core,/CREATE TABLE agencies \([\s\S]*?status text NOT NULL CHECK \(status IN \('active', 'suspended', 'closed'\)\)/);
  assert.match(core,/CREATE POLICY tenant_isolation ON %I USING \(id = app_current_agency\(\)\) WITH CHECK \(id = app_current_agency\(\)\)/);
  assert.match(provisioning,/CREATE FUNCTION app_provision_first_agency[\s\S]*?binding\.status='active'[\s\S]*?principal\.status='active'[\s\S]*?INSERT INTO public\.agencies/);
  assert.match(profile,/CREATE FUNCTION app_provision_first_agency_with_profile[\s\S]*?UPDATE public\.agencies SET legal_name=/);
  assert.match(grants,/REVOKE INSERT,UPDATE ON public\.agencies FROM ocs_app/);
  assert.match(grants,/GRANT UPDATE \([\s\S]*?time_zone[\s\S]*?brand_color\s*\) ON public\.agencies TO ocs_app/);
  assert.match(inventory,/agencies: 'agency_record'/);
  assert.match(domain,/agency_record: 'source_not_tenant_scoped'/);
  assert.doesNotMatch(app,/agency_record:\{table:/);
  assert.doesNotMatch(app,/UPDATE\s+(?:public\.)?agencies\s+SET\s+status/i);
  assert.doesNotMatch(`${core}\n${provisioning}\n${profile}`,/DELETE\s+FROM\s+(?:public\.)?agencies\b/i);
});

test('adjuster license records retain a reversible status lifecycle and immutable, non-purgeable evidence',()=>{
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const licenseMigration=read('server/db/migrations/178_adjuster_license_management.sql');
  const historyMigration=read('server/db/migrations/189_adjuster_license_history_restore.sql');
  const auditMigration=read('server/db/migrations/190_adjuster_license_restore_audit.sql');
  const update=route('patch','/v1/agency/members/:membershipId/licenses/:licenseId');
  const restore=route('post','/v1/agency/members/:membershipId/licenses/:licenseId/history/:version/restore');

  assert.match(inventory,/adjuster_licenses: 'adjuster_license_record'/);
  assert.match(domain,/adjuster_license_record: 'no_safe_terminal_state'/);
  assert.match(licenseMigration,/COMMENT ON COLUMN adjuster_licenses\.status IS[\s\S]*?Revoked is terminal; license records are retained/);
  assert.match(update,/current\.status==='revoked'[\s\S]*?UPDATE adjuster_licenses/);
  assert.match(update,/agency\.adjuster_license\.revoked/);
  assert.match(restore,/app_restore_adjuster_license/);
  assert.match(restore,/restored\?\.outcome==='terminal'/);
  assert.match(historyMigration,/agency_adjuster_license_history_immutable/);
  const historyLineage=read('server/db/migrations/300_preserve_deleted_adjuster_license_history.sql');
  assert.match(historyMigration,/FOREIGN KEY \(agency_id,license_id\) REFERENCES adjuster_licenses\(agency_id,id\) ON DELETE CASCADE/,
    'the original cascading relationship is recorded as historical schema');
  assert.match(historyLineage,/DROP CONSTRAINT agency_adjuster_license_history_agency_id_membership_id_fkey/);
  assert.match(historyLineage,/DROP CONSTRAINT agency_adjuster_license_history_agency_id_license_id_fkey/);
  assert.match(historyLineage,/CREATE OR REPLACE FUNCTION reject_agency_adjuster_license_history_mutation\(\)[\s\S]*?adjuster license history is immutable/);
  assert.match(historyLineage,/CREATE OR REPLACE FUNCTION reject_agency_membership_history_mutation\(\)[\s\S]*?agency membership history is immutable/);
  assert.doesNotMatch(historyLineage,/pg_trigger_depth\(\)/,'history cannot be deleted through a nested cascade after its live-row FKs are removed');
  assert.doesNotMatch(historyLineage,/DELETE\s+FROM|TRUNCATE\s+TABLE|DROP\s+TABLE/i);
  assert.match(auditMigration,/agency\.adjuster_license\.restored/);
  assert.doesNotMatch(`${app}\n${licenseMigration}\n${historyMigration}`,/DELETE\s+FROM\s+(?:public\.)?adjuster_licenses\b/i,
    'operational API and migrations retain the current license row and all immutable versions');
  assert.doesNotMatch(app,/adjuster_license_record:\{table:/,'license evidence has no generic retention preview source');
});

test('published claim workflows stay immutable, referenced by claims, and outside generic retention purge',()=>{
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const core=read('server/db/migrations/001_core.sql');
  const publication=read('server/db/migrations/113_publish_agency_workflow_drafts.sql');
  const draftUpdate=route('patch','/v1/agency/workflow-drafts/:draftId');
  const publish=route('post','/v1/agency/workflow-drafts/:draftId/publish');
  const rollback=route('post','/v1/agency/workflow-versions/:workflowId/rollback');

  assert.match(inventory,/claim_workflows: 'claim_workflow'/);
  assert.match(domain,/claim_workflow: 'no_safe_terminal_state'/);
  assert.match(core,/FOREIGN KEY \(agency_id, workflow_id, workflow_version\) REFERENCES claim_workflows\(agency_id, id, version\)/);
  assert.match(publication,/BEFORE UPDATE OR DELETE ON claim_workflows/);
  assert.match(publication,/OLD\.status='published'[\s\S]*?NEW\.status='published'[\s\S]*?published claim workflow versions are immutable/);
  assert.match(draftUpdate,/status:\{type:'string',enum:\['draft','archived'\]\}/);
  assert.match(publish,/INSERT INTO claim_workflows[\s\S]*?'published'/);
  assert.match(rollback,/INSERT INTO claim_workflows[\s\S]*?'published'[\s\S]*?agency\.workflow\.reversion_published/);
  assert.doesNotMatch(`${app}\n${publication}`,/DELETE\s+FROM\s+(?:public\.)?claim_workflows\b/i,
    'the app has no physical workflow version deletion path');
  assert.doesNotMatch(app,/claim_workflow:\{table:/,'published versions and their referenced history are not generic retention candidates');
});

test('portal delivery outbox stays non-draftable while ambiguous delivery and encrypted lineage remain unresolved',()=>{
  const domain=read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const table=read('server/db/migrations/197_portal_delivery_outbox.sql');
  const ambiguous=read('server/db/migrations/258_portal_delivery_ambiguous_outcomes.sql');
  const lease=read('server/db/migrations/259_portal_delivery_worker_lease.sql');
  const humanReview=read('server/db/migrations/260_portal_delivery_human_review.sql');
  const keyLifecycle=read('server/db/migrations/263_portal_delivery_encryption_key_lifecycle.sql');
  const worker=read('server/notifications/portal-delivery-worker.js');
  const repository=read('server/notifications/portal-delivery-worker-repository.js');

  assert.match(domain,/portal_delivery_outbox:\s*'no_safe_terminal_state'/);
  assert.match(inventory,/portal_delivery_outbox: 'portal_delivery_outbox'/);
  assert.match(table,/FOREIGN KEY \(agency_id,policyholder_id\) REFERENCES policyholders\(agency_id,id\)(?!\s+ON DELETE)/,
    'policyholder lifecycle cannot cascade-delete delivery history');
  assert.match(table,/REVOKE ALL ON portal_delivery_outbox FROM PUBLIC,ocs_app/);
  assert.match(ambiguous,/review_required/,'provider outcomes with uncertain acceptance stay in manual review');
  assert.match(lease,/lease_expired_review','processing','review_required'[\s\S]*?SET status='review_required',failure_code='provider_ambiguous'/,
    'an expired lease does not make a message safe to resend or purge');
  assert.match(humanReview,/FOREIGN KEY\(agency_id,intent_id\) REFERENCES portal_delivery_outbox\(agency_id,id\) ON DELETE RESTRICT/);
  assert.match(humanReview,/portal_delivery_review_events_immutable[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(lease,/FOREIGN KEY\(agency_id,intent_id\) REFERENCES portal_delivery_outbox\(agency_id,id\) ON DELETE RESTRICT/,
    'immutable provider transition events retain their parent outbox intent');
  assert.match(lease,/portal_delivery_events_immutable[\s\S]*?BEFORE UPDATE OR DELETE/);
  assert.match(humanReview,/COMMENT ON TABLE public\.portal_delivery_review_events IS[\s\S]*?Stores no destination, message, free-text note, receipt, or retry request/,
    'manual review history contains bounded evidence labels only');
  assert.match(keyLifecycle,/retained_count<>0[\s\S]*?portal delivery ciphertext still references the key/,
    'key retirement is gated by retained encrypted payloads');
  assert.doesNotMatch(`${worker}\n${repository}\n${app}`,/DELETE\s+FROM\s+(?:public\.)?portal_delivery_outbox\b/i,
    'delivery workers and app routes have no physical outbox purge path');
  assert.doesNotMatch(app,/portal_delivery_outbox:\{table:/,'the outbox has no agency retention preview source');
});

test('every visible DELETE route is classified as held physical deletion or reversible status change',()=>{
  const registered=[...app.matchAll(/app\.delete\('([^']+)'/g)].map(match=>match[1]);
  const expected=[
    '/v1/agency/invitation-drafts/:draftId',
    '/v1/finance/source-rows/:sourceRowId/annotation',
    '/v1/clients/:clientId/policyholders/:policyholderId',
    '/v1/clients/:clientId',
    '/v1/properties/:propertyId',
    '/v1/policies/:policyId',
    '/v1/properties/:propertyId/mortgages/:mortgageId',
    '/v1/exports/:exportId',
    '/v1/claim-views/:viewId',
    '/v1/client-views/:viewId',
    '/v1/shared-claim-views/:viewId',
    '/v1/shared-client-views/:viewId',
    '/v1/shared-claim-views/:viewId/grants/:grantId',
    '/v1/shared-client-views/:viewId/grants/:grantId',
    '/v1/calendar/events/:eventId',
  ];
  assert.deepEqual(registered,expected,'new DELETE routes must be classified before being added');

  const privateViewDelete=route('delete','/v1/claim-views/:viewId');
  assert.match(privateViewDelete,/name=NULL,configuration=NULL,status='deleted'/);
  assert.match(privateViewDelete,/lockRetentionHoldClass\(db,request.actor.agencyId,'staff_claim_view'\)/);
  const logicalDeletes=[
    ['/v1/agency/invitation-drafts/:draftId',/SET status='cancelled'/],
    ['/v1/clients/:clientId/policyholders/:policyholderId',/UPDATE policyholders SET status='deleted'/],
    ['/v1/clients/:clientId',/UPDATE clients SET status='deleted'/],
    ['/v1/properties/:propertyId',/UPDATE properties SET status='deleted'/],
    ['/v1/policies/:policyId',/UPDATE policies SET status='deleted'/],
    ['/v1/properties/:propertyId/mortgages/:mortgageId',/UPDATE property_mortgages SET status='deleted'/],
    ['/v1/exports/:exportId',/UPDATE claim_exports SET status='revoked'/],
    ['/v1/calendar/events/:eventId',/UPDATE calendar_events SET status='cancelled'/],
  ];
  for(const [pathName,transition] of logicalDeletes){
    const handler=route('delete',pathName);
    assert.match(handler,transition,`${pathName} keeps the record in a reversible/versioned lifecycle`);
    assert.doesNotMatch(handler,/\bDELETE\s+FROM\b/i,`${pathName} cannot silently become a physical deletion sink`);
  }
});

test('retention workers recheck holds at deletion and keep operational cleanup separate', () => {
  const exports = read('server/exports/purge-expired-claim-exports.js');
  assert.match(exports, /pg_advisory_lock\(hashtextextended\(\$1,0\)\)/);
  assert.match(exports, /agency_retention_holds hold[\s\S]*?data_class='claim_export'[\s\S]*?FOR UPDATE OF export/);
  assert.match(exports, /Keep the session locks through both storage and metadata cleanup/);

  const extractionJobs = read('server/db/purge-expired-policy-extraction-jobs.js');
  assert.match(extractionJobs, /pg_advisory_xact_lock\(hashtextextended\(\$1,0\)\)/);
  assert.match(extractionJobs, /DELETE FROM policy_extraction_jobs[\s\S]*?agency_retention_holds hold[\s\S]*?data_class='policy_extraction_job'/);
  assert.match(extractionJobs, /if \(rowCount === 1\)[\s\S]*?INSERT INTO audit_events[\s\S]*?'policy\.extraction_job\.purged'/,
    'each committed policy extraction job purge retains one minimized system audit event');

  const idempotency = read('server/db/purge-expired-idempotency.js');
  assert.match(idempotency, /agency_retention_holds hold[\s\S]*?data_class='idempotency_snapshot'/);
  assert.match(idempotency, /pg_advisory_xact_lock\(hashtextextended\(\$1,0\)\)/);

  const storage = read('server/documents/storage-reconcile.js');
  assert.match(storage, /FROM agency_retention_holds[\s\S]*?document_blob[\s\S]*?claim_export/);
  assert.match(storage, /if \(apply && process\.env\.OCS_LOCAL_STORAGE_RECONCILE_QUIESCED !== '1'\)/);
  assert.match(storage, /Apply mode requires the validated local storage reconciliation entrypoint/);

  const holdTransitions=read('server/db/migrations/248_retention_hold_export_cleanup_lock.sql');
  assert.match(holdTransitions,/app_create_retention_hold\([\s\S]*?pg_advisory_xact_lock\(hashtextextended\(p_agency_id::text\|\|':'\|\|p_data_class,0\)\)/,
    'hold creation serializes on the same tenant/class key used by class-wide purgers');
  assert.match(holdTransitions,/app_release_retention_hold\([\s\S]*?pg_advisory_xact_lock\(hashtextextended\(p_agency_id::text\|\|':'\|\|hold_class,0\)\)/,
    'hold release uses the same lock before changing whether retention is permitted');
});

test('persistent retention DELETE sinks are bounded, tenant-scoped, hold-aware and local-only', () => {
  const idempotency = read('server/db/purge-expired-idempotency.js');
  const idempotencyDelete = idempotency.slice(idempotency.indexOf('WITH expired AS'));
  assert.match(idempotencyDelete, /record\.expires_at <= now\(\)/);
  assert.match(idempotencyDelete, /record\.agency_id=ANY\(\$2::uuid\[\]\)/);
  assert.match(idempotencyDelete, /LIMIT \$1\s+FOR UPDATE OF record SKIP LOCKED[\s\S]*?DELETE FROM idempotency_records/);
  assert.match(idempotencyDelete, /agency_retention_holds[\s\S]*?data_class='idempotency_snapshot'[\s\S]*?status='active'/);
  assert.match(idempotency, /OCS_RUNTIME !== 'local-development'/);
  assert.match(idempotency, /assertOcsLocalAdminMigrationDatabaseUrl/);

  const policyJobs = read('server/db/purge-expired-policy-extraction-jobs.js');
  assert.match(policyJobs, /status IN \('succeeded','failed','cancelled'\)[\s\S]*?updated_at <= \$1/);
  assert.match(policyJobs, /LIMIT \$2 FOR UPDATE SKIP LOCKED/);
  assert.match(policyJobs, /agency_retention_holds[\s\S]*?data_class='policy_extraction_job'[\s\S]*?status='active'/);
  assert.match(policyJobs, /agency_ai_usage_reservations[\s\S]*?usage\.status='reserved'/,
    'a reserved AI usage record prevents deleting its source job');
  assert.match(policyJobs, /pg_advisory_xact_lock\(hashtextextended\(\$1,0\)\)/);
  assert.match(policyJobs, /DELETE FROM policy_extraction_jobs extraction[\s\S]*?agency_retention_holds[\s\S]*?agency_ai_usage_reservations/);
  assert.match(policyJobs, /serializeSafeAuditChanges\('policy\.extraction_job\.purged',\{status:'purged'\}\)[\s\S]*?ocs-policy-job-retention:/);
  assert.match(policyJobs, /OCS_RUNTIME !== 'local-development'/);
  assert.match(policyJobs, /assertOcsLocalAdminMigrationDatabaseUrl/);

  const exports = read('server/exports/purge-expired-claim-exports.js');
  assert.match(exports, /agency_retention_holds[\s\S]*?data_class='claim_export'[\s\S]*?status='active'/);
  assert.match(exports, /pg_advisory_lock\(hashtextextended\(\$1,0\)\)/);
  assert.match(exports, /UPDATE claim_exports SET status='expired'[\s\S]*?COMMIT/);
  assert.match(exports, /serializeSafeAuditChanges\('claim_export\.expired'/,
    'the maintenance writer validates expiry metadata against the reviewed JavaScript audit shape before SQL');
  assert.match(exports, /privateStorageAdapter\.remove\([\s\S]*?DELETE FROM claim_exports[\s\S]*?status='expired'[\s\S]*?expires_at <= \$3/);
  assert.match(exports, /if \(heldClassLocks\.length && !discardConnection\) await releaseClassLocks\(\)/,
    'the tenant/class lock spans both object and metadata removal and is not released through an unconfirmed connection');

  const exportJobs = read('server/exports/purge-expired-claim-export-jobs.js');
  assert.match(exportJobs, /status IN \('ready','failed','cancelled'\)[\s\S]*updated_at <= \$1/);
  assert.match(exportJobs, /agency_retention_holds[\s\S]*data_class='claim_export_job'[\s\S]*status='active'/);
  assert.match(exportJobs, /idempotency_records[\s\S]*claim-export-job\.create[\s\S]*claim-export-job\.cancel[\s\S]*expires_at>clock_timestamp\(\)/,
    'live create and cancel replay snapshots preserve their terminal job');
  assert.match(exportJobs, /DELETE FROM claim_export_jobs job[\s\S]*agency_retention_holds[\s\S]*idempotency_records/);
  assert.match(exportJobs, /claim-export-job:\$\{row\.agency_id\}:\$\{row\.id\}/,
    'terminal deletion serializes with replay validation on the same tenant/job advisory lock');
  assert.match(exportJobs, /INSERT INTO audit_events[\s\S]*claim_export_job\.purged/);
  assert.match(exportJobs, /serializeSafeAuditChanges\('claim_export_job\.purged'/,
    'the queue writer validates its minimized purge event before SQL');
  assert.doesNotMatch(exportJobs, /\b(?:DELETE|UPDATE)\s+claim_exports\b/i,
    'job retention is independent of private artifact cleanup');
  assert.match(exportJobs, /OCS_RUNTIME !== 'local-development'/);
  assert.match(exportJobs, /assertOcsLocalAdminMigrationDatabaseUrl/);
  assert.match(app, /if\(lockForReplay\)await db\.query\('SELECT pg_advisory_xact_lock[\s\S]*claim-export-job:\$\{actor\.agencyId\}:\$\{jobId\}/,
    'idempotent replay holds the matching lock until its projected response commits');
});

test('policy extraction draft retention remains a count-only preview with human-reviewed terminal states', () => {
  const preview = route('get', '/v1/agency/retention-policy-drafts/:draftId/preview');
  assert.match(app, /policy_extraction_draft:\{table:'policy_extraction_drafts',time:'updated_at',where:"status IN \('rejected','applied'\)"\}/,
    'draft and approved records remain outside the aged candidate count');
  assert.match(preview, /deletionEnabled:false/);
  assert.match(preview, /previewOnly:true/);
  assert.match(preview, /activeHoldCount[\s\S]*?heldAgedRecordCount:activeHoldCount>0\?count\.count:0/);
  const worker = read('server/db/purge-expired-policy-extraction-jobs.js');
  assert.doesNotMatch(worker, /DELETE\s+FROM\s+policy_extraction_drafts/i,
    'job metadata retention never physically removes human-reviewed candidate records');
});

test('claim document extraction draft lineage and review decisions remain outside generic purge', () => {
  const domain = read('packages/ocs-domain/src/retention-policy.js');
  const extractionDomain = read('packages/ocs-domain/src/claim-document-extraction.js');
  const schema = read('server/db/migrations/194_claim_document_extraction_drafts.sql');
  const retentionClass = read('server/db/migrations/195_claim_document_extraction_retention_class.sql');
  const create = route('post', '/v1/claims/:claimId/documents/:documentId/extraction-drafts');
  const update = route('patch', '/v1/claims/:claimId/document-extraction-drafts/:draftId');
  const submit = route('post', '/v1/claims/:claimId/document-extraction-drafts/:draftId/submit');
  const review = route('post', '/v1/claims/:claimId/document-extraction-drafts/:draftId/review');

  assert.match(domain, /claim_document_extraction_draft:\s*'lineage_requires_manual_review'/);
  assert.match(retentionClass, /'claim_document_extraction_draft'/);
  assert.match(schema, /FOREIGN KEY \(agency_id,claim_id\) REFERENCES claims\(agency_id,id\)/);
  assert.match(schema, /FOREIGN KEY \(agency_id,document_id,claim_id\) REFERENCES documents\(agency_id,id,claim_id\)/,
    'candidate history stays linked to its tenant claim and source document');
  const claimDraftTable = schema.match(/CREATE TABLE claim_document_extraction_drafts \(([\s\S]*?)\n\);/)?.[1];
  assert.ok(claimDraftTable, 'claim extraction draft table definition remains discoverable');
  assert.doesNotMatch(claimDraftTable, /ON DELETE\s+(?:CASCADE|SET NULL|SET DEFAULT)/i,
    'claim/document deletion cannot cascade away reviewed candidate lineage');
  assert.match(schema, /GRANT SELECT,INSERT,UPDATE ON claim_document_extraction_drafts TO ocs_app/);
  assert.doesNotMatch(schema, /GRANT\s+(?:DELETE|ALL)[^;]*claim_document_extraction_drafts\s+TO\s+ocs_app/i,
    'the API role has no physical-delete privilege for extraction lineage');
  assert.match(extractionDomain, /The proposer cannot review their own extraction draft/);
  assert.match(extractionDomain, /const status = request\.decision === 'approve' \? 'approved' : 'rejected'/);
  assert.doesNotMatch(extractionDomain, /UPDATE claims|UPDATE policies|UPDATE properties|UPDATE property_mortgages/,
    'approval records chosen fields and does not apply them to business entities');
  assert.match(create, /INSERT INTO claim_document_extraction_drafts[\s\S]*?audit\(db,request,created\.events\[0\]\.type,'claim_document_extraction_draft'/);
  assert.match(update, /status='draft'[\s\S]*?audit\(db,request,events\[0\]\.type,'claim_document_extraction_draft'/);
  assert.match(submit, /UPDATE claim_document_extraction_drafts AS x SET status=\$3[\s\S]*?audit\(db,request,events\[0\]\.type,'claim_document_extraction_draft'/,
    'submission persists the domain transition and its event atomically');
  assert.match(review, /status='pending_review'[\s\S]*?audit\(db,request,events\[0\]\.type,'claim_document_extraction_draft'/);
  for (const handler of [create, update, submit, review]) {
    assert.doesNotMatch(handler, /\bDELETE\s+FROM\b/i, 'the candidate workflow has no physical-delete route');
  }
  assert.doesNotMatch(app, /DELETE\s+FROM\s+(?:public\.)?claim_document_extraction_drafts\b/i,
    'no request route or worker physically deletes claim document extraction drafts');
});

test('import source lineage blocks reversal when claim document extraction drafts still reference a claim', () => {
  const sourceRecords = read('server/db/migrations/044_import_center_batches.sql');
  const reversalMigration = read('server/db/migrations/046_import_reversal.sql');
  const reversal = read('server/import-reversal.js');
  const preview = route('get', '/v1/import-center/batches/:batchId/reversal-preview');
  const reverse = route('post', '/v1/import-center/batches/:batchId/reverse');

  assert.match(sourceRecords, /CREATE TABLE import_source_records[\s\S]*?PRIMARY KEY \(agency_id,source,source_record_id\)/);
  const revisionHistory = readFileSync(new URL('../db/migrations/344_import_revision_history.sql', import.meta.url), 'utf8');
  assert.match(revisionHistory, /PRIMARY KEY \(agency_id,source,source_record_id,batch_id\)/);
  assert.match(revisionHistory, /UNIQUE INDEX import_source_records_revision_unique[\s\S]*COALESCE\(source_version,''\)/);
  assert.match(sourceRecords, /GRANT SELECT,INSERT ON import_source_records TO ocs_app/);
  assert.doesNotMatch(sourceRecords, /GRANT\s+(?:DELETE|ALL)[^;]*import_source_records\s+TO\s+ocs_app/i);
  assert.match(reversalMigration, /claim_id_snapshot uuid[\s\S]*?client_id_snapshot uuid/);
  assert.match(reversalMigration, /GRANT UPDATE \(claim_id,client_id\) ON import_source_records TO ocs_app/,
    'reversal detaches live links while retaining immutable source snapshots');
  assert.match(reversal, /claim_document_extraction_drafts x WHERE x\.agency_id=isr\.agency_id AND x\.claim_id=c\.id\) AS "claimDocumentExtractionDraftCount"/);
  assert.match(reversal, /claimDocumentExtractionDraftCount:'borrador\(es\) de extracción documental del claim'/);
  assert.match(preview, /evaluateImportReversal\(db,request\.actor\.agencyId,batch\)/,
    'the preview exposes blockers from the shared dependency evaluation');
  assert.match(reverse, /evaluateImportReversal\(db,request\.actor\.agencyId,batch\)/,
    'the destructive transaction repeats the dependency check before deleting imported records');
  assert.match(reverse, /if\(!guardedCheck\.canReverse\)throw fail\(409/);
  assert.match(reverse, /UPDATE import_source_records SET claim_id=NULL,client_id=NULL/);
  assert.doesNotMatch(reverse, /DELETE\s+FROM\s+import_source_records/i,
    'reversal preserves the idempotency map and source lineage');
});

test('claim relationship history is immutable lineage and restores only through the versioned relationship route', () => {
  const migration = read('server/db/migrations/179_recoverable_relationship_history.sql');
  const retention = read('packages/ocs-domain/src/retention-policy.js');
  const inventory=read('packages/ocs-domain/src/persistence-inventory.js');
  const email=read('server/db/migrations/058_email_claim_matches.sql');
  const phone=read('server/db/migrations/069_phone_claim_matches.sql');
  const list = route('get', '/v1/claims/:claimId/relationship-history');
  const restore = route('post', '/v1/claims/:claimId/relationship-history/:historyId/restore');
  const emailWrite=route('put','/v1/email-matches/:sourceMessageId');
  const phoneWrite=route('put','/v1/phone-matches/:sourceActivityId');

  assert.match(inventory,/email_claim_matches: 'communication_match'/);
  assert.match(inventory,/phone_claim_matches: 'communication_match'/);
  assert.match(inventory,/agency_integration_inbox_events: 'integration_inbox_event'/);
  assert.match(inventory,/agency_integration_inbox_drafts: 'integration_inbox_draft'/);
  assert.match(retention,/communication_match:\s*'no_safe_terminal_state'/);
  assert.match(retention,/integration_inbox_event:\s*'lineage_requires_manual_review'/);
  assert.match(retention,/integration_inbox_draft:\s*'no_safe_terminal_state'/);
  assert.match(email,/ON DELETE SET NULL \(claim_id\)/);
  assert.match(email,/no email body, address, attachment, or provider token is stored/);
  assert.match(phone,/ON DELETE RESTRICT/);
  assert.match(phone,/REVOKE DELETE ON phone_claim_matches FROM ocs_app/);
  for(const write of [emailWrite,phoneWrite]){
    assert.match(write,/requirePermission\(request,reply,'claims\.write'\)/);
    assert.match(write,/\(current\?\.version\?\?0\)!==expected/);
    assert.match(write,/hasClaimAssociation:Boolean\(request\.body\.claimId\)/);
  }
  assert.match(migration, /CREATE TABLE claim_relationship_history[\s\S]*?agency_id uuid NOT NULL REFERENCES agencies\(id\) ON DELETE RESTRICT/);
  assert.match(migration, /relation_type text NOT NULL CHECK \(relation_type IN \('claim_policyholder','email_claim_match','phone_claim_match'\)\)/);
  assert.match(migration, /CREATE TRIGGER claim_policyholders_relationship_history[\s\S]*?CREATE TRIGGER phone_claim_matches_relationship_history_update/,
    'history captures link/unlink and communication match association changes at their source');
  assert.match(migration, /GRANT SELECT ON claim_relationship_history TO ocs_app/);
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*claim_relationship_history\s+TO\s+ocs_app/i,
    'application actors cannot rewrite or erase relationship history');
  assert.match(retention, /relationship_history:\s*'lineage_requires_manual_review'/);
  assert.match(list, /agency_id=\$1 AND \(claim_id=\$2 OR previous_claim_id=\$2 OR next_claim_id=\$2\)/,
    'relationship history is scoped to the requested claim whether it is current or appears only in the historical edge');
  assert.match(restore, /history\.relationType==='claim_policyholder'/);
  assert.match(restore, /UPDATE \$\{table\} SET claim_id=\$1[\s\S]*?restored=true/);
  assert.match(restore, /version!==expected/);
  assert.doesNotMatch(app, /(?:DELETE|UPDATE)\s+claim_relationship_history\b/i,
    'restoration changes the live relationship and appends a new trigger event instead of rewriting history');
});

test('tenant configuration history remains append-only and restore-only across AI, email attachment, and welcome settings', () => {
  const domain = read('packages/ocs-domain/src/retention-policy.js');
  const specifications = [
    {
      migration: read('server/db/migrations/180_ai_policy_history_restore.sql'),
      table: 'agency_ai_policy_history',
      immutable: 'agency_ai_policy_history_immutable',
      list: route('get', '/v1/agency/ai-policy/history'),
      restore: route('post', '/v1/agency/ai-policy/history/:version/restore'),
    },
    {
      migration: read('server/db/migrations/181_email_attachment_policy_history.sql'),
      table: 'agency_email_attachment_policy_history',
      immutable: 'agency_email_attachment_policy_history_immutable',
      list: route('get', '/v1/agency/email-attachment-policy/history'),
      restore: route('post', '/v1/agency/email-attachment-policy/history/:version/restore'),
    },
    {
      migration: read('server/db/migrations/182_welcome_template_history_restore.sql'),
      table: 'agency_portal_welcome_template_history',
      immutable: 'agency_portal_welcome_template_history_immutable',
      list: route('get', '/v1/agency/welcome-template/history'),
      restore: route('post', '/v1/agency/welcome-template/history/:version/restore'),
    },
  ];
  assert.match(domain, /configuration_history:\s*'lineage_requires_manual_review'/);
  for (const item of specifications) {
    assert.match(item.migration, new RegExp(`CREATE TABLE ${item.table}\\s*\\([\\s\\S]*?agency_id uuid NOT NULL REFERENCES agencies\\(id\\) ON DELETE CASCADE`));
    assert.match(item.migration, /ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY[\s\S]*?USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
    assert.match(item.migration, new RegExp(`GRANT SELECT ON ${item.table} TO ocs_app`));
    assert.doesNotMatch(item.migration, new RegExp(`GRANT\\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*${item.table}\\s+TO\\s+ocs_app`, 'i'));
    assert.match(item.migration, new RegExp(`BEFORE UPDATE OR DELETE ON ${item.table}`));
    assert.match(item.restore, /If-Match|expected/);
    assert.match(item.restore, /historyVersion/);
    assert.doesNotMatch(item.restore, new RegExp(`(?:DELETE|UPDATE)\\s+${item.table}\\b`, 'i'));
    assert.doesNotMatch(item.list, /externalServices:\s*true/);
  }
  for (const { table } of specifications) {
    assert.doesNotMatch(app, new RegExp(`DELETE\\s+FROM\\s+(?:public\\.)?${table}\\b`, 'i'));
  }
});

test('every persistence table classified as configuration history has a tenant-safe immutable source contract', () => {
  const domain = read('packages/ocs-domain/src/retention-policy.js');
  const migrations = {
    agency_logo_commands:'server/db/migrations/465_agency_logo_publication_commands.sql',
    carrier_versions: 'server/db/migrations/461_agency_carrier_catalog.sql',
    document_family_worker_checkpoints: 'server/db/migrations/453_document_family_worker_checkpoints.sql',
    agency_access_policy_history: 'server/db/migrations/183_access_policy_history_restore.sql',
    agency_adjuster_license_history: 'server/db/migrations/189_adjuster_license_history_restore.sql',
    agency_ai_policy_history: 'server/db/migrations/180_ai_policy_history_restore.sql',
    agency_email_attachment_policy_history: 'server/db/migrations/181_email_attachment_policy_history.sql',
    agency_membership_history: 'server/db/migrations/191_agency_membership_history_restore.sql',
    agency_portal_welcome_template_history: 'server/db/migrations/182_welcome_template_history_restore.sql',
    agency_retention_hold_events: 'server/db/migrations/247_agency_retention_holds.sql',
    agency_role_capability_history: 'server/db/migrations/184_role_capability_history_restore.sql',
    agency_support_access_policy_history: 'server/db/migrations/186_support_access_policy_history.sql',
  };
  const classified = Object.entries(PERSISTENCE_TABLE_CLASSIFICATION)
    .filter(([, entry]) => entry.dataClasses.includes('configuration_history'))
    .map(([table]) => table).sort();
  assert.deepEqual(classified, Object.keys(migrations).sort(), 'new configuration-history tables require an explicit lifecycle crosswalk');
  assert.match(domain, /configuration_history:\s*'lineage_requires_manual_review'/);
  for (const [table, migrationPath] of Object.entries(migrations)) {
    const migration = read(migrationPath);
    if(table==='agency_logo_commands'){
      assert.match(migration,/agency_id uuid NOT NULL/);
      assert.match(migration,/ALTER TABLE agency_logo_commands ENABLE ROW LEVEL SECURITY/);
      assert.match(migration,/ALTER TABLE agency_logo_commands FORCE ROW LEVEL SECURITY/);
      assert.match(migration,/REVOKE ALL ON agency_logo_commands,agency_logo_publications FROM PUBLIC,ocs_app,ocs_scanner/);
      assert.match(migration,/GRANT SELECT,INSERT ON agency_logo_commands TO ocs_agency_logo_intent_transition/);
      assert.match(migration,/CREATE TRIGGER agency_logo_command_immutable BEFORE UPDATE OR DELETE ON agency_logo_commands/);
      assert.doesNotMatch(migration,/GRANT (?:SELECT|INSERT|UPDATE|DELETE|ALL) ON agency_logo_commands TO ocs_app/);
      assert.doesNotMatch(app,/DELETE FROM (?:public\.)?agency_logo_commands/);
      continue;
    }
    if(table==='carrier_versions'){
      // App appends revisions through the reviewed Carrier writer; it cannot
      // update/delete lineage. This differs from read-only administrative history.
      const block=migration.slice(migration.indexOf('CREATE TABLE carrier_versions ('),migration.indexOf('CREATE TABLE carrier_write_intents ('));
      assert.match(block,/agency_id uuid NOT NULL/);assert.match(block,/PRIMARY KEY\(agency_id,carrier_id,version\)/);
      assert.match(block,/FOREIGN KEY\(agency_id,carrier_id\) REFERENCES carriers\(agency_id,id\)/);assert.doesNotMatch(block,/ON DELETE CASCADE/i);
      assert.match(block,/ALTER TABLE carrier_versions ENABLE ROW LEVEL SECURITY/);assert.match(block,/ALTER TABLE carrier_versions FORCE ROW LEVEL SECURITY/);
      assert.match(block,/CREATE POLICY carrier_version_tenant[\s\S]*USING\(agency_id=app_current_agency\(\)\) WITH CHECK\(agency_id=app_current_agency\(\)\)/);
      assert.match(block,/GRANT SELECT,INSERT ON carrier_versions TO ocs_app/);assert.match(block,/REVOKE UPDATE,DELETE ON carrier_versions FROM PUBLIC,ocs_app/);
      assert.doesNotMatch(block,/GRANT[^;]*(?:UPDATE|DELETE|TRUNCATE|ALL)[^;]*TO ocs_app/i);
      const binding=read('server/db/migrations/462_policy_carrier_versioned_binding.sql');assert.match(binding,/FOREIGN KEY \(agency_id, carrier_id, carrier_version, carrier_name\)[\s\S]*REFERENCES carrier_versions\(agency_id, carrier_id, version, display_name\)/);assert.doesNotMatch(binding,/ON DELETE CASCADE/i);
      assert.doesNotMatch(app,/(?:DELETE FROM|UPDATE) (?:public\.)?carrier_versions\b/i);
      continue;
    }
    if(table==='document_family_worker_checkpoints'){
      assert.match(migration,/CREATE TABLE public\.document_family_worker_checkpoints[\s\S]*agency_id uuid NOT NULL/);
      assert.match(migration,/ALTER TABLE public\.document_family_worker_checkpoints FORCE ROW LEVEL SECURITY/);
      assert.match(migration,/CREATE TRIGGER immutable BEFORE UPDATE OR DELETE[\s\S]*guard_document_family_proposal_immutable/);
      assert.match(migration,/REVOKE ALL ON public\.document_family_worker_checkpoints FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker/);
      assert.match(migration,/GRANT EXECUTE ON FUNCTION[\s\S]*TO ocs_document_blob_retention_worker/);
      assert.doesNotMatch(migration,/GRANT (?:SELECT|INSERT|UPDATE|DELETE|ALL) ON (?:public\.)?document_family_worker_checkpoints/);
      assert.doesNotMatch(app,/DELETE FROM (?:public\.)?document_family_worker_checkpoints/);
      continue;
    }
    assert.match(migration, new RegExp(`CREATE TABLE ${table}\\s*\\([\\s\\S]*?agency_id uuid NOT NULL`));
    assert.match(migration, new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`));
    assert.match(migration, new RegExp(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`));
    assert.match(migration, new RegExp(`GRANT SELECT ON [^;]*${table} TO ocs_app`));
    assert.doesNotMatch(migration, new RegExp(`GRANT\\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*${table}\\s+TO\\s+ocs_app`, 'i'));
    assert.doesNotMatch(app, new RegExp(`DELETE\\s+FROM\\s+(?:public\\.)?${table}\\b`, 'i'), 'business routes and retention workers preserve configuration history');
  }
});

test('audit event lineage is non-draftable and has no tenant cleanup sink',()=>{
  const retention=read('packages/ocs-domain/src/retention-policy.js');
  const appendOnly=read('server/db/migrations/097_audit_events_append_only_app.sql');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('audit_event'),false);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.audit_event,'lineage_requires_manual_review');
  assert.match(retention,/audit_event:\s*'lineage_requires_manual_review'/);
  assert.match(appendOnly,/REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_events FROM ocs_app/);
  assert.doesNotMatch(app,/audit_event:\{table:'audit_events'/,'audit events have no generic tenant-retention count source');
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?audit_events\b/i,'application routes and workers do not delete audit history');
});

test('agency root deletion is restricted while tenant histories and access policy evidence exist',()=>{
  const migration=read('server/db/migrations/273_preserve_agency_lineage_on_root_delete.sql');
  const tables=['agency_access_policy_history','agency_adjuster_license_history','agency_ai_policy_history','agency_email_attachment_policy_history','agency_membership_history','agency_portal_welcome_template_history','agency_role_capability_history','agency_support_access_policies','agency_support_access_policy_history'];
  for(const table of tables){
    assert.match(migration,new RegExp(`ALTER TABLE ${table}[\\s\\S]*?FOREIGN KEY \\(agency_id\\) REFERENCES agencies\\(id\\) ON DELETE RESTRICT`),`${table} cannot disappear through agency-root cascade`);
  }
  assert.doesNotMatch(migration,/DELETE\s+FROM|TRUNCATE\s+TABLE/i,'the migration changes only referential behavior');
});

test('membership snapshots survive removal of their operational membership row',()=>{
  const migration=read('server/db/migrations/299_preserve_deleted_membership_history.sql');
  assert.match(migration,/ALTER TABLE agency_membership_history\s+DROP CONSTRAINT agency_membership_history_agency_id_membership_id_fkey/);
  assert.doesNotMatch(migration,/DELETE\s+FROM|TRUNCATE\s+TABLE|DROP\s+TABLE/i);
  assert.match(read('server/db/migrations/273_preserve_agency_lineage_on_root_delete.sql'),/agency_membership_history_agency_id_fkey[\s\S]*?REFERENCES agencies\(id\) ON DELETE RESTRICT/);
  assert.match(read('server/db/migrations/191_agency_membership_history_restore.sql'),/CREATE TRIGGER agency_membership_history_immutable/);
});

test('automation rule version snapshots survive rule removal under a restrictive tenant root',()=>{
  const source=read('server/db/migrations/275_automation_rule_version_history.sql');
  const migration=read('server/db/migrations/301_preserve_deleted_automation_rule_versions.sql');
  assert.match(source,/FOREIGN KEY \(agency_id,rule_id\) REFERENCES agency_automation_rules\(agency_id,id\) ON DELETE CASCADE/);
  assert.match(migration,/DROP CONSTRAINT agency_automation_rule_versions_agency_id_rule_id_fkey/);
  assert.match(migration,/FOREIGN KEY \(agency_id\) REFERENCES agencies\(id\) ON DELETE RESTRICT/);
  assert.match(migration,/BEFORE UPDATE OR DELETE ON agency_automation_rule_versions/);
  assert.doesNotMatch(migration,/pg_trigger_depth\(\)|DELETE\s+FROM|TRUNCATE\s+TABLE|DROP\s+TABLE/i);
});

test('import page review cascade is unreachable to the application role and has no delete route',()=>{
  const checkpoint=read('server/db/migrations/294_import_sync_checkpoints.sql');
  const reviews=read('server/db/migrations/296_import_sync_page_reviews.sql');
  assert.match(checkpoint,/GRANT SELECT,INSERT,UPDATE ON public\.import_sync_checkpoints TO ocs_app/);
  assert.match(reviews,/GRANT SELECT,INSERT,UPDATE ON public\.import_sync_page_reviews TO ocs_app/);
  assert.match(reviews,/FOREIGN KEY \(agency_id,source\) REFERENCES public\.import_sync_checkpoints\(agency_id,source\) ON DELETE CASCADE/);
  assert.doesNotMatch(app,/app\.delete\(['"]\/v1\/import-center\/sync-checkpoints/);
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?import_sync_(?:page_reviews|checkpoints)\b/i);
});

test('provider import checkpoints store only encrypted cursors behind a tenant-scoped worker role',()=>{
  const migration=read('server/db/migrations/338_encrypted_provider_import_checkpoints.sql');
  const identity=read('server/db/migrations/339_provider_sync_worker_database_identity_check.sql');
  const binding=read('server/db/production-agency-binding.js');
  const repository=read('server/imports/provider-cursor-repository.js');
  assert.match(migration,/CREATE TABLE public\.provider_import_sync_checkpoints/);
  assert.match(migration,/existing_role\.rolcanlogin[\s\S]*RAISE EXCEPTION/,'a preexisting worker capability with unsafe attributes aborts migration');
  assert.match(migration,/cursor_envelope bytea NOT NULL/);
  assert.match(migration,/cursor_key_id text NOT NULL/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT,INSERT,UPDATE ON public\.provider_import_sync_checkpoints TO ocs_provider_sync_worker/);
  assert.match(migration,/REVOKE ALL ON public\.provider_import_sync_checkpoints FROM PUBLIC,ocs_app/);
  assert.doesNotMatch(migration,/GRANT[\s\S]{0,100}provider_import_sync_checkpoints TO ocs_app/i);
  assert.match(identity,/SECURITY DEFINER SET search_path=pg_catalog,public/);
  assert.match(identity,/pg_has_role\(session_user,'ocs_provider_sync_worker','MEMBER'\)/);
  assert.match(identity,/p_database_resource_id IS NOT NULL/);
  assert.match(identity,/current_setting\('ocs\.agency_id',true\)=p_agency_id::text/);
  assert.match(identity,/REVOKE ALL ON FUNCTION public\.app_provider_sync_worker_runtime_database_matches\(uuid,text\) FROM PUBLIC,ocs_app/);
  assert.match(identity,/RETURNS boolean/);
  assert.match(binding,/app_provider_sync_worker_runtime_database_matches\(\$1,\$2\)/);
  assert.match(binding,/ocs_provider_sync_worker/);
  assert.match(repository,/encryptProviderCursor\(cursor/);
  assert.match(repository,/cursor_envelope AS "cursorEnvelope"/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_sync_checkpoints.dataClasses[0],'agency_configuration');
  assert.doesNotMatch(app,/provider_import_sync_checkpoints/,'web/API does not read or mutate provider cursor storage');
});

test('provider source status exposes only tenant-scoped operational state to the API role',()=>{
  const migration=read('server/db/migrations/347_provider_import_source_status.sql');
  const app=read('server/app.js');
  assert.match(migration,/CREATE TABLE public\.provider_import_source_status/);
  assert.match(migration,/status text NOT NULL CHECK \(status IN \('ready','source_changed'\)\)/);
  assert.match(migration,/FOREIGN KEY \(agency_id,source\)[\s\S]*provider_import_sync_checkpoints/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT ON public\.provider_import_source_status TO ocs_app/);
  assert.match(migration,/GRANT SELECT,INSERT,UPDATE ON public\.provider_import_source_status TO ocs_provider_sync_worker/);
  assert.match(migration,/REVOKE ALL ON public\.provider_import_source_status FROM PUBLIC,ocs_app,ocs_provider_sync_worker/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_source_status.dataClasses[0],'agency_configuration');
  assert.match(app,/app\.get\('\/v1\/import-center\/provider-sync-status'[\s\S]*FROM public\.provider_import_source_status/);
  assert.doesNotMatch(app,/FROM public\.provider_import_sync_checkpoints/,'status route never reads encrypted cursor storage');
});

test('provider snapshot restart requests are tenant-scoped, fenced, app-insert-only, and worker-transitioned',()=>{
  const migration=read('server/db/migrations/348_provider_sync_snapshot_restart.sql');
  const app=read('server/app.js');
  assert.match(migration,/ADD COLUMN snapshot_generation integer NOT NULL DEFAULT 1/);
  assert.match(migration,/CREATE TABLE public\.provider_import_sync_restart_requests/);
  assert.match(migration,/UNIQUE INDEX provider_import_sync_restart_pending_idx/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\)\s+WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT INSERT \(agency_id,source,expected_checkpoint_version,requested_by\)[\s\S]*TO ocs_app/);
  assert.match(migration,/GRANT UPDATE \(status,completed_generation,updated_at\)[\s\S]*TO ocs_provider_sync_worker/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_sync_restart_requests.dataClasses[0],'agency_configuration');
  assert.match(app,/app\.post\('\/v1\/import-center\/provider-sync-restart-requests'[\s\S]*expectedCheckpointVersion/);
  assert.match(app,/current\.checkpointVersion!==expected/);
  assert.match(app,/current\.status!=='source_changed'/);
});

test('provider import review proposals are immutable staging rows with minimal worker writes and tenant RLS',()=>{
  const migration=read('server/db/migrations/340_provider_import_review_proposals.sql');
  const repository=read('server/imports/provider-import-review-repository.js');
  assert.match(migration,/CREATE TABLE public\.provider_import_review_proposals/);
  assert.match(migration,/UNIQUE \(agency_id,source,page_key\)/);
  assert.match(migration,/jsonb_array_length\(items\) BETWEEN 1 AND 100/);
  assert.match(migration,/octet_length\(items::text\)<=262144/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT ON public\.provider_import_review_proposals TO ocs_app/);
  assert.match(migration,/GRANT SELECT,INSERT ON public\.provider_import_review_proposals TO ocs_provider_sync_worker/);
  assert.doesNotMatch(migration,/GRANT (?:UPDATE|DELETE|ALL)[^;]*provider_import_review_proposals/i);
  assert.match(repository,/projectProviderImportRows\(rows, \{ allowStoredCustomFields: true \}\)/);
  assert.match(repository,/ON CONFLICT \(agency_id,source,page_key\) DO NOTHING/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_review_proposals.dataClasses[0],'import_staging');
  assert.match(read('packages/ocs-domain/src/retention-policy.js'),/import_staging: 'no_safe_terminal_state'/);
});

test('provider import field mappings are agency configuration with Admin writes, worker read access, and tenant RLS',()=>{
  const migration=read('server/db/migrations/342_provider_import_field_mappings.sql');
  const projectionMigration=read('server/db/migrations/343_provider_sync_custom_field_projection.sql');
  const projection=read('server/imports/provider-import-projection.js');
  const cycle=read('server/imports/provider-sync-cycle.js');
  const convert=read('server/app.js');
  const app=read('server/app.js');
  assert.match(migration,/CREATE TABLE public\.provider_import_field_mappings/);
  assert.match(migration,/PRIMARY KEY \(agency_id,source\)/);
  assert.match(migration,/jsonb_array_length\(mappings\)<=50/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\)[\s\S]*WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT,INSERT,UPDATE ON public\.provider_import_field_mappings TO ocs_app/);
  assert.match(projectionMigration,/GRANT SELECT \(agency_id,id,entity_type,field_key,field_type,options,required,classification,status,version\)/);
  assert.match(projectionMigration,/AS RESTRICTIVE FOR SELECT TO ocs_provider_sync_worker/);
  assert.match(projectionMigration,/status='active' AND classification IN \('internal','sensitive'\)/);
  assert.doesNotMatch(projectionMigration,/GRANT (?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_custom_fields/i);
  assert.match(projection,/projectProviderCustomFieldValues/);
  assert.match(projection,/allowStoredCustomFields/);
  assert.match(cycle,/loadProviderFieldSchema\(transaction/);
  assert.match(cycle,/customFieldMappings: fieldSchema\.mappings/);
  assert.match(convert,/mappedFieldVersions/);
  assert.match(convert,/Provider mapping changed after this page was staged/);
  assert.match(migration,/GRANT SELECT ON public\.provider_import_field_mappings TO ocs_provider_sync_worker/);
  assert.doesNotMatch(migration,/GRANT (?:UPDATE|DELETE|ALL)[^;]*provider_import_field_mappings TO ocs_provider_sync_worker/i);
  assert.match(app,/request\.actor\.role!=='agency_admin'[\s\S]*Provider import mappings are available only to agency Admin/);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_field_mappings.dataClasses[0],'agency_configuration');
});

test('provider proposal conversion links are immutable, tenant scoped, and classified for import staging',()=>{
  const migration=read('server/db/migrations/341_provider_import_review_conversions.sql');
  assert.match(migration,/CREATE TABLE public\.provider_import_review_conversions/);
  assert.match(migration,/PRIMARY KEY \(agency_id,proposal_id\)/);
  assert.match(migration,/UNIQUE \(agency_id,batch_id\)/);
  assert.match(migration,/request_hash bytea NOT NULL CHECK \(octet_length\(request_hash\)=32\)/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT,INSERT ON public\.provider_import_review_conversions TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT (?:UPDATE|DELETE|ALL)[^;]*provider_import_review_conversions/i);
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_review_conversions.dataClasses[0],'import_staging');
});

test('provider exception correction ledger retains immutable bounded links to both agency-scoped facts',()=>{
  const migration=read('server/db/migrations/485_provider_import_exception_corrections.sql');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_exception_corrections.dataClasses[0],'import_staging');
  assert.match(migration,/PRIMARY KEY \(agency_id,proposal_id,row_number\)/);
  assert.match(migration,/REFERENCES public\.provider_import_review_exceptions\(agency_id,proposal_id,row_number\)/);
  assert.match(migration,/REFERENCES public\.provider_import_review_conversions\(agency_id,proposal_id\)/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT,INSERT ON public\.provider_import_exception_corrections TO ocs_app/);
  assert.doesNotMatch(migration.slice(0,migration.indexOf('ALTER TABLE')),/text|json|bytea|claim_id|client_id|source_record_id|ON DELETE CASCADE/i);
});

test('provider exception admissions preserve original ordinal, actor and revision in the import staging class',()=>{
  const migration=read('server/db/migrations/484_provider_import_review_exceptions.sql');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_review_exceptions.dataClasses[0],'import_staging');
  assert.match(migration,/PRIMARY KEY \(agency_id,proposal_id,row_number\)/);
  assert.match(migration,/REFERENCES public\.provider_import_review_proposals\(agency_id,id\)/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT,INSERT ON public\.provider_import_review_exceptions TO ocs_app/);
  const definition=migration.slice(0,migration.indexOf('ALTER TABLE'));
  assert.doesNotMatch(definition,/bytea|json|source_record_id|client_id|claim_id|ON DELETE CASCADE/i);
  assert.match(definition,/classification text NOT NULL CHECK \(classification IN \('invalid','conflict'\)\)/);
});

test('provider row dispositions follow both immutable conversions and retain only bounded review facts',()=>{
  const migration=read('server/db/migrations/483_provider_import_row_resolutions.sql');
  assert.equal(PERSISTENCE_TABLE_CLASSIFICATION.provider_import_row_resolutions.dataClasses[0],'import_staging');
  assert.match(migration,/PRIMARY KEY \(agency_id,proposal_id,row_number\)/);
  assert.equal((migration.match(/REFERENCES public\.provider_import_review_conversions\(agency_id,proposal_id\)/g)||[]).length,2);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT,INSERT ON public\.provider_import_row_resolutions TO ocs_app/);
  const definition=migration.slice(0,migration.indexOf('ALTER TABLE'));
  assert.doesNotMatch(definition,/text|bytea|json|source_record_id|client_id|claim_id|ON DELETE CASCADE/i);
});

test('append-only event ledgers do not cascade away with their operational or identity parents',()=>{
  const ledgers=[
    ['server/db/migrations/163_platform_operator_management.sql','platform_operator_events'],
    ['server/db/migrations/164_persisted_support_access_grants.sql','support_access_grant_events'],
    ['server/db/migrations/206_contact_challenge_key_registry_audit.sql','contact_challenge_key_registry_events'],
    ['server/db/migrations/208_two_person_contact_key_registration.sql','contact_challenge_key_registration_events'],
    ['server/db/migrations/252_document_blob_deletion_intents.sql','document_blob_deletion_intent_events'],
    ['server/db/migrations/259_portal_delivery_worker_lease.sql','portal_delivery_outbox_events'],
    ['server/db/migrations/260_portal_delivery_human_review.sql','portal_delivery_review_events'],
    ['server/db/migrations/279_automation_schedule_worker.sql','agency_automation_scheduled_action_events'],
    ['server/db/migrations/289_portal_provider_credential_verification_jobs.sql','portal_provider_credential_verification_job_events'],
  ];
  for(const [path,table] of ledgers){
    const migration=read(path);
    const start=migration.search(new RegExp(`CREATE TABLE (?:public\\.)?${table}\\s*\\(`));
    assert.notEqual(start,-1,`${table} has a declared event ledger`);
    const end=migration.indexOf('\n);',start);
    const definition=migration.slice(start,end<0?undefined:end+3);
    assert.match(migration,new RegExp(`BEFORE UPDATE OR DELETE ON (?:public\\.)?${table}`),`${table} is append-only`);
    assert.doesNotMatch(definition,/ON DELETE CASCADE/i,`${table} is not removed with a parent row`);
  }
});

test('document blob retention stays preview-only until archive, provenance and legal deletion share one lifecycle', () => {
  const retentionPreview = route('get', '/v1/agency/retention-policy-drafts/:draftId/preview');
  assert.match(retentionPreview, /deletionEnabled:false/);
  assert.match(retentionPreview, /reason:'aged_records_counted'/);
  assert.match(app, /document_blob:\{table:'documents',time:'updated_at',where:"status='archived' AND scan_status='clean' AND visibility='internal' AND storage_key IS NOT NULL AND content_sha256 IS NOT NULL AND byte_size>0"\}/,
    'only clean archived blobs enter the age count; unsafe blobs remain outside a deletion proposal');

  const documentMutation = route('patch', '/v1/claims/:claimId/documents/:documentId');
  assert.match(documentMutation, /current\.status==='available_internal'&&nextStatus==='archived'/);
  assert.match(documentMutation, /current\.status==='archived'&&nextStatus==='available_internal'/,
    'stored internal documents can be restored without creating a second blob');
  assert.match(documentMutation, /UPDATE documents/);
  assert.doesNotMatch(documentMutation, /DELETE\s+FROM\s+documents/i,
    'archiving is reversible metadata state and does not erase source bytes');
  assert.doesNotMatch(app, /DELETE\s+FROM\s+(?:public\.)?documents\b/i,
    'there is no request-time physical document metadata purge');

  const reconciliation = read('server/documents/storage-reconcile.js');
  assert.match(reconciliation,/if\(referenced\.has\(file\.key\)\|\|storageKeyIsHeld\(file\.key,heldScopes\)\|\|file\.modifiedAt>cutoff\)return/,
    'only unreferenced, unheld objects older than the grace window become candidates');
  assert.match(reconciliation, /guard\.runIfScopeObjectUnreferenced\(\{\.\.\.storageKeyScope\(candidate\.key\),storageKey:candidate\.key\}/,
    'orphan-byte cleanup requires the current database-backed object reference and class hold guard');
  assert.match(reconciliation, /if \(apply\) \{/,
    'orphan-byte cleanup remains explicit apply-only with dry-run as the default');

  const coreSchema = read('server/db/migrations/001_core.sql');
  const provenance = read('server/db/migrations/072_document_template_artifact_provenance.sql');
  const provenanceTriggers = read('server/db/migrations/074_template_artifact_provenance_guard.sql');
  assert.match(coreSchema, /status text NOT NULL CHECK \(status IN \('metadata_only', 'quarantined', 'available_internal', 'archived'\)\)/,
    'schema has no purged tombstone state that could be mistaken for an already-cleaned artifact');
  assert.match(provenance, /FOREIGN KEY \(agency_id, document_id\) REFERENCES documents\(agency_id, id\)/,
    'generated-template provenance currently restricts deleting its source document');
  assert.match(provenance, /GRANT SELECT, INSERT ON document_template_artifact_sources TO ocs_app/);
  assert.doesNotMatch(provenance, /GRANT\s+(?:DELETE|ALL)[^;]*document_template_artifact_sources/i,
    'the application role cannot erase immutable generation provenance');
  assert.match(provenanceTriggers, /generated template documents require immutable template provenance/);
});

test('request-time idempotency cleanup is hold-aware and preserves its hashed replay snapshot',()=>{
  const apiTest=read('server/test/api.test.js');
  const expiredStart=app.indexOf('if(prior?.expired');
  assert.notEqual(expiredStart,-1,'idempotent request reuse has a separate expired-snapshot branch');
  const expiredGuard=app.slice(expiredStart,app.indexOf('{',expiredStart));
  for(const operation of ['client.create','claim.create','policy.document.upload','policy.extraction.create','task.create','task.checklist.create','calendar-event.create'])assert.ok(expiredGuard.includes("'"+operation+"'"),operation+' retains its durable outcome before snapshot expiry');
  assert.ok(app.indexOf('const holderKind=policyholderWriteKind(operation)')<expiredStart,'durable Policyholder facts are read before disposable snapshot expiry');
  assert.ok(app.indexOf('const clientReceipt=')<expiredStart,'durable Client receipts are read before disposable snapshot expiry');
  assert.ok(app.indexOf('const claimReceipt=')<expiredStart,'durable Claim receipts precede disposable snapshot expiry');
  assert.ok(app.indexOf('const policyUploadReceipt=')<expiredStart,'durable policy source upload receipts precede disposable snapshot expiry');
  assert.ok(app.indexOf('const policyDraftReceipt=')<expiredStart,'durable manual draft creation receipts precede disposable snapshot expiry');
  assert.ok(app.indexOf('const taskReceipt=')<expiredStart,'durable Task receipts are read before disposable snapshot expiry');
  assert.ok(app.indexOf('const checklistReceipt=')<expiredStart,'durable Checklist receipts are read before disposable snapshot expiry');
  assert.ok(app.indexOf('const calendarReceipt=')<expiredStart,'durable Calendar receipts are read before disposable snapshot expiry');
  assert.notEqual(expiredStart,-1,'idempotent request reuse has a separate expired-snapshot branch');
  const expiredEnd=app.indexOf('\n      if(prior){',expiredStart);
  const expiredBranch=app.slice(expiredStart,expiredEnd);
  assert.ok(expiredBranch.indexOf("lockRetentionHoldClass(db,request.actor.agencyId,'idempotency_snapshot')")<expiredBranch.indexOf('DELETE FROM idempotency_records'),
    'the request path checks the class hold before deleting an expired key snapshot');
  assert.match(expiredBranch,/if\(await lockRetentionHoldClass\([\s\S]*?throw fail\(409,[\s\S]*?DELETE FROM idempotency_records[\s\S]*?expires_at<=now\(\)/,
    'a held expired key is rejected and the delete remains constrained to the same expired key');

  const legacyStart=app.indexOf('if(prior.storedKey!==keyHash){');
  const legacyEnd=app.indexOf('\n        let replayBody=',legacyStart);
  assert.notEqual(legacyStart,-1,'legacy plaintext idempotency keys are upgraded during replay');
  const legacyBranch=app.slice(legacyStart,legacyEnd);
  assert.ok(legacyBranch.indexOf('INSERT INTO idempotency_records')<legacyBranch.indexOf('DELETE FROM idempotency_records legacy'),
    'the hashed snapshot is inserted before the legacy key is removed in the same transaction');
  assert.match(legacyBranch,/hashed\.idempotency_key=\$5 AND hashed\.request_hash=\$6/,
    'legacy key cleanup is conditional on a matching tenant, actor, operation, digest, and request hash copy');
  assert.match(apiTest,/test\('idempotency snapshot retention honors class holds and resumes after release'/,
    'database-backed API coverage confirms a held expired snapshot survives request reuse and purge');
  assert.match(apiTest,/test\('idempotency keys are hashed at rest and legacy plaintext keys are upgraded on replay'/,
    'database-backed API coverage confirms migration leaves only the hashed replay key');
});

test('private-object removals are limited to failed writes and held export expiry', () => {
  const compensatingRoutes = [
    '/v1/claims/:claimId/document-template-artifacts/:draftId',
    '/v1/exports/claims',
    '/v1/clients/:clientId/policy-documents/upload',
    '/v1/clients/:clientId/policy-documents/:documentId/content',
    '/v1/claims/:claimId/documents/:documentId/content',
    '/v1/claims/:claimId/documents/:documentId/versions',
  ];
  let appRemovalCount = 0;
  for (const pathName of compensatingRoutes) {
    const handler = route('post', pathName);
    const removals = [...handler.matchAll(/removeUnreferencedStorageObject\(/g)];
    assert.ok(removals.length > 0, `${pathName} cleans up bytes when the related write fails`);
    appRemovalCount += removals.length;
    assert.match(handler, /privateStorageAdapter\.write\(/, `${pathName} only compensates its own storage write`);
    assert.match(handler, /pooledTransactionAllowsRollbackCleanup\(error\)/, `${pathName} requires confirmed rollback before any COMMIT attempt`);
  }
  assert.equal(appRemovalCount, 6, 'every app-level reference-aware cleanup must belong to a classified failed-write compensation');
  assert.doesNotMatch(app,/privateStorageAdapter\.remove\(/,'app compensations cannot bypass the reference-aware effect gate');
  const referenceHelper=read('server/db/storage-reference-lock.js');
  assert.match(referenceHelper,/withPooledTransaction\(pool,[\s\S]*?storageReferenceRemovalAllowed[\s\S]*?privateStorageAdapter\.remove/,'fresh reference authorization and byte removal share one cleanup transaction');
  const referenceGate=read('server/db/migrations/429_storage_reference_effect_fence.sql');
  for(const table of ['documents','document_versions','claim_exports','agency_retention_holds'])assert.ok(referenceGate.includes('public.'+table),'effect gate includes '+table);
  assert.match(referenceGate,/pg_advisory_xact_lock[\s\S]*?ocs-storage-reference:[\s\S]*?SELECT NOT EXISTS/,'scope/object locks precede the fresh reference and hold predicates');

  const exportWorker = read('server/exports/claim-export-worker-core.js');
  assert.match(exportWorker, /async function commitWorkerTransaction\(client, connectionState, signal\) \{\s*assertNotAborted\(signal\);\s*connectionState\.commitAttempted = true;\s*await client\.query\('COMMIT'\);\s*connectionState\.transactionMayBeOpen = false;/,
    'worker COMMIT is gated by cancellation before the query is sent');
  assert.match(exportWorker, /await commitWorkerTransaction\(client, connectionState, signal\);\s*storageKeyWritten = null;[\s\S]*?\} catch \(error\) \{[\s\S]*?let rollbackConfirmed = !connectionState\.transactionMayBeOpen;[\s\S]*?if \(storageKeyWritten && rollbackConfirmed && !connectionState\.commitAttempted\) await removeUnreferencedStorageObject\(/,
    'a committed worker artifact clears its compensation handle; cleanup after failure is allowed only when rollback is confirmed');
  assert.match(exportWorker, /if \(storageKeyWritten && rollbackConfirmed && !connectionState\.commitAttempted\)[\s\S]*?if \(!rollbackConfirmed \|\| connectionState\.commitAttempted\)/,
    'an ambiguous COMMIT outcome preserves the private object for reconciliation instead of deleting a possibly published artifact');

  const exportPurger = read('server/exports/purge-expired-claim-exports.js');
  const purgeRemoval = exportPurger.indexOf('privateStorageAdapter.remove({ storageKey: artifact.storageKey })');
  assert.ok(purgeRemoval > exportPurger.indexOf('pg_advisory_lock(hashtextextended($1,0))'),
    'expired export bytes are removed only after the tenant/class lock is held');
  const releaseCall = exportPurger.indexOf('if (heldClassLocks.length && !discardConnection) await releaseClassLocks();');
  assert.ok(releaseCall > purgeRemoval, 'the export hold lock remains held through private-byte removal');
});

test('security-window TTL cleanup stays distinct from business-data retention holds', () => {
  const rateLimit = read('server/rate-limit/postgres-store.js');
  const purge = rateLimit.slice(rateLimit.indexOf('export async function purgeExpiredPostgresRateLimitWindows'));
  assert.match(purge, /WITH expired AS \([\s\S]*?FROM ocs_rate_limit_windows WHERE expires_at <= clock_timestamp\(\)/);
  assert.match(purge, /ORDER BY expires_at LIMIT \$1 FOR UPDATE SKIP LOCKED/);
  assert.match(purge, /DELETE FROM ocs_rate_limit_windows AS windows USING expired/);
  assert.match(purge, /batchSize = 500[\s\S]*?batchSize > 5000/);
  assert.doesNotMatch(purge, /DELETE FROM (?:claims|clients|documents|claim_exports)/,
    'the TTL consumer only removes expired operational rate-limit buckets');
});

test('global OIDC login-state retention is bounded and excluded from agency retention policy', () => {
  const migration = read('server/db/migrations/212_bounded_oidc_transaction_retention.sql');
  assert.match(migration,/DROP FUNCTION public\.app_prune_auth_login_transactions\(timestamptz\)/,
    'the unbounded historical OIDC cleanup function is removed when the bounded worker is installed');
  const functionBody = migration.match(/CREATE FUNCTION app_prune_auth_login_transactions_batch\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(functionBody, 'the current migration defines a dedicated bounded OIDC cleanup function');
  assert.match(functionBody, /p_retain_after > clock_timestamp\(\) - interval '10 minutes'/,
    'the cleanup rejects a cutoff newer than the minimum security window');
  assert.match(functionBody, /p_batch_size NOT BETWEEN 1 AND 1000/);
  assert.match(functionBody, /FROM public\.auth_login_transactions[\s\S]*?LIMIT p_batch_size\s+FOR UPDATE SKIP LOCKED/);
  assert.match(functionBody, /DELETE FROM public\.auth_login_transactions AS transaction/);
  assert.doesNotMatch(functionBody, /DELETE FROM public\.(?!auth_login_transactions)/,
    'global login cleanup cannot become a business-data deletion sink');
  assert.match(migration, /REVOKE ALL ON FUNCTION app_prune_auth_login_transactions_batch\(timestamptz,integer\) FROM PUBLIC/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION app_prune_auth_login_transactions_batch\(timestamptz,integer\) TO ocs_admin/);

  const purger = read('server/db/purge-expired-oidc-login-transactions.js');
  assert.match(purger, /retentionMs < MIN_RETENTION_MS/);
  assert.match(purger, /batchSize > 1000/);
  assert.match(purger, /OCS_RUNTIME !== 'local-development'/);
  assert.match(purger, /OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS/,
    'the worker requires an explicit operational period and assigns no policy by default');
  assert.match(purger, /app_prune_auth_login_transactions_batch/);

  const apiTest = read('server/test/api.test.js');
  assert.match(apiTest, /for\(const dataClass of \[[^\]]*'oidc_login_transaction'/,
    'tenant retention draft coverage includes the control-plane OIDC class among prohibited agency classes');
  const retentionTest = read('server/test/oidc-login-transaction-retention.test.js');
  assert.match(retentionTest, /OIDC transaction retention is explicit, local-only/,
    'dedicated worker tests cover explicit retention and local-only target selection');
});

test('contact challenge expiry is a local bounded terminal transition that scrubs secrets without deleting history', () => {
  const migration = read('server/db/migrations/202_expire_local_contact_challenges.sql');
  const challengeSchema=read('server/db/migrations/199_local_contact_verification_challenges.sql');
  const scrub=read('server/db/migrations/201_scrub_terminal_contact_challenge_secrets.sql');
  const clientDeactivation=read('server/db/migrations/239_invalidate_contact_challenges_on_client_deactivation.sql');
  const holderDeactivation=read('server/db/migrations/240_invalidate_contact_challenges_on_policyholder_deactivation.sql');
  const functionBody = migration.match(/CREATE FUNCTION app_expire_local_contact_challenges\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(functionBody, 'the expiry function is explicitly defined');
  assert.match(functionBody, /session_user<>'ocs_admin'/);
  assert.match(functionBody, /p_batch_size<1 OR p_batch_size>250/);
  assert.match(functionBody, /c\.agency_id=p_agency_id[\s\S]*?c\.status='pending'[\s\S]*?c\.expires_at<=clock_timestamp\(\)/);
  assert.match(functionBody, /ORDER BY c\.expires_at,c\.id[\s\S]*?LIMIT p_batch_size\s+FOR UPDATE SKIP LOCKED/);
  assert.match(functionBody, /UPDATE public\.client_contact_verification_challenges[\s\S]*?SET status='expired'/);
  assert.doesNotMatch(functionBody, /DELETE\s+FROM/i, 'expired challenge history is retained as a terminal row');
  assert.match(migration, /REVOKE ALL ON FUNCTION app_expire_local_contact_challenges\(uuid,integer\) FROM PUBLIC,ocs_app,ocs_client_contact_transition/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION app_expire_local_contact_challenges\(uuid,integer\) TO ocs_admin/);
  assert.match(challengeSchema,/REVOKE ALL ON client_contact_verification_challenges FROM PUBLIC,ocs_app,ocs_client_contact_transition/);
  assert.match(challengeSchema,/GRANT SELECT \(agency_id,id,client_id,channel,status,attempts,expires_at,completed_at,created_by\)[\s\S]*?ON client_contact_verification_challenges TO ocs_app/,
    'web application sees only the non-secret challenge projection');
  assert.match(scrub,/NEW\.status<>'pending'[\s\S]*?NEW\.contact_fingerprint:=NULL[\s\S]*?NEW\.fingerprint_key_id:=NULL[\s\S]*?NEW\.code_digest:=NULL/);
  assert.match(clientDeactivation,/OLD\.status='active' AND NEW\.status<>'active'[\s\S]*?SET status='invalidated'/);
  assert.match(holderDeactivation,/SET status='invalidated'[\s\S]*?o\.kind='portal_step_up'[\s\S]*?c\.idempotency_digest=o\.idempotency_digest/,
    'policyholder deactivation invalidates only its challenge through an opaque outbox digest');

  const worker = read('server/db/expire-contact-challenges.js');
  assert.match(worker, /OCS_RUNTIME !== 'local-development'/);
  assert.match(worker, /OCS_LOCAL_QA === '1'/);
  assert.match(worker, /batchSize > 250/);
  assert.match(worker, /SELECT app_expire_local_contact_challenges\(\$1,\$2\)/);
  const apiTest = read('server/test/api.test.js');
  assert.match(apiTest, /bounded local sweep marks expired pending challenges without deleting rows/);
  assert.match(apiTest, /app_can_sweep:false/,
    'integration coverage confirms the web role cannot call the operational transition');
  const workerTest = read('server/test/contact-challenge-expiry-worker.test.js');
  assert.match(workerTest, /challenge expiry visits each tenant through one bounded SQL transition/);
  assert.match(workerTest, /expiry worker accepts only the exact local admin database target/);
});

test('backup artifact expiry is a separate catalog lifecycle with exact-version and fence controls', () => {
  const catalogSource = read('server/db/backup-catalog.js');
  const plan = catalogSource.match(/export function planBackupArtifactRetention\([\s\S]*?\n}/)?.[0];
  assert.ok(plan, 'backup expiry eligibility is derived from the validated global catalog snapshot');
  assert.match(plan, /retentionUntil\) <= now/);
  assert.match(plan, /deletionCandidates:[\s\S]*?status === 'available'/);
  assert.match(plan, /retryCandidates:[\s\S]*?status === 'deletion_pending'/);

  const worker = read('server/db/backup-retention-worker.js');
  assert.match(worker, /artifact_delete_started[\s\S]*?objectVersion: artifact\.objectVersion/);
  assert.match(worker, /storage\.removeIfUnchanged\([\s\S]*?objectVersion: artifact\.objectVersion,[\s\S]*?sha256: artifact\.sha256/);
  assert.match(worker, /artifact_delete_confirmed[\s\S]*?receipt/);
  assert.match(worker, /fencedMutation\(fence, \(\) => storage\.removeIfUnchanged/);
  assert.doesNotMatch(worker, /agency_retention_holds/,
    'global backup catalog expiry is not silently treated as tenant-record retention');

  const catalogTests = read('server/test/backup-catalog.test.js');
  const workerTests = read('server/test/backup-retention-worker.test.js');
  assert.match(catalogTests, /backup retention plans only expired available or pending-delete artifacts/);
  assert.match(workerTests, /retention preserves a concurrent replacement while retiring the cataloged old version/);
  assert.match(workerTests, /retention worker checks the fence before deleting an expired object/);

  const holdGuard = read('server/db/migrations/249_guard_backup_expiry_with_tenant_holds.sql');
  const scopeLock = read('server/db/migrations/250_scope_storage_retention_object_lock.sql');
  assert.match(holdGuard, /CREATE ROLE ocs_backup_retention_guard NOLOGIN[\s\S]*NOBYPASSRLS/);
  assert.match(holdGuard, /CREATE ROLE ocs_backup_retention_check NOLOGIN[\s\S]*BYPASSRLS/);
  assert.match(holdGuard, /GRANT SELECT ON public\.agency_retention_holds TO ocs_backup_retention_check/);
  assert.doesNotMatch(holdGuard, /GRANT SELECT ON public\.agency_retention_holds TO ocs_backup_retention_guard/);
  assert.match(holdGuard, /app_lock_global_backup_retention[\s\S]*pg_advisory_xact_lock\(hashtextextended\('ocs:global-backup-retention:v1',0\)\)/);
  assert.match(holdGuard, /app_global_backup_retention_unheld[\s\S]*NOT EXISTS \(SELECT 1 FROM public\.agency_retention_holds hold WHERE hold\.status='active'\)/);
  assert.match(holdGuard, /agency_retention_holds_global_backup_guard[\s\S]*BEFORE INSERT OR UPDATE OF status/);
  assert.match(holdGuard, /ALTER FUNCTION public\.app_global_backup_retention_unheld\(\) OWNER TO ocs_backup_retention_check/);
  assert.match(holdGuard, /REVOKE ALL ON FUNCTION public\.app_global_backup_retention_unheld\(\) FROM PUBLIC,ocs_app/);
  assert.match(holdGuard, /app_storage_scope_retention_unheld\(p_agency_id uuid,p_data_class text\)[\s\S]*?hold\.agency_id=p_agency_id AND hold\.data_class=p_data_class AND hold\.status='active'/);
  assert.match(holdGuard, /GRANT EXECUTE ON FUNCTION public\.app_storage_scope_retention_unheld\(uuid,text\) TO ocs_backup_retention_guard,ocs_admin/);
  assert.match(scopeLock,/app_lock_storage_scope_retention\(p_agency_id uuid,p_data_class text\)[\s\S]*?pg_advisory_xact_lock\(hashtextextended\(p_agency_id::text\|\|':'\|\|p_data_class,0\)\)/,
    'object reconciliation uses the tenant/class advisory lock shared with legal-hold transitions');
  assert.match(scopeLock,/GRANT EXECUTE ON FUNCTION public\.app_lock_storage_scope_retention\(uuid,text\) TO ocs_backup_retention_guard,ocs_admin/);
  assert.match(scopeLock,/REVOKE ALL ON FUNCTION public\.app_lock_storage_scope_retention\(uuid,text\) FROM PUBLIC,ocs_app/);
  const blobEffectMigration=read('server/db/migrations/254_document_blob_removal_effect_guard.sql');
  for(const [functionName,label] of [
    ['app_begin_document_blob_removal_effect','begin-effect'],
    ['app_finish_document_blob_removal_effect','finish-effect'],
  ]){
    const functionStart=blobEffectMigration.indexOf(`CREATE FUNCTION public.${functionName}(`);
    assert.notEqual(functionStart,-1,`${label} function exists in the reviewed migration`);
    const functionEnd=blobEffectMigration.indexOf('ALTER FUNCTION public.',functionStart);
    const functionSql=blobEffectMigration.slice(functionStart,functionEnd);
    const lockAt=functionSql.indexOf("app_lock_storage_scope_retention(p_agency_id,'document_blob')");
    const holdCheckAt=functionSql.indexOf("app_storage_scope_retention_unheld(p_agency_id,'document_blob')");
    assert.ok(lockAt>=0&&holdCheckAt>lockAt,`${label} acquires the tenant/class transaction lock before checking active holds`);
    assert.match(functionSql,/WHERE identity\.agency_id=p_agency_id AND identity\.db_role=session_user AND identity\.status='active'\s+FOR SHARE/,
      `${label} serializes active identity revocation with its guarded transition`);
    assert.match(functionSql,/current_setting\('ocs\.actor_id',true\) IS DISTINCT FROM worker_actor::text/,
      `${label} binds the worker transaction to the registered technical actor`);
  }
  const guardAdapter = read('server/db/retention-object-guard.js');
  assert.match(guardAdapter, /runIfUnheld[\s\S]*?app_lock_global_backup_retention[\s\S]*?app_global_backup_retention_unheld/,
    'full-database backups retain a separate global hold lock');
  assert.match(guardAdapter, /async function run\(lockQuery, checkQuery, values, action\)[\s\S]*?client\.query\(lockQuery, values\)[\s\S]*?await action\(\)[\s\S]*?COMMIT/,
    'the selected lock remains active through exact-object deletion');
  const scopedGuardAdapter=guardAdapter.slice(guardAdapter.indexOf('runIfScopeUnheld('));
  assert.match(scopedGuardAdapter,/app_lock_storage_scope_retention[\s\S]*?app_storage_scope_retention_unheld/,
    'tenant storage cleanup selects the per-class lock instead of the backup-wide lock');
  assert.doesNotMatch(scopedGuardAdapter,/app_lock_global_backup_retention/);
  const reconciliation = read('server/documents/storage-reconcile.js');
  assert.match(reconciliation, /guard\.runIfScopeObjectUnreferenced\(\{\.\.\.storageKeyScope\(candidate\.key\),storageKey:candidate\.key\}/,
    'both local filesystem and remote object deletion are serialized with scoped hold creation/release');
});

test('AI usage ledger remains append-oriented and excluded from generic tenant purge', () => {
  const migration = read('server/db/migrations/243_agency_ai_usage_ledger.sql');
  const retentionClass = read('server/db/migrations/244_ai_usage_ledger_retention_class.sql');
  const recovery = read('server/db/migrations/245_policy_ai_usage_lease_recovery.sql');
  const reconciliation = read('server/db/migrations/246_ai_usage_reconciliation_reviews.sql');
  const persistence = read('packages/ocs-domain/src/persistence-inventory.js');
  const policy = read('packages/ocs-domain/src/retention-policy.js');
  assert.match(migration, /CREATE TABLE agency_ai_usage_reservations/);
  assert.match(migration, /CREATE TABLE agency_ai_usage_events/);
  assert.match(migration, /GRANT SELECT ON agency_ai_usage_reservations,agency_ai_usage_events TO ocs_app/);
  assert.match(migration, /GRANT SELECT,INSERT ON agency_ai_usage_events TO ocs_ai_usage_transition/);
  assert.doesNotMatch(migration, /GRANT\s+(?:DELETE|ALL)[^;]*agency_ai_usage_(?:reservations|events)/i);
  assert.match(reconciliation, /CREATE TABLE agency_ai_usage_reconciliation_reviews/);
  assert.match(reconciliation, /FOREIGN KEY \(agency_id,reservation_id\) REFERENCES agency_ai_usage_reservations\(agency_id,id\) ON DELETE RESTRICT/);
  assert.match(reconciliation, /GRANT SELECT,INSERT,UPDATE ON agency_ai_usage_reconciliation_reviews TO ocs_app/);
  assert.doesNotMatch(reconciliation, /GRANT\s+(?:DELETE|ALL)[^;]*agency_ai_usage_reconciliation_reviews/i,
    'Admin observations cannot be deleted by the application role');
  assert.match(retentionClass, /'ai_usage_ledger'/);
  assert.match(persistence, /agency_ai_usage_reservations: 'ai_usage_ledger'/);
  assert.match(persistence, /agency_ai_usage_events: 'ai_usage_ledger'/);
  assert.match(persistence, /agency_ai_usage_reconciliation_reviews: 'ai_usage_ledger'/);
  assert.match(policy, /ai_usage_ledger:\s*'no_safe_terminal_state'/);
  assert.doesNotMatch(`${migration}\n${retentionClass}\n${recovery}\n${reconciliation}`, /DELETE\s+FROM\s+(?:public\.)?agency_ai_usage_(?:reservations|events|reconciliation_reviews)/i,
    'no runtime purger may remove usage reservations, cost events, or reconciliation decisions');

  const inventoryTests = read('server/test/persistence-inventory.test.js');
  assert.match(inventoryTests, /persistence inventory taxonomy is admitted by the final database constraint without adding a purge path/);
});

test('historical portal TTL delete paths are superseded by current atomic session and step-up functions',()=>{
  const legacySessions=read('server/db/migrations/084_policyholder_portal_sessions.sql');
  const legacyStepup=read('server/db/migrations/085_policyholder_portal_stepup.sql');
  const currentSessions=read('server/db/migrations/241_revoke_portal_sessions_on_policyholder_deactivation.sql');
  const atomicStepup=read('server/db/migrations/242_make_portal_stepup_atomic_with_session.sql');
  const boundStepup=read('server/db/migrations/283_portal_stepup_delivery_binding.sql');
  assert.match(legacySessions,/DELETE FROM public\.policyholder_portal_sessions/);
  assert.match(legacyStepup,/DELETE FROM public\.policyholder_portal_stepup_challenges/);
  const sessionCreate=currentSessions.match(/CREATE OR REPLACE FUNCTION public\.app_create_policyholder_portal_session\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  const challengeCreate=boundStepup.match(/CREATE FUNCTION public\.app_create_policyholder_portal_stepup_challenge\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  const atomicComplete=boundStepup.match(/CREATE OR REPLACE FUNCTION public\.app_complete_policyholder_portal_stepup\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(sessionCreate&&challengeCreate&&atomicComplete,'latest migrations define all current portal session and challenge transitions');
  assert.doesNotMatch(sessionCreate,/DELETE\s+FROM/i,'current session creation no longer performs implicit cleanup');
  assert.doesNotMatch(challengeCreate,/DELETE\s+FROM/i,'current challenge creation no longer performs implicit cleanup');
  assert.doesNotMatch(atomicComplete,/DELETE\s+FROM/i,'atomic step-up completion creates sessions without an inline purge');
  assert.match(challengeCreate,/INSERT INTO public\.portal_delivery_outbox[\s\S]*?'local_capture','simulated'/,'portal challenges create a payload-free local delivery intent atomically');
  assert.match(atomicComplete,/delivery_intent_id IS NULL/,'unbound challenges cannot advance to a portal session');
  assert.match(atomicComplete,/outbox\.delivery_mode='local_capture' AND outbox\.status='simulated'/,'local demo verification only advances from the simulated outbox state');
  assert.match(atomicStepup,/REVOKE ALL ON FUNCTION public\.app_create_policyholder_portal_session\([^;]+FROM PUBLIC,ocs_app/,
    'the standalone session path containing retired cleanup is not executable by the current application role');
  assert.match(app,/app_complete_policyholder_portal_stepup\(/,'the current login route uses only the atomic step-up/session transition');
});

test('Portal delivery retention inventory is tenant-scoped and exposes aggregate fields only',()=>{
  const migration=read('server/db/migrations/312_portal_delivery_retention_inventory.sql');
  const inventoryRoute=route('get','/v1/agency/portal-delivery-retention-inventory');
  const functionBody=migration.match(/CREATE FUNCTION public\.app_read_portal_delivery_retention_inventory\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(functionBody,'a scoped aggregate inventory function exists');
  assert.match(migration,/portal_delivery_outbox_retention_inventory_idx[\s\S]*?\(agency_id,delivery_mode,status,created_at\)/);
  assert.match(functionBody,/public\.app_current_agency\(\)/);
  assert.match(functionBody,/outbox\.agency_id=tenant_id/);
  assert.match(functionBody,/count\(\*\) FILTER \(WHERE outbox\.created_at<=p_cutoff\)/);
  assert.match(functionBody,/GROUP BY outbox\.delivery_mode,outbox\.status/);
  assert.doesNotMatch(functionBody,/SELECT[\s\S]{0,100}(?:encrypted_payload|destination_fingerprint|provider_receipt|policyholder_id|outbox\.id)/i,
    'the function never projects message content, destination, receipt, recipient, or row identifiers');
  assert.match(migration,/REVOKE ALL ON FUNCTION public\.app_read_portal_delivery_retention_inventory\(timestamptz\) FROM PUBLIC/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.app_read_portal_delivery_retention_inventory\(timestamptz\) TO ocs_app/);
  assert.match(inventoryRoute,/agency\.access\.manage/);
  assert.match(inventoryRoute,/retentionAdminOnly\(request,reply,'view'\)/);
  assert.match(inventoryRoute,/deletionEnabled:false/);
  assert.doesNotMatch(inventoryRoute,/\bDELETE\b/i);
  const dependencyMigration=read('server/db/migrations/313_portal_delivery_retention_dependencies.sql');
  assert.match(dependencyMigration,/portal_delivery_outbox_events event[\s\S]*event\.agency_id=outbox\.agency_id AND event\.intent_id=outbox\.id/);
  assert.match(dependencyMigration,/portal_delivery_review_events event[\s\S]*event\.agency_id=outbox\.agency_id AND event\.intent_id=outbox\.id/);
  assert.match(dependencyMigration,/policyholder_portal_stepup_challenges challenge[\s\S]*challenge\.agency_id=outbox\.agency_id AND challenge\.delivery_intent_id=outbox\.id/);
  assert.match(dependencyMigration,/RETURNS TABLE\(delivery_mode text,status text,total_count integer,older_than_count integer,\s*transition_event_count integer,review_event_count integer,stepup_challenge_count integer\)/);
  assert.doesNotMatch(dependencyMigration,/DELETE\s+FROM|DROP\s+TABLE/i);
  const dependencyIndex=read('server/db/migrations/314_portal_delivery_event_dependency_index.sql');
  assert.match(dependencyIndex,/CREATE INDEX portal_delivery_outbox_events_intent_idx\s+ON public\.portal_delivery_outbox_events\(agency_id,intent_id\)/);
});


test('local portal step-up atomically rechecks the selected verified contact',()=>{
  const migration=read('server/db/migrations/303_require_verified_contact_for_local_portal_stepup.sql');
  const create=migration.match(/CREATE OR REPLACE FUNCTION public\.app_create_policyholder_portal_stepup_challenge\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(create,'the current challenge transition is replaced with the verified-channel guard');
  assert.match(create,/cl\.email_verification_status='verified'/);
  assert.match(create,/cl\.phone_verification_status='verified'/);
  assert.match(create,/FOR SHARE;[\s\S]*?IF NOT FOUND THEN RETURN false; END IF;[\s\S]*?INSERT INTO public\.portal_delivery_outbox/,
    'the selected verified status is part of the locked client-row read before creating any local intent');
  assert.doesNotMatch(create,/delivery_mode='provider'|externalServices/i,'the local step-up transition does not activate external delivery');
});

test('ephemeral filesystem cleanup removes only artifacts owned by its current operation',()=>{
  const scanner=read('server/documents/scanner.js');
  const scanLifecycle=scanner.match(/const scanDirectory = await mkdtemp\([\s\S]*?\n    } finally \{\n      await rm\(scanDirectory, \{ recursive: true, force: true \}\);\n    \}/)?.[0];
  assert.ok(scanLifecycle,'scanner scratch files live inside one unique mkdtemp directory removed by that scan only');
  assert.match(scanLifecycle,/path\.join\(os\.tmpdir\(\),\s*'ocs-av-scan-'\)/);
  assert.match(scanner,/bytes\.fill\(0\)/,'verified document bytes are zeroed after the temporary scan lifecycle');

  const privateStorage=read('server/documents/private-storage.js');
  const writeStart=privateStorage.indexOf('export async function writePrivateStorageObject');
  const readStart=privateStorage.indexOf('export async function readVerifiedPrivateStorageObject');
  const writeBody=privateStorage.slice(writeStart,readStart);
  assert.match(writeBody,/const temporaryPath = `\$\{filePath\}\.\$\{randomUUID\(\)\}\.tmp`/);
  assert.match(writeBody,/catch \(error\) \{\n    await rm\(temporaryPath, \{ force: true \}\);\n    throw error;/,
    'write compensation removes only its own unique staging file and keeps the original failure');
  const removeBody=privateStorage.slice(privateStorage.indexOf('export async function removePrivateStorageObject'));
  assert.match(removeBody,/await unlink\(filePath\);/);
  assert.match(removeBody,/latest\.ino !== before\.ino[\s\S]*?await unlink\(filePath\)/,
    'private object deletion rechecks the exact file identity immediately before unlink');
  assert.doesNotMatch(removeBody,/\brm\(/,'the private object adapter never recursively removes a tenant directory');

  const rehearsal=read('server/db/backup-rehearsal.js');
  assert.match(rehearsal,/storageScratch = await mkdtemp\(path\.join\(os\.tmpdir\(\), 'ocs-backup-storage-rehearsal-'\)\)/);
  assert.match(rehearsal,/if \(storageScratch\) await rm\(storageScratch, \{ recursive: true, force: true \}\)/,
    'backup rehearsal recursively removes only its uniquely created scratch root');
  const rehearsalTests=read('server/test/backup-rehearsal-integrity.test.js');
  const clusterTests=read('server/test/backup-rehearsal-cluster.test.js');
  assert.match(rehearsalTests,/private-storage manifests reject symlinks and permissive entries/);
  assert.match(clusterTests,/cleanup never removes a container or network whose ownership label does not match/);
});

 test('personal Claim view database guard serializes erasure against the existing class-wide hold lock',()=>{
  const migration=read('server/db/migrations/367_staff_claim_views.sql');
  assert.match(migration,/pg_advisory_xact_lock\(hashtextextended\(NEW\.agency_id::text\|\|':staff_claim_view',0\)\)/);
  assert.match(migration,/data_class='staff_claim_view' AND status='active'/);
  assert.match(migration,/OLD\.status='deleted'/);
  assert.match(migration,/status='deleted' AND name IS NULL AND configuration IS NULL/);
  assert.match(migration,/REVOKE DELETE ON staff_claim_views FROM PUBLIC,ocs_app/);
 });


test('personal Client preference erasure and spent nonce guards have their own reviewed class without a purge path',()=>{
 const migration=read('server/db/migrations/370_staff_client_views.sql');
 assert.match(migration,/pg_advisory_xact_lock\(hashtextextended\(NEW\.agency_id::text\|\|':staff_client_view',0\)\)/);
 assert.match(migration,/data_class='staff_client_view' AND status='active'/);
 assert.match(migration,/:staff_client_view_nonce:/);
 assert.match(migration,/REVOKE DELETE ON staff_client_views FROM PUBLIC,ocs_app/);
 assert.match(migration,/REVOKE UPDATE,DELETE ON staff_client_view_creation_cancellations FROM PUBLIC,ocs_app/);
});

test('shared grant DELETE revokes access while retaining content and grant history under holds',()=>{
 for(const entity of ['claim','client']){const handler=route('delete','/v1/shared-'+entity+'-views/:viewId/grants/:grantId');assert.match(handler,/revokeSharedGrant\(request/);assert.doesNotMatch(handler,/DELETE\s+FROM|privateStorageAdapter\.remove/);}
 const helper=app.slice(app.indexOf('const revokeSharedGrant='),app.indexOf('const sharedDeletedSchema='));
 assert.match(helper,/UPDATE staff_shared_view_grants SET status='revoked',version=version\+1/);
 assert.match(helper,/staff_shared_view\.grant_revoked/);
 assert.doesNotMatch(helper,/DELETE\s+FROM|lockRetentionHoldClass|privateStorageAdapter\.remove/);
});

test('shared publication content erasure retains grant history and is serialized with content holds',()=>{
 for(const entity of ['claim','client'])assert.match(route('delete','/v1/shared-'+entity+'-views/:viewId'),/mutateSharedContent\(request/);
 const helper=app.slice(app.indexOf('const mutateSharedContent='),app.indexOf('const sharedGrantCreationEntity='));
 assert.match(helper,/lockRetentionHoldClass\(db,request.actor.agencyId,'staff_shared_view'\)/);assert.match(helper,/name=NULL,configuration=NULL,status='deleted'/);assert.match(helper,/if\(held\)throw fail\(409/);assert.doesNotMatch(helper,/DELETE\s+FROM|UPDATE staff_shared_view_grants/);
});
