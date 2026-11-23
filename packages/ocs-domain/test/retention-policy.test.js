import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { RETENTION_DATA_CLASSES, RETENTION_POLICY_DRAFTABLE_CLASSES, RETENTION_PREVIEW_UNSUPPORTED_CLASSES, RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS, evaluateRetentionEligibility, validateRetentionPolicyDraft } from '../src/retention-policy.js';

test('retention policy drafts require explicit periods and legal basis as a pair', () => {
  assert.deepEqual(validateRetentionPolicyDraft({ dataClass: 'document_blob' }), { dataClass: 'document_blob', retentionDays: null, legalBasis: null });
  assert.deepEqual(validateRetentionPolicyDraft({ dataClass: 'document_blob', retentionDays: 30, legalBasis: ' reviewed schedule v1 ' }), { dataClass: 'document_blob', retentionDays: 30, legalBasis: 'reviewed schedule v1' });
  assert.throws(() => validateRetentionPolicyDraft({ dataClass: 'document_blob', retentionDays: 30 }), /supplied together/);
  assert.throws(() => validateRetentionPolicyDraft({ dataClass: 'document_blob', legalBasis: 'policy reference' }), /supplied together/);
  assert.throws(() => validateRetentionPolicyDraft({ dataClass: 'document_blob', retentionDays: 0, legalBasis: 'policy reference' }), /between 1 and 36,500/);
});

test('retention inventory enumerates data classes without assigning default periods', () => {
  assert.ok(RETENTION_DATA_CLASSES.includes('document_blob'));
  assert.ok(RETENTION_DATA_CLASSES.includes('audit_event'));
  assert.ok(RETENTION_DATA_CLASSES.includes('claim_export_job'));
  assert.ok(RETENTION_DATA_CLASSES.includes('automation_preview_run'));
  assert.ok(RETENTION_DATA_CLASSES.includes('relationship_history'));
  assert.equal(Object.hasOwn(RETENTION_DATA_CLASSES, 'retentionDays'), false);
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'document_blob', retentionStartedAt: '2020-01-01T00:00:00Z', now: Date.now() }), {
    eligible: false,
    reason: 'policy_unconfigured',
  });
  assert.ok(RETENTION_DATA_CLASSES.includes('integration_inbox_event'));
  assert.ok(RETENTION_DATA_CLASSES.includes('integration_inbox_draft'));
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.integration_inbox_event,'lineage_requires_manual_review');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.integration_inbox_draft,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('integration_inbox_event'),false);
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('integration_inbox_draft'),false);
  assert.deepEqual(evaluateRetentionEligibility({dataClass:'integration_inbox_event',retentionStartedAt:'2020-01-01T00:00:00Z',now:Date.now()}),{eligible:false,reason:'lineage_requires_manual_review'});
  assert.deepEqual(evaluateRetentionEligibility({dataClass:'integration_inbox_draft',retentionStartedAt:'2020-01-01T00:00:00Z',now:Date.now()}),{eligible:false,reason:'no_safe_terminal_state'});
});

test('provider inbox events and drafts have separate non-purgeable classes in the migration inventory',()=>{
  const inventory=readFileSync(new URL('../src/persistence-inventory.js',import.meta.url),'utf8');
  const migration=readFileSync(new URL('../../../server/db/migrations/326_integration_inbox_retention_classes.sql',import.meta.url),'utf8');
  assert.match(inventory,/agency_integration_inbox_events: 'integration_inbox_event'/);
  assert.match(inventory,/agency_integration_inbox_drafts: 'integration_inbox_draft'/);
  for(const dataClass of ['integration_inbox_event','integration_inbox_draft'])assert.equal((migration.match(new RegExp(`'${dataClass}'`,'g'))||[]).length,2,`${dataClass} is admitted by both governance tables`);
  assert.doesNotMatch(migration,/INSERT INTO agency_retention_policy_drafts|status='active'|DELETE\s+FROM|TRUNCATE\s+TABLE/i,'taxonomy expansion cannot activate retention or delete records');
});

test('claim export artifacts use a separate operational TTL; job history has an agency preview class',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/169_claim_export_job_retention_class.sql',import.meta.url),'utf8');
  const artifactMigration=readFileSync(new URL('../../../server/db/migrations/170_claim_export_job_artifact_history.sql',import.meta.url),'utf8');
  const finishMigration=readFileSync(new URL('../../../server/db/migrations/158_claim_export_job_finish.sql',import.meta.url),'utf8');
  const artifactPurge=readFileSync(new URL('../../../server/exports/purge-expired-claim-exports.js',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/claim_export_job/);
  assert.doesNotMatch(app,/claim_export:\{table:'claim_exports'/,
    'artifact deletion is governed by its fixed operational expires_at flow, not an agency retention draft');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.claim_export,'operational_ttl_managed');
  assert.match(app,/claim_export_job:\{table:'claim_export_jobs',time:'updated_at',where:"status IN \('ready','failed','cancelled'\)"\}/);
  assert.match(artifactMigration,/DROP CONSTRAINT claim_export_jobs_export_id_fkey/);
  assert.match(finishMigration,/expires_at\s*:=\s*now_at\s*\+\s*interval '1 hour'/,'download artifacts have their own short expiry');
  assert.match(artifactPurge,/WHERE export\.expires_at <= \$1/,'artifact expiry is evaluated independently from job-history retention');
  assert.match(artifactPurge,/retentionMs = DAY_MS/,'the fixed recovery window is a separate operational TTL');
  assert.match(artifactPurge,/agency_retention_holds hold[\s\S]*?data_class='claim_export'[\s\S]*?pg_advisory_lock/,'the operational cleanup respects agency/class holds and serializes with hold changes');
  assert.match(artifactPurge,/privateStorageAdapter\.remove[\s\S]*?DELETE FROM claim_exports/,'expired artifact bytes and metadata are removed without coupling job history');
  assert.doesNotMatch(artifactPurge,/DELETE FROM claim_export_jobs/,'the artifact worker preserves historical export-job metadata');
  assert.match(app,/LEFT JOIN claim_exports artifact ON artifact\.agency_id=job\.agency_id AND artifact\.id=job\.export_id/);
  assert.match(app,/artifact\.status='ready' AND artifact\.expires_at>now\(\) THEN job\.export_id ELSE NULL::uuid/);
  assert.match(app,/deletionEnabled:false/);
});

test('policy extraction retention preview and purge preserve unresolved AI usage reservations',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const purge=readFileSync(new URL('../../../server/db/purge-expired-policy-extraction-jobs.js',import.meta.url),'utf8');
  const source=app.match(/const retentionPreviewSources=\{([\s\S]*?)\n  \};/)?.[1]??'';
  const jobSource=source.match(/policy_extraction_job:\{[^\n]+/)?.[0]??'';
  assert.ok(jobSource.includes("status IN ('succeeded','failed','cancelled') AND NOT EXISTS (SELECT 1 FROM agency_ai_usage_reservations usage WHERE usage.agency_id=policy_extraction_jobs.agency_id AND usage.policy_extraction_job_id=policy_extraction_jobs.id AND usage.status='reserved')"));
  assert.match(purge,/usage\.policy_extraction_job_id=policy_extraction_jobs\.id AND usage\.status='reserved'/);
  assert.match(purge,/usage\.policy_extraction_job_id=extraction\.id AND usage\.status='reserved'/,'the deletion statement rechecks the live hold under lock');
});

test('idempotency policy preview stays separate from its bounded operational TTL cleanup',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const migration=readFileSync(new URL('../../../server/db/migrations/004_idempotency_records.sql',import.meta.url),'utf8');
  const purge=readFileSync(new URL('../../../server/db/purge-expired-idempotency.js',import.meta.url),'utf8');
  assert.match(app,/idempotency_snapshot:\{table:'idempotency_records',time:'created_at',where:'expires_at<=clock_timestamp\(\)'\}/);
  assert.match(app,/deletionEnabled:false/,'a proposed business retention period cannot activate cleanup');
  assert.match(purge,/record\.expires_at<=now\(\) AND NOT EXISTS \(SELECT 1 FROM agency_retention_holds hold[\s\S]*?hold\.data_class='idempotency_snapshot' AND hold\.status='active'\)/,'candidate selection must skip active class-wide holds');
  assert.doesNotMatch(purge,/retention_days|agency_retention_policy_drafts/,'the operational TTL worker does not consume the proposed policy period');
  assert.match(purge,/pg_advisory_xact_lock\(hashtextextended\(\$1,0\)\)/,'cleanup must serialize with hold creation and release');
  assert.match(purge,/record\.expires_at <= now\(\) AND record\.agency_id=ANY\(\$2::uuid\[\]\)[\s\S]*?hold\.data_class='idempotency_snapshot' AND hold\.status='active'/,'deletion must recheck active holds inside the transaction');
  assert.match(purge,/DELETE FROM idempotency_records AS record[\s\S]*?WHERE record\.ctid = expired\.ctid/);
  assert.match(migration,/CHECK \(expires_at > created_at\)/);
  assert.match(app,/response_body,expires_at\) VALUES\([\s\S]*?now\(\)\+interval '24 hours'/,'new idempotency snapshots have a bounded 24-hour lifetime');
});

test('adjuster license history is immutable tenant configuration history outside generic purge',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/189_adjuster_license_history_restore.sql',import.meta.url),'utf8');
  const audit=readFileSync(new URL('../../../server/db/migrations/190_adjuster_license_restore_audit.sql',import.meta.url),'utf8');
  const map=readFileSync(new URL('../../../tasks/security/persistence-retention-map.md',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_adjuster_license_history/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/adjuster_license_history_immutable/);
  assert.match(migration,/status='revoked'[\s\S]*snapshot\.status='revoked'/);
  assert.match(migration,/other\.expires_at>=snapshot\.valid_from/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION app_restore_adjuster_license/);
  assert.match(audit,/agency\.adjuster_license\.restored/);
  assert.match(audit,/operation='agency\.adjuster-license\.restore'/);
  assert.match(map,/agency_adjuster_license_history/);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.configuration_history,'lineage_requires_manual_review');
});

test('automation dry-run history has an explicit tenant-scoped retention preview source',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/173_automation_preview_retention_class.sql',import.meta.url),'utf8');
  const history=readFileSync(new URL('../../../server/db/migrations/159_automation_preview_history.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/'automation_preview_run'/);
  assert.match(app,/automation_preview_run:\{table:'agency_automation_preview_runs',time:'created_at',where:''\}/);
  assert.match(history,/FOREIGN KEY \(agency_id,rule_id\)[\s\S]*?ON DELETE RESTRICT/);
  assert.match(history,/automation preview history is append-only/);
  assert.match(history,/CREATE TRIGGER agency_automation_preview_runs_append_only\s+BEFORE UPDATE OR DELETE ON agency_automation_preview_runs/);
  assert.match(history,/event identifiers, payloads, and proposal content are not retained/);
  assert.match(app,/deletionEnabled:false/);
});

test('audit events remain outside tenant retention drafts until lineage policy is reviewed',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const core=readFileSync(new URL('../../../server/db/migrations/001_core.sql',import.meta.url),'utf8');
  const appendOnly=readFileSync(new URL('../../../server/db/migrations/097_audit_events_append_only_app.sql',import.meta.url),'utf8');
  assert.match(core,/CREATE TABLE audit_events[\s\S]*?agency_id uuid NOT NULL[\s\S]*?occurred_at timestamptz NOT NULL/);
  assert.match(appendOnly,/REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_events FROM ocs_app/);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.audit_event,'lineage_requires_manual_review');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('audit_event'),false);
  assert.doesNotMatch(app,/audit_event:\{table:'audit_events'/);
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?audit_events\b/i);
});

test('approval retention preview counts only rejected and cancelled requests',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(app,/approval_record:\{table:'approval_requests',time:'updated_at',where:"status IN \('rejected','cancelled'\)"\}/);
  assert.doesNotMatch(app,/approval_record:\{table:'approval_requests',[^}]*'approved'/,'approved proposals can still be explicitly applied');
});

test('policy extraction retention preview follows an irreversible reviewed lifecycle',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const migration=readFileSync(new URL('../../../server/db/migrations/027_policy_extraction_apply.sql',import.meta.url),'utf8');
  const domain=readFileSync(new URL('../src/policy-extraction.js',import.meta.url),'utf8');
  const source=app.match(/const retentionPreviewSources=\{([\s\S]*?)\n  \};/)?.[1]??'';
  assert.ok(source.includes(`policy_extraction_draft:{table:'policy_extraction_drafts',time:'updated_at',where:"status IN ('rejected','applied')"}`));
  assert.match(migration,/status IN \('draft','pending_review','approved','rejected','applied'\)/);
  assert.match(domain,/draft\.status !== 'draft'[\s\S]*?Only an editable extraction draft can be submitted/);
  assert.match(domain,/draft\.status !== 'pending_review'[\s\S]*?Only a submitted extraction draft can be reviewed/);
  assert.match(domain,/draft\.status !== 'approved'[\s\S]*?Only an approved extraction draft can be applied/);
});

test('terminal custom-field, calendar, support, and Mitigation histories have explicit previews',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/174_terminal_activity_retention_classes.sql',import.meta.url),'utf8');
  const backfillMigration=readFileSync(new URL('../../../server/db/migrations/043_custom_field_backfills.sql',import.meta.url),'utf8');
  const mitigationMigration=readFileSync(new URL('../../../server/db/migrations/033_mitigation_partner_requests.sql',import.meta.url),'utf8');
  const supportMigration=readFileSync(new URL('../../../server/db/migrations/146_internal_support_tickets.sql',import.meta.url),'utf8');
  const calendarMigration=readFileSync(new URL('../../../server/db/migrations/020_calendar_events.sql',import.meta.url),'utf8');
  const portalCalendarLink=readFileSync(new URL('../../../server/db/migrations/161_portal_appointment_claim_integrity.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  for(const dataClass of ['custom_field_backfill','calendar_event','support_ticket','mitigation_request'])assert.match(migration,new RegExp(`'${dataClass}'`));
  assert.match(app,/custom_field_backfill:\{table:'custom_field_backfills',time:'updated_at',where:"status IN \('applied','rejected','cancelled'\)"\}/);
  assert.match(backfillMigration,/CHECK \(\(status IN \('draft','pending'\) AND jsonb_array_length\(items\)=item_count[\s\S]*?OR \(status NOT IN \('draft','pending'\) AND jsonb_array_length\(items\)=0\)\)/,'terminal backfills cannot retain staged values');
  assert.match(backfillMigration,/GRANT SELECT,INSERT,UPDATE ON custom_field_backfills TO ocs_app/);
  assert.doesNotMatch(backfillMigration,/GRANT\s+(?:DELETE|ALL)[^;]*custom_field_backfills\s+TO\s+ocs_app/i);
  assert.match(app,/backfillResultProjection=item=>\(\{\.\.\.item,items:item\.status==='draft'\|\|item\.status==='pending'\?item\.items:\[\]\}\)/);
  assert.match(app,/UPDATE custom_field_backfills SET status='rejected',items='\[\]'::jsonb/);
  assert.match(app,/UPDATE custom_field_backfills SET status='applied',items='\[\]'::jsonb/);
  assert.match(app,/UPDATE custom_field_backfills SET status='cancelled',items='\[\]'::jsonb/);
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?custom_field_backfills\b/i,'resolved backfill lineage remains available without staged values');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.calendar_event,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('calendar_event'),false);
  assert.doesNotMatch(app,/calendar_event:\{table:'calendar_events'/,'completed or cancelled events may be changed back to scheduled');
  assert.match(calendarMigration,/status text NOT NULL DEFAULT 'scheduled' CHECK \(status IN \('scheduled','completed','cancelled'\)\)/);
  assert.match(calendarMigration,/GRANT SELECT, INSERT, UPDATE ON calendar_events TO ocs_app/);
  assert.doesNotMatch(calendarMigration,/GRANT\s+(?:DELETE|ALL)[^;]*calendar_events\s+TO\s+ocs_app/i);
  assert.match(portalCalendarLink,/FOREIGN KEY \(agency_id, claim_id, calendar_event_id\)\s+REFERENCES calendar_events\(agency_id, claim_id, id\)/,'Portal appointment retains its same-claim event link');
  assert.match(app,/app\.delete\('\/v1\/calendar\/events\/:eventId'[\s\S]*?UPDATE calendar_events SET status='cancelled'/,'calendar delete action is a reversible/status-preserving cancellation, not physical deletion');
  assert.match(app,/current\.status==='cancelled'&&fields\.status==='scheduled'[\s\S]*?A cancelled customer appointment cannot be reopened/,'linked appointments require a new customer request after cancellation');
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?calendar_events\b/i);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.support_ticket,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('support_ticket'),false);
  assert.doesNotMatch(app,/support_ticket:\{table:'agency_support_tickets'/,'support-ticket updates permit changing a resolved or closed ticket back to an open state');
  assert.match(supportMigration,/status text NOT NULL DEFAULT 'open' CHECK \(status IN \('open','waiting_agency','waiting_customer','resolved','closed'\)\)/);
  assert.match(supportMigration,/subject text NOT NULL CHECK \(length\(subject\) BETWEEN 1 AND 160\)/);
  assert.match(supportMigration,/description text NOT NULL DEFAULT '' CHECK \(length\(description\) <= 4000\)/);
  assert.match(supportMigration,/GRANT SELECT,INSERT,UPDATE ON agency_support_tickets TO ocs_app/);
  assert.doesNotMatch(supportMigration,/GRANT\s+(?:DELETE|ALL)[^;]*agency_support_tickets\s+TO\s+ocs_app/i);
  assert.match(app,/mitigation_request:\{table:'mitigation_requests',time:'updated_at',where:"status='closed'"\}/);
  assert.match(mitigationMigration,/FOREIGN KEY \(agency_id,claim_id,partner_id\)\s+REFERENCES claim_mitigation_partners\(agency_id,claim_id,partner_id\)/,'request lineage stays bound to its exact partner share and claim');
  assert.match(mitigationMigration,/title text NOT NULL CHECK \(length\(title\) BETWEEN 1 AND 160\)/);
  assert.match(mitigationMigration,/body text NOT NULL CHECK \(length\(body\) BETWEEN 1 AND 3000\)/);
  assert.match(mitigationMigration,/partner_response text NOT NULL DEFAULT '' CHECK \(length\(partner_response\) <= 2000\)/);
  assert.match(mitigationMigration,/GRANT SELECT,INSERT,UPDATE ON mitigation_requests TO ocs_app/);
  assert.doesNotMatch(mitigationMigration,/GRANT\s+(?:DELETE|ALL)[^;]*mitigation_requests\s+TO\s+ocs_app/i,'the app role cannot physically delete partner request text');
  const mitigationUpdate=app.slice(app.indexOf("app.patch('/v1/claims/:claimId/mitigation-requests/:requestId'"),app.indexOf('const lockAgencyConfiguration=',app.indexOf("app.patch('/v1/claims/:claimId/mitigation-requests/:requestId'")));
  assert.match(mitigationUpdate,/allowed=\{new:\['new','in_review','closed'\],in_review:\['in_review','answered','closed'\],answered:\['answered','in_review','closed'\],closed:\['closed'\]\}/,'closed mitigation requests cannot be reopened');
  assert.match(app,/partnerCanAccessClaim=async[\s\S]*?cp\.status='active'[\s\S]*?cp\.shared_sections @> ARRAY\['work_order'\]/,'partner access depends on an active, unexpired work-order share');
  const closedRequestTransitions=[...app.matchAll(/const allowed=\{new:\['new','in_review','closed'\],in_review:\['in_review','answered','closed'\],answered:\['answered','in_review','closed'\],closed:\['closed'\]\};/g)];
  assert.equal(closedRequestTransitions.length,2,'Portal and Mitigation closed requests cannot transition back to an open state');
  assert.match(app,/portal_request:\{table:'portal_requests',time:'updated_at',where:"status='closed'"\}/,'closed Portal requests have a terminal status and updated timestamp');
  assert.match(app,/UPDATE agency_support_tickets SET[\s\S]*?status=COALESCE\(\$7,status\)/,'the current support-ticket API accepts status changes without a terminal transition table');
  assert.match(app,/UPDATE calendar_events SET[\s\S]*?status=COALESCE\(\$11,status\)/,'the calendar event API accepts status changes without a terminal transition table');
});

test('claim notes are excluded from generic retention while archive can be restored',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const notes=readFileSync(new URL('../../../server/db/migrations/016_claim_notes.sql',import.meta.url),'utf8');
  const noteUpdate=app.slice(app.indexOf("app.patch('/v1/claims/:claimId/notes/:noteId'"),app.indexOf("const importBatchSelect=",app.indexOf("app.patch('/v1/claims/:claimId/notes/:noteId'")));
  assert.match(notes,/status IN \('active', 'archived'\)/);
  assert.match(notes,/GRANT SELECT, INSERT, UPDATE ON claim_notes TO ocs_app/);
  assert.doesNotMatch(notes,/GRANT\s+(?:DELETE|ALL)[^;]*claim_notes\s+TO\s+ocs_app/i,'the app role cannot physically delete note content');
  assert.match(noteUpdate,/version=version\+1[\s\S]*?WHERE agency_id=\$1 AND claim_id=\$2 AND id=\$3 AND version=\$8/);
  assert.match(app,/current\.status==='archived'&&updated\.status==='active'\?'claim_note\.restored'/);
  assert.match(noteUpdate,/claim_note\.archived[\s\S]*?claim_note\.restored/);
  assert.match(noteUpdate,/changedFields:Object\.keys\(fields\),previousStatus:current\.status,status:updated\.status/);
  assert.doesNotMatch(app,/DELETE\s+FROM\s+(?:public\.)?claim_notes\b/i,'note history is never erased by a request path or worker');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.claim_note,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('claim_note'),false);
  assert.doesNotMatch(app,/claim_note:\{table:'claim_notes'/,'restorable archived notes must not be counted as terminal retention candidates');
});

test('task checklist archives are reversible and excluded from generic retention',()=>{
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(app,/status:\{type:'string',enum:\['active','archived'\]\}/);
  assert.match(app,/status=COALESCE\(\$8,status\)/);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.task_checklist_record,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('task_checklist_record'),false);
  assert.doesNotMatch(app,/task_checklist_record:\{table:'task_checklist_items'/);
});

test('reversible core records are excluded from retention previews',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/175_archived_core_retention_classes.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const claimDomain=readFileSync(new URL('../src/claims.js',import.meta.url),'utf8');
  const classes=['policyholder_record','property_record','policy_record','task_record','mortgage_record'];
  for(const dataClass of classes)assert.match(migration,new RegExp(`'${dataClass}'`));
  assert.match(migration,/'claim_record'/,'claims remain inventoried in the database taxonomy');
  assert.match(claimDomain,/claim\.status === 'closed' && transition\.to !== 'closed'/,'closed claims are reopenable through an explicit transition');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.claim_record,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('claim_record'),false);
  assert.doesNotMatch(app,/claim_record:\{table:'claims'/,'reopenable closed claims do not have an aged-record preview source');
  assert.match(app,/UPDATE clients SET status='active',[\s\S]*?WHERE agency_id=\$1 AND id=\$2 AND status='deleted'/,'deleted clients can be explicitly restored');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.client_record,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('client_record'),false);
  assert.doesNotMatch(app,/client_record:\{table:'clients'/,'restorable client records do not have an aged-record preview source');
  for(const dataClass of classes){
    assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[dataClass],'no_safe_terminal_state');
    assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes(dataClass),false);
    assert.doesNotMatch(app,new RegExp(`${dataClass}:\\{table:`),`${dataClass} can leave its apparent terminal state and has no preview source`);
  }
  assert.match(app,/status IN \('active','archived','deleted'\)/,'policyholders can be restored');
  assert.match(app,/app\.patch\('\/v1\/properties\/:propertyId'/,'properties can be edited and restored');
  assert.match(app,/app\.patch\('\/v1\/policies\/:policyId'/,'policies can be edited and restored');
  assert.match(app,/app\.patch\('\/v1\/properties\/:propertyId\/mortgages\/:mortgageId'/,'mortgages can be edited and restored');
  assert.match(app,/status:\{type:'string',enum:\['open','in_progress','blocked','done','cancelled'\]\}/,'tasks can transition out of done/cancelled');
});

test('identity bindings stay out of retention drafts until a revocation lifecycle exists',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/176_revoked_identity_retention_classes.sql',import.meta.url),'utf8');
  const bindingMigration=readFileSync(new URL('../../../server/db/migrations/035_portal_principal_bindings.sql',import.meta.url),'utf8');
  const globalMigration=readFileSync(new URL('../../../server/db/migrations/177_global_control_plane_retention_classes.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const domain=readFileSync(new URL('../src/retention-policy.js',import.meta.url),'utf8');
  const migrationSources=readdirSync(new URL('../../../server/db/migrations/',import.meta.url)).filter(name=>name.endsWith('.sql')).map(name=>readFileSync(new URL(`../../../server/db/migrations/${name}`,import.meta.url),'utf8')).join('\n');
  for(const dataClass of ['portal_identity_binding','mitigation_identity_binding','mitigation_share_record','auth_principal','auth_identity_binding'])assert.match(migration,new RegExp(`'${dataClass}'`));
  for(const dataClass of ['agency_record','auth_session','worker_identity','platform_operator','platform_operator_event','support_access_grant','support_access_grant_event','support_access_grant_idempotency'])assert.match(globalMigration,new RegExp(`'${dataClass}'`));
  assert.match(bindingMigration,/GRANT SELECT ON policyholder_portal_identities,mitigation_partner_identities TO ocs_app/);
  assert.doesNotMatch(migrationSources,/UPDATE\s+(?:public\.)?(?:policyholder_portal_identities|mitigation_partner_identities)\b/i,'no current migration provides an identity-binding revocation transition');
  for(const dataClass of ['portal_identity_binding','mitigation_identity_binding']){
    assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[dataClass],'no_safe_terminal_state');
    assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes(dataClass),false);
    assert.doesNotMatch(app,new RegExp(`${dataClass}:\\{table:`),'no preview source is advertised without a supported lifecycle');
  }
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.mitigation_share_record,'no_safe_terminal_state');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('mitigation_share_record'),false);
  assert.doesNotMatch(app,/mitigation_share_record:\{table:/,'revoked and naturally expired shares can both be reactivated');
  assert.match(app,/status==='active'&&current\.status!=='active'/,'the Mitigation API supports reactivating an inactive share');
  assert.match(domain,/RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[\s\S]*?auth_principal:[\s\S]*?auth_identity_binding:/);
});

test('every retention class has an explicit preview source or an explicit unsupported classification',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/169_claim_export_job_retention_class.sql',import.meta.url),'utf8');
  const currentClassMigration=readFileSync(new URL('../../../server/db/migrations/172_oidc_login_transaction_retention_class.sql',import.meta.url),'utf8');
  const automationClassMigration=readFileSync(new URL('../../../server/db/migrations/173_automation_preview_retention_class.sql',import.meta.url),'utf8');
  const terminalClassMigration=readFileSync(new URL('../../../server/db/migrations/174_terminal_activity_retention_classes.sql',import.meta.url),'utf8');
  const coreClassMigration=readFileSync(new URL('../../../server/db/migrations/175_archived_core_retention_classes.sql',import.meta.url),'utf8');
  const identityClassMigration=readFileSync(new URL('../../../server/db/migrations/176_revoked_identity_retention_classes.sql',import.meta.url),'utf8');
  const globalClassMigration=readFileSync(new URL('../../../server/db/migrations/177_global_control_plane_retention_classes.sql',import.meta.url),'utf8');
  const claimExtractionClassMigration=readFileSync(new URL('../../../server/db/migrations/195_claim_document_extraction_retention_class.sql',import.meta.url),'utf8');
  const persistenceInventoryClassMigration=readFileSync(new URL('../../../server/db/migrations/205_immutable_contact_challenge_key_registry.sql',import.meta.url),'utf8')
    +'\n'+readFileSync(new URL('../../../server/db/migrations/244_ai_usage_ledger_retention_class.sql',import.meta.url),'utf8')
    +'\n'+readFileSync(new URL('../../../server/db/migrations/306_email_attachment_quarantine_records.sql',import.meta.url),'utf8')
    +'\n'+readFileSync(new URL('../../../server/db/migrations/326_integration_inbox_retention_classes.sql',import.meta.url),'utf8')
    +'\n'+readFileSync(new URL('../../../server/db/migrations/374_staff_shared_views.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  const sourceBlock=app.match(/const retentionPreviewSources=\{([\s\S]*?)\n  \};/)?.[1]??'';
  const sources=[...sourceBlock.matchAll(/\b([a-z_]+):\{table:/g)].map(([,name])=>name);
  assert.match(app,/RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS\[draft\.dataClass\]/);
  assert.deepEqual([...sources,...RETENTION_PREVIEW_UNSUPPORTED_CLASSES].sort(),[...RETENTION_DATA_CLASSES].sort());
  assert.deepEqual([...RETENTION_POLICY_DRAFTABLE_CLASSES].sort(),sources.sort());
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.finance_annotation,'no_safe_terminal_state');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.import_staging,'no_safe_terminal_state');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.import_source_map,'lineage_requires_manual_review');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.relationship_history,'lineage_requires_manual_review');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('finance_annotation'),false,'finance annotations have no terminal lifecycle for a tenant retention proposal');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('import_staging'),false,'active and pending imports cannot be counted as cleanup candidates');
  assert.equal(RETENTION_POLICY_DRAFTABLE_CLASSES.includes('import_source_map'),false,'import lineage is retained for reversals and must not be proposed for generic purge');
  const relationshipHistoryMigration=readFileSync(new URL('../../../server/db/migrations/179_recoverable_relationship_history.sql',import.meta.url),'utf8');
  const configurationHistoryMigration=readFileSync(new URL('../../../server/db/migrations/180_ai_policy_history_restore.sql',import.meta.url),'utf8');
  for(const dataClass of RETENTION_DATA_CLASSES)assert.match(persistenceInventoryClassMigration,new RegExp(`'${dataClass}'`),`${dataClass} must be admitted by the final database CHECK`);
  for(const dataClass of ['agency_configuration','agency_membership','adjuster_license_record','claim_relationship_record','claim_workflow','communication_match','integration_inbox_event','integration_inbox_draft','finance_source_mirror','mitigation_partner_record','retention_policy_draft','ai_usage_ledger'])assert.ok(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[dataClass],`${dataClass} remains explicitly non-draftable until its lifecycle is reviewed`);
  assert.match(persistenceInventoryClassMigration,/CHECK \(data_class IN \([\s\S]*'retention_policy_draft'[\s\S]*\)\)/);
  assert.doesNotMatch(persistenceInventoryClassMigration,/DELETE\s+FROM/i);
  assert.match(app,/enum:RETENTION_POLICY_DRAFTABLE_CLASSES/,'API must reject creating drafts for platform-global classes');
  assert.match(app,/data_class=ANY\(\$2::text\[\]\)[\s\S]*?RETENTION_POLICY_DRAFTABLE_CLASSES,RETENTION_POLICY_DRAFTABLE_CLASSES\.length/,'tenant draft reads must exclude platform-global classes and use the current taxonomy size');
});

test('OIDC login transaction hashes are inventoried globally, outside tenant retention drafts',()=>{
  const oidcMigration=readFileSync(new URL('../../../server/db/migrations/038_oidc_login_transactions.sql',import.meta.url),'utf8');
  const retentionMigration=readFileSync(new URL('../../../server/db/migrations/172_oidc_login_transaction_retention_class.sql',import.meta.url),'utf8');
  const domain=readFileSync(new URL('../src/retention-policy.js',import.meta.url),'utf8');
  assert.match(domain,/RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[\s\S]*?oidc_login_transaction:/);
  assert.match(retentionMigration,/'oidc_login_transaction'/);
  assert.match(oidcMigration,/app_prune_auth_login_transactions\(retain_after timestamptz\)/);
  assert.match(oidcMigration,/retain_after > clock_timestamp\(\) - interval '10 minutes'/);
  assert.doesNotMatch(oidcMigration,/GRANT EXECUTE ON FUNCTION app_prune_auth_login_transactions/,'the prune function is not granted to the app role');
});

test('AI policy snapshots are tenant-scoped, append-only, recoverable, and excluded from generic purge',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/180_ai_policy_history_restore.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_ai_policy_history/);
  assert.match(migration,/agency_id uuid NOT NULL REFERENCES agencies\(id\) ON DELETE CASCADE/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT ON agency_ai_policy_history TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_ai_policy_history\s+TO\s+ocs_app/i);
  assert.match(migration,/BEFORE UPDATE OR DELETE ON agency_ai_policy_history/);
  assert.match(migration,/AI policy history is immutable/);
  assert.match(migration,/TG_OP='DELETE' AND pg_trigger_depth\(\)>1 THEN RETURN OLD/,'only the parent agency cascade can remove history');
  assert.match(migration,/'configuration_history'/);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.configuration_history,'lineage_requires_manual_review');
  assert.match(app,/app\.get\('\/v1\/agency\/ai-policy\/history'/);
  assert.match(app,/app\.post\('\/v1\/agency\/ai-policy\/history\/:version\/restore'/);
  assert.match(app,/restoredFromVersion:historyVersion,policy:await validateAgencyConfigurationReplay/);
});

test('claim document extraction drafts are inventoried but not eligible for generic purge',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/195_claim_document_extraction_retention_class.sql',import.meta.url),'utf8');
  const domain=readFileSync(new URL('../src/retention-policy.js',import.meta.url),'utf8');
  assert.match(migration,/'claim_document_extraction_draft'/);
  assert.match(domain,/claim_document_extraction_draft/);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.claim_document_extraction_draft,'lineage_requires_manual_review');
  assert.ok(!RETENTION_POLICY_DRAFTABLE_CLASSES.includes('claim_document_extraction_draft'));
});

test('email attachment policy history is tenant-scoped, append-only, recoverable, and remains disconnected',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/181_email_attachment_policy_history.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_email_attachment_policy_history/);
  assert.match(migration,/agency_id uuid NOT NULL REFERENCES agencies\(id\) ON DELETE CASCADE/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT ON agency_email_attachment_policy_history TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_email_attachment_policy_history\s+TO\s+ocs_app/i);
  assert.match(migration,/BEFORE UPDATE OR DELETE ON agency_email_attachment_policy_history/);
  assert.match(migration,/email attachment policy history is immutable/);
  assert.match(app,/app\.get\('\/v1\/agency\/email-attachment-policy\/history'/);
  assert.match(app,/app\.post\('\/v1\/agency\/email-attachment-policy\/history\/:version\/restore'/);
  assert.match(app,/externalServices:false/);
});

test('welcome template history is tenant-scoped, append-only, recoverable, and never sent',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/182_welcome_template_history_restore.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_portal_welcome_template_history/);
  assert.match(migration,/agency_id uuid NOT NULL REFERENCES agencies\(id\) ON DELETE CASCADE/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT ON agency_portal_welcome_template_history TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_portal_welcome_template_history\s+TO\s+ocs_app/i);
  assert.match(migration,/BEFORE UPDATE OR DELETE ON agency_portal_welcome_template_history/);
  assert.match(migration,/welcome template history is immutable/);
  assert.match(app,/app\.get\('\/v1\/agency\/welcome-template\/history'/);
  assert.match(app,/app\.post\('\/v1\/agency\/welcome-template\/history\/:version\/restore'/);
  assert.match(app,/agency\.welcome-template\.restore/);
  assert.match(app,/externalServices:false/);
});

test('access policy history snapshots every new tenant role version and restores only through the audited Admin route',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/183_access_policy_history_restore.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_access_policy_history/);
  assert.match(migration,/PRIMARY KEY \(agency_id,role,version\)/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT ON agency_access_policy_history TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_access_policy_history\s+TO\s+ocs_app/i);
  assert.match(migration,/BEFORE UPDATE OR DELETE ON agency_access_policy_history/);
  assert.match(migration,/NEW\.version>OLD\.version/,'history is added only when a policy version advances');
  assert.match(migration,/scope changes require a new version/,'direct scope writes cannot bypass the snapshot invariant');
  assert.match(migration,/access policy history is immutable/);
  assert.match(app,/app\.get\('\/v1\/agency\/access-policies\/:role\/history'/);
  assert.match(app,/app\.post\('\/v1\/agency\/access-policies\/:role\/history\/:version\/restore'/);
  assert.match(app,/restoredFromVersion:historyVersion,policy/);
  assert.match(app,/changedScopes\}\);/,'restoration reuses the minimized reviewed audit shape');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.configuration_history,'lineage_requires_manual_review');
});

test('role capability history is append-only, version-enforced, and excluded from generic retention deletion',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/184_role_capability_history_restore.sql',import.meta.url),'utf8');
  const minimization=readFileSync(new URL('../../../server/db/migrations/185_minimize_role_capability_restore_snapshots.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_role_capability_history/);
  assert.match(migration,/PRIMARY KEY \(agency_id,role,version\)/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/GRANT SELECT ON agency_role_capability_history TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_role_capability_history\s+TO\s+ocs_app/i);
  assert.match(migration,/capability changes require a new version/);
  assert.match(migration,/role capability history is immutable/);
  assert.match(app,/app\.get\('\/v1\/agency\/role-capabilities\/:role\/history'/);
  assert.match(app,/app\.post\('\/v1\/agency\/role-capabilities\/:role\/history\/:version\/restore'/);
  assert.match(app,/restoredFromVersion:historyVersion,policy/);
  assert.match(app,/agency\.role-capabilities\.restore\./);
  assert.match(minimization,/agency\.role-capabilities\.restore\.%/);
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.configuration_history,'lineage_requires_manual_review');
});

test('support-access policy history is tenant-scoped and retained outside generic purge',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/186_support_access_policy_history.sql',import.meta.url),'utf8');
  const minimization=readFileSync(new URL('../../../server/db/migrations/187_minimize_support_policy_restore_snapshots.sql',import.meta.url),'utf8');
  const audit=readFileSync(new URL('../../../server/db/migrations/188_support_access_policy_audit.sql',import.meta.url),'utf8');
  const app=readFileSync(new URL('../../../server/app.js',import.meta.url),'utf8');
  assert.match(migration,/CREATE TABLE agency_support_access_policy_history/);
  assert.match(migration,/PRIMARY KEY \(agency_id,version\)/);
  assert.match(migration,/FORCE ROW LEVEL SECURITY/);
  assert.match(migration,/USING \(agency_id=app_current_agency\(\)\) WITH CHECK \(agency_id=app_current_agency\(\)\)/);
  assert.match(migration,/GRANT SELECT ON agency_support_access_policy_history TO ocs_app/);
  assert.doesNotMatch(migration,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*agency_support_access_policy_history\s+TO\s+ocs_app/i);
  assert.match(migration,/support access policy changes require a new version/);
  assert.match(migration,/support access policy history is immutable/);
  assert.match(migration,/TG_OP='DELETE' AND pg_trigger_depth\(\)>1 THEN RETURN OLD/);
  assert.match(app,/app\.get\('\/v1\/agency\/support-access-policy\/history'/);
  assert.match(app,/app\.post\('\/v1\/agency\/support-access-policy\/history\/:version\/restore'/);
  assert.match(app,/agency\.support-access-policy\.restore/);
  assert.match(minimization,/agency\.support-access-policy\.restore/);
  assert.match(audit,/agency\.support_access_policy\.updated/);
  assert.match(audit,/ALTER FUNCTION ocs_audit_event_type_is_reviewed\(text\) RENAME TO ocs_audit_event_type_is_reviewed_before_support_access_policy/,'the new event composes the complete existing allowlist instead of replacing later event families');
  assert.equal(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS.configuration_history,'lineage_requires_manual_review');
});

test('claim and policyholder cascades have explicit import-reversal handling',()=>{
  const challengeMigration=readFileSync(new URL('../../../server/db/migrations/085_policyholder_portal_stepup.sql',import.meta.url),'utf8');
  const reversal=readFileSync(new URL('../../../server/import-reversal.js',import.meta.url),'utf8');
  assert.match(challengeMigration,/REFERENCES policyholders\(agency_id,id\) ON DELETE CASCADE/);
  assert.match(reversal,/policyholder_portal_stepup_challenges:\s*'cascade-with-imported-policyholder'/);
  assert.match(reversal,/policyholder_portal_identities:\s*'blocks'/);
  assert.match(reversal,/email_claim_matches:\s*'retained-with-claim-link-cleared'/);
  assert.match(reversal,/phone_claim_matches:\s*'blocks'/);
});

test('policy extraction cleanup cannot inherit an unapproved retention period',()=>{
  const purger=readFileSync(new URL('../../../server/db/purge-expired-policy-extraction-jobs.js',import.meta.url),'utf8');
  const worker=readFileSync(new URL('../../../server/db/policy-extraction-job-retention-worker.js',import.meta.url),'utf8');
  const qa=readFileSync(new URL('../../../server/db/qa-retention-workers.js',import.meta.url),'utf8');
  assert.doesNotMatch(purger,/90\s*\*\s*DAY_MS|retentionMs\s*=\s*\w+/,'purger must not define a product default');
  assert.match(purger,/retentionMs,\s*now = Date\.now\(\)/,'purge period must be a required input');
  assert.match(worker,/OCS_POLICY_JOB_RETENTION_MS/,'local worker requires an explicit configured period');
  assert.match(qa,/QA retention workers require an explicit OCS_POLICY_JOB_RETENTION_MS/,'QA retention opt-in cannot bypass period configuration');
});

test('portal session and step-up retention stays deferred until a policy-backed purge exists',()=>{
  const migration=readFileSync(new URL('../../../server/db/migrations/171_defer_portal_session_retention_until_policy.sql',import.meta.url),'utf8');
  const retentionCounts=readFileSync(new URL('../../../server/db/migrations/227_scoped_portal_retention_counts.sql',import.meta.url),'utf8');
  assert.match(migration,/CREATE OR REPLACE FUNCTION app_create_policyholder_portal_session/);
  assert.match(migration,/CREATE OR REPLACE FUNCTION app_create_policyholder_portal_stepup_challenge/);
  assert.doesNotMatch(migration,/\bDELETE\s+FROM\s+public\.policyholder_portal_(?:sessions|stepup_challenges)\b/i,'issuing a new token/challenge must not trigger an unapproved physical purge');
  assert.match(migration,/REVOKE ALL ON FUNCTION app_create_policyholder_portal_session/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION app_create_policyholder_portal_session.*TO ocs_app/s);
  assert.match(migration,/REVOKE ALL ON FUNCTION app_create_policyholder_portal_stepup_challenge/);
  assert.match(migration,/GRANT EXECUTE ON FUNCTION app_create_policyholder_portal_stepup_challenge.*TO ocs_app/s);
  for(const name of ['app_count_portal_session_retention','app_count_portal_stepup_retention']){
    assert.match(retentionCounts,new RegExp(`CREATE FUNCTION ${name}\\([^)]*timestamptz\\)[\\s\\S]*?SECURITY DEFINER`));
    assert.match(retentionCounts,new RegExp(`REVOKE ALL ON FUNCTION ${name}\\(timestamptz\\) FROM PUBLIC`));
    assert.match(retentionCounts,new RegExp(`GRANT EXECUTE ON FUNCTION ${name}\\(timestamptz\\) TO ocs_app`));
  }
  assert.match(retentionCounts,/agency_id=tenant_id/);
  assert.match(retentionCounts,/CASE WHEN revoked_at IS NOT NULL AND revoked_at<expires_at THEN revoked_at ELSE expires_at END/);
  assert.match(retentionCounts,/CASE WHEN consumed_at IS NOT NULL AND consumed_at<expires_at THEN consumed_at ELSE expires_at END/);
  assert.doesNotMatch(retentionCounts,/RETURNS TABLE|RETURNS SETOF|SELECT \*|DELETE\s+FROM/i,'aggregate helpers never return credential material or purge records');
});

test('retention eligibility requires an active, complete, matching policy and elapsed period', () => {
  const policy = { dataClass: 'document_blob', status: 'active', retentionDays: 30, legalBasis: 'approved-policy-reference' };
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'document_blob', policy, retentionStartedAt: '2026-01-01T00:00:00Z', now: '2026-01-30T23:59:59Z' }), {
    eligible: false,
    reason: 'retention_active',
    cutoffAt: '2026-01-31T00:00:00.000Z',
  });
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'document_blob', policy, retentionStartedAt: '2026-01-01T00:00:00Z', now: '2026-01-31T00:00:00Z' }), {
    eligible: true,
    reason: 'retention_elapsed',
    cutoffAt: '2026-01-31T00:00:00.000Z',
  });
});

test('retention eligibility fails closed for holds, mismatched classes, or incomplete policies', () => {
  const complete = { dataClass: 'policy_extraction_draft', status: 'active', retentionDays: 30, legalBasis: 'approved-policy-reference' };
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'policy_extraction_draft', policy: complete, retentionStartedAt: '2020-01-01T00:00:00Z', now: Date.now(), hasLegalHold: true }), { eligible: false, reason: 'legal_hold' });
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'document_blob', policy: complete, retentionStartedAt: '2020-01-01T00:00:00Z' }), { eligible: false, reason: 'policy_unconfigured' });
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'policy_extraction_draft', policy: { ...complete, legalBasis: '' }, retentionStartedAt: '2020-01-01T00:00:00Z' }), { eligible: false, reason: 'policy_incomplete' });
  assert.deepEqual(evaluateRetentionEligibility({ dataClass: 'policy_extraction_draft', policy: complete, retentionStartedAt: 'not-a-date' }), { eligible: false, reason: 'invalid_timestamp' });
  assert.throws(() => evaluateRetentionEligibility({ dataClass: 'invented_class', retentionStartedAt: '2020-01-01' }), /Unknown retention data class/);
});

test('retention eligibility fails closed when timestamp arithmetic exceeds the JavaScript date range', () => {
  const result = evaluateRetentionEligibility({
    dataClass: 'document_blob',
    policy: { dataClass: 'document_blob', status: 'active', retentionDays: 1, legalBasis: 'synthetic test schedule' },
    retentionStartedAt: 8_640_000_000_000_000,
    now: 0,
  });

  assert.deepEqual(result, { eligible: false, reason: 'invalid_timestamp' });
});

test('retention eligibility refuses unsupported data classes and requires the lifecycle start timestamp',()=>{
  assert.deepEqual(evaluateRetentionEligibility({
    dataClass:'claim_export',
    policy:{dataClass:'claim_export',status:'active',retentionDays:1,legalBasis:'Synthetic policy'},
    retentionStartedAt:'2020-01-01T00:00:00Z',
    now:'2026-01-01T00:00:00Z',
  }),{eligible:false,reason:'operational_ttl_managed'});
  assert.deepEqual(evaluateRetentionEligibility({
    dataClass:'document_blob',
    policy:{dataClass:'document_blob',status:'active',retentionDays:30,legalBasis:'Synthetic policy'},
    createdAt:'2020-01-01T00:00:00Z',
    now:'2026-01-01T00:00:00Z',
  }),{eligible:false,reason:'invalid_timestamp'},'creation time alone cannot make an archived document eligible');
});
