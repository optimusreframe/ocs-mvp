import{findUnexpectedAuditWriters}from'./production-audit-writer-scan.js';
import{mkdtempSync,mkdirSync,writeFileSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{pathToFileURL}from'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { AUDIT_CHANGE_MAX_COLLECTION_ITEMS, AUDIT_CHANGE_MAX_DEPTH, AUDIT_CHANGE_MAX_STRING_LENGTH, assertSafeAuditChanges, PROHIBITED_AUDIT_CHANGE_KEY_FRAGMENTS, PROHIBITED_AUDIT_CHANGE_KEYS, REVIEWED_AUDIT_EVENT_SHAPES, REVIEWED_AUDIT_EVENT_TYPES, serializeSafeAuditChanges } from '../audit-changes.js';

test('audit serialization uses the reviewed allowlist for maintenance and authorization denials', () => {
  assert.equal(serializeSafeAuditChanges('claim_export_job.purged', { status: 'purged' }), '{"status":"purged"}');
  assert.equal(serializeSafeAuditChanges('claim_export.expired', { claimCount: 2, status: 'expired' }), '{"claimCount":2,"status":"expired"}');
  assert.equal(serializeSafeAuditChanges('policy.extraction_job.purged', { status: 'purged' }), '{"status":"purged"}');
  assert.equal(serializeSafeAuditChanges('authorization.denied', { method: 'GET', route: '/v1/claims/:claimId', statusCode: 404 }), '{"method":"GET","route":"/v1/claims/:claimId","statusCode":404}');
  assert.throws(() => serializeSafeAuditChanges('claim_export.expired', { claimCount: 2, status: 'expired', customerName: 'Synthetic PII' }), /reviewed shape/);
  assert.throws(() => serializeSafeAuditChanges('policy.extraction_job.purged', { status: 'purged', sourceDocumentText: 'Synthetic content' }), /reviewed shape/);
  assert.throws(() => serializeSafeAuditChanges('authorization.denied', { method: 'GET', route: '/v1/claims/:claimId', statusCode: 404, query: 'secret' }), /reviewed shape/);
});

test('unclassified audit event types fail closed while reviewed shapes accept operational flags', () => {
  assertSafeAuditChanges('agency.created', { source: 'verified_staff_onboarding' });
  const changes = { status: 'approved', changedFields: ['email', 'policyNumber'], notePresent: true, sourcePresent: true };
  assert.throws(() => assertSafeAuditChanges('audit.guard_probe', changes), /no reviewed shape/);
  const reviewedChanges = { method: 'GET', route: '/v1/clients', statusCode: 403 };
  assert.equal(assertSafeAuditChanges('authorization.denied', reviewedChanges), reviewedChanges);
});

test('integration inbox draft rejection audit stores only the human decision state and version', () => {
  const changes = { source: 'human_review', status: 'rejected', version: 2 };
  assert.deepEqual(assertSafeAuditChanges('integration_inbox.draft.rejected', changes), changes);
  for (const invalid of [
    { ...changes, source: 'provider' },
    { ...changes, status: 'applied' },
    { ...changes, version: 1 },
    { ...changes, eventId: 'event-demo-1' },
    { ...changes, reason: 'free-form text' },
  ]) assert.throws(() => assertSafeAuditChanges('integration_inbox.draft.rejected', invalid));
});

test('email classification submit and apply audits stay minimized and versioned', () => {
  const submitted = { source: 'human_review', status: 'submitted_for_review', version: 2 };
  const applied = { source: 'human_review', status: 'applied', version: 3 };
  assert.deepEqual(assertSafeAuditChanges('integration_inbox.draft.submitted', submitted), submitted);
  assert.deepEqual(assertSafeAuditChanges('integration_inbox.draft.applied', applied), applied);
  for (const [eventType, invalid] of [
    ['integration_inbox.draft.submitted', { ...submitted, status: 'applied' }],
    ['integration_inbox.draft.submitted', { ...submitted, version: 1 }],
    ['integration_inbox.draft.applied', { ...applied, status: 'rejected' }],
    ['integration_inbox.draft.applied', { ...applied, version: 2 }],
    ['integration_inbox.draft.applied', { ...applied, sourceMessageId: 'email-demo-citizens-maria' }],
  ]) assert.throws(() => assertSafeAuditChanges(eventType, invalid));
});

test('Mitigation partner directory audit records only approved lifecycle fields', () => {
  assert.equal(assertSafeAuditChanges('agency.mitigation_partner.created', { status: 'active' }).status, 'active');
  assertSafeAuditChanges('agency.mitigation_partner.updated', {
    changedFields: ['displayName', 'status'], fromStatus: 'suspended', toStatus: 'active',
  });
  for (const changes of [
    { status: 'suspended' },
    { changedFields: ['displayName'], fromStatus: 'active', toStatus: 'archived', partnerName: 'Synthetic Partner' },
    { changedFields: ['unknown'], fromStatus: 'active', toStatus: 'suspended' },
    { changedFields: ['status', 'status'], fromStatus: 'active', toStatus: 'suspended' },
  ]) assert.throws(() => assertSafeAuditChanges(
    Object.hasOwn(changes, 'status') ? 'agency.mitigation_partner.created' : 'agency.mitigation_partner.updated', changes,
  ));
});

test('scheduled automation audit contains only minimized rule and timing metadata',()=>{
  const changes={actionIndex:0,delayMinutes:120,eventType:'claim.created',ruleId:'11111111-1111-4111-8111-111111111111',ruleVersion:3};
  assert.deepEqual(assertSafeAuditChanges('agency.automation_scheduled_action.created',changes),changes);
  for(const invalid of [
    {...changes,delayMinutes:0},{...changes,actionIndex:5},{...changes,eventType:'claim.deleted'},
    {...changes,ruleId:'not-a-uuid'},{...changes,ruleVersion:0},{...changes,title:'customer data'},
  ])assert.throws(()=>assertSafeAuditChanges('agency.automation_scheduled_action.created',invalid));
});

test('import checkpoint audit admits only minimized fixture lifecycle metadata',()=>{
  const created={action:'start',externalServices:false,pageCount:0,source:'ClaimWizard',status:'ready',version:1};
  assert.deepEqual(assertSafeAuditChanges('import_checkpoint.created',created),created);
  const restarted={action:'restart',externalServices:false,pageCount:0,source:'Google Sheets',status:'ready',version:6};
  assert.deepEqual(assertSafeAuditChanges('import_checkpoint.updated',restarted),restarted);
  for(const invalid of [
    {...restarted,externalServices:true},{...restarted,action:'send'},
    {...restarted,source:'Unknown provider'},{...restarted,status:'running'},
    {...restarted,version:0},{...restarted,pageCount:-1},
    {...restarted,cursor:'fixture-real-provider-cursor'},
  ])assert.throws(()=>assertSafeAuditChanges('import_checkpoint.updated',invalid));
});

test('provider import mapping audit records only count, source, and configuration version',()=>{
  const changes={mappingCount:1,source:'Airtable',version:2};
  assert.deepEqual(assertSafeAuditChanges('agency.provider_import_mappings.updated',changes),changes);
  for(const invalid of [
    {...changes,mappingCount:51},{...changes,source:'Unknown provider'},{...changes,version:0},
    {...changes,sourceField:'client_email'},
  ])assert.throws(()=>assertSafeAuditChanges('agency.provider_import_mappings.updated',invalid));
});

test('import page review audit records decisions and never field values',()=>{
  const created={action:'classify',externalServices:false,pendingFieldCount:2,resolvedFieldCount:0,source:'ClaimWizard',status:'pending_review',version:1};
  assert.deepEqual(assertSafeAuditChanges('import_sync_page_review.created',created),created);
  const resolved={action:'resolve',decision:'accept_source',externalServices:false,fieldKey:'loss_type',pendingFieldCount:0,resolvedFieldCount:2,source:'Google Sheets',status:'ready_to_advance',version:3};
  assert.deepEqual(assertSafeAuditChanges('import_sync_page_review.updated',resolved),resolved);
  const advanced={action:'advance',externalServices:false,pendingFieldCount:0,resolvedFieldCount:2,source:'Google Sheets',status:'advanced',version:4};
  assert.deepEqual(assertSafeAuditChanges('import_sync_page_review.updated',advanced),advanced);
  for(const [type,invalid] of [
    ['import_sync_page_review.created',{...created,action:'resolve'}], ['import_sync_page_review.created',{...created,source:'Unknown'}],
    ['import_sync_page_review.created',{...created,externalServices:true}], ['import_sync_page_review.created',{...created,baselineValue:'synthetic'}],
    ['import_sync_page_review.updated',{...resolved,status:'pending_review',value:'synthetic'}],
    ['import_sync_page_review.updated',{...resolved,decision:'private customer value'}],
    ['import_sync_page_review.updated',{...resolved,fieldKey:'private policy value'}],
    ['import_sync_page_review.updated',{...advanced,fieldKey:'loss_type'}],
  ]) assert.throws(()=>assertSafeAuditChanges(type,invalid));
  const migration=readFileSync(new URL('../db/migrations/297_import_sync_page_review_audit.sql',import.meta.url),'utf8');
  assert.match(migration,/p_event_type='import_sync_page_review\.created'[\s\S]*?p_event_type='import_sync_page_review\.updated'/);
  assert.match(migration,/p_changes->>'externalServices'='false'/);
  const decisionsMigration=readFileSync(new URL('../db/migrations/302_audit_import_page_review_decisions.sql',import.meta.url),'utf8');
  assert.match(decisionsMigration,/p_changes->>'fieldKey' IN \('loss_type','assignment_status'\)/);
  assert.match(decisionsMigration,/p_changes->>'decision' IN \('accept_source','keep_ocs'\)/);
});

test('audit metadata rejects personal, document, and external source values recursively', () => {
  for (const changes of [
    { email: 'synthetic@example.test' },
    { nested: { phone: '555-0100' } },
    { document: { sourceContentSha256: 'a'.repeat(64) } },
    { sourceMessageId: 'email-demo-1' },
    { financial: { bankAccountNumber: 'synthetic-only' } },
    { note: 'synthetic note' },
  ]) assert.throws(() => assertSafeAuditChanges('sample.event', changes), /prohibited content field/);
});

test('audit key filter rejects common sensitive-field aliases', () => {
  for (const key of ['emailAddress', 'primary_phone', 'clientName', 'mailingAddress', 'mortgageAccount', 'lenderName', 'loanAccountNumber']) {
    assert.throws(() => assertSafeAuditChanges('sample.event', { [key]: 'synthetic value' }), /prohibited content field/, key);
  }
});

test('audit metadata enforces structural and text bounds', () => {
  assert.throws(() => assertSafeAuditChanges('sample.event', { detail: 'x'.repeat(AUDIT_CHANGE_MAX_STRING_LENGTH + 1) }), /oversized text/);
  assert.throws(() => assertSafeAuditChanges('sample.event', { fields: Array(AUDIT_CHANGE_MAX_COLLECTION_ITEMS + 1).fill('x') }), /maximum collection size/);
  assert.throws(() => assertSafeAuditChanges('sample.event', Object.fromEntries(Array.from({ length: AUDIT_CHANGE_MAX_COLLECTION_ITEMS + 1 }, (_, index) => [`field${index}`, true]))), /maximum collection size/);
  let nested = 'leaf';
  for (let depth = 0; depth <= AUDIT_CHANGE_MAX_DEPTH; depth += 1) nested = { child: nested };
  assert.throws(() => assertSafeAuditChanges('sample.event', nested), /maximum nesting depth/);
});

test('agency branding audit stores only an allowlisted set of changed field names', () => {
  assert.deepEqual(assertSafeAuditChanges('agency.company_profile.updated', { changedFields: ['brandColor', 'licensedStates'] }), { changedFields: ['brandColor', 'licensedStates'] });
  assert.throws(() => assertSafeAuditChanges('agency.company_profile.updated', { changedFields: ['office@synthetic.example.invalid'] }), /only changed field names/);
  assert.throws(() => assertSafeAuditChanges('agency.company_profile.updated', { changedFields: ['contactEmail', 'contactEmail'] }), /only changed field names/);
  const migration = readFileSync(new URL('../db/migrations/193_agency_company_profile_audit.sql', import.meta.url), 'utf8');
  assert.match(migration, /agency\.company_profile\.updated/);
  assert.match(migration, /ocs_audit_agency_company_profile_shape_is_safe/);
  assert.match(migration, /ocs_audit_event_type_is_reviewed_before_agency_company_profile/);
});

test('customer portal visibility audit contains only distinct allowlisted preference names', () => {
  assert.deepEqual(assertSafeAuditChanges('agency.portal_visibility.updated',{changedFields:['documents','progress']}),{changedFields:['documents','progress']});
  assert.throws(()=>assertSafeAuditChanges('agency.portal_visibility.updated',{changedFields:['unknown']}),/Portal visibility audit/);
  assert.throws(()=>assertSafeAuditChanges('agency.portal_visibility.updated',{changedFields:['progress','progress']}),/Portal visibility audit/);
  assert.throws(()=>assertSafeAuditChanges('agency.portal_visibility.updated',{changedFields:['progress'],policy:{enabled:false}}),/reviewed shape/);
});

test('claim transition audit records whether a human reopening reason was supplied without storing its text', () => {
  assert.deepEqual(assertSafeAuditChanges('claim.transitioned', { fromPresent: true, toPresent: true, keyPresent: true, reasonPresent: true }), {
    fromPresent: true, toPresent: true, keyPresent: true, reasonPresent: true,
  });
  assert.deepEqual(assertSafeAuditChanges('claim.transitioned', { fromPresent: true, toPresent: true, keyPresent: true }), {
    fromPresent: true, toPresent: true, keyPresent: true,
  });
  assert.throws(() => assertSafeAuditChanges('claim.transitioned', { fromPresent: 'user@example.test', toPresent: true, keyPresent: true }), /presence flags only/);
  assert.throws(() => assertSafeAuditChanges('claim.transitioned', { from: 'private stage', to: 'review', key: 'advance' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('claim.transitioned', { from: 'closed', to: 'review', key: 'reopen', reason: 'Synthetic', campaign: 'demo' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('claim.transitioned', { from: 'closed', to: 'review', key: 'reopen', reason: 'Sensitive synthetic details' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('sample.updated', { reason: 'synthetic' }), /prohibited content field/);
});

test('PostgreSQL minimizes configurable claim creation and transition audit values', () => {
  const migration = readFileSync(new URL('../db/migrations/328_minimize_configurable_claim_audit_values.sql', import.meta.url), 'utf8');
  assert.match(migration, /p_event_type<>'claim\.transitioned'/);
  assert.match(migration, /ARRAY\['fromPresent','keyPresent','toPresent'\]::text\[\]/);
  assert.match(migration, /ARRAY\['fromPresent','keyPresent','reasonPresent','toPresent'\]::text\[\]/);
  assert.match(migration, /jsonb_typeof\(p_changes->'fromPresent'\)='boolean'/);
  assert.match(migration, /SET changes=jsonb_build_object\('fromPresent',true,'keyPresent',true,'toPresent',true\)/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION ocs_audit_claim_transition_shape_is_safe/);
  assert.match(migration, /ALTER FUNCTION ocs_audit_core_entity_shape_is_safe\(text,jsonb\)[\s\S]*?RENAME TO ocs_audit_core_entity_shape_is_safe_before_claim_stage_minimization/);
  assert.match(migration, /ARRAY\['stagePresent','workflowVersion'\]::text\[\]/);
  assert.match(migration, /SET changes=jsonb_build_object\('stagePresent',true,'workflowVersion',changes->'workflowVersion'\)/);
  assert.match(migration, /jsonb_typeof\(p_changes->'workflowVersion'\)='number'/);
  assert.match(migration, /p_changes->>'draftId'\) ~\* '\^\[0-9a-f\]/);
  assert.match(readFileSync(new URL('../db/migrations/112_minimize_claim_transition_reason.sql', import.meta.url), 'utf8'), /AND ocs_audit_claim_transition_shape_is_safe\(p_event_type,p_changes\)/);
});

test('approval audit events match the fields used by the human review lifecycle', () => {
  assertSafeAuditChanges('approval.draft.created', { actionType: 'email_draft', claimId: null });
  assertSafeAuditChanges('approval.draft.created', { actionType: 'email_draft', claimId: 'synthetic-claim', source: 'claim_created', externalDelivery: false });
  assertSafeAuditChanges('approval.draft.updated', { changedFields: ['title'], status: 'draft' });
  assertSafeAuditChanges('approval.pending_ai_proposal.revised', { changedFields: ['preview'], status: 'pending' });
  assertSafeAuditChanges('approval.submitted', { status: 'pending' });
  assertSafeAuditChanges('approval.approved', { status: 'approved', decisionNotePresent: true, classificationApplied: false });
  assertSafeAuditChanges('approval.rejected', { status: 'rejected', decisionNotePresent: false, classificationApplied: false });
  assertSafeAuditChanges('approval.cancelled', { previousStatus: 'pending', status: 'cancelled' });
  assertSafeAuditChanges('approval.claim_link_removed', { claimId: '123e4567-e89b-42d3-a456-426614174000', source: 'import_reversal', status: 'cancelled' });
  assert.throws(() => assertSafeAuditChanges('approval.claim_link_removed', { claimId: '123e4567-e89b-42d3-a456-426614174000', source: 'import_reversal', status: 'pending' }), /requires cancelled status/);
  assert.throws(() => assertSafeAuditChanges('approval.unknown', { decisionNote: 'synthetic text' }), /prohibited content field/);
  assert.throws(() => assertSafeAuditChanges('approval.approved', { status: 'approved', decisionNotePresent: true, classificationApplied: false, actorEmail: 'synthetic@example.test' }), /reviewed shape/);
  assertSafeAuditChanges('client.contact_challenge.created', { channel: 'email', mode: 'simulated', externalServices: false });
  assertSafeAuditChanges('client.contact_challenge.completed', { channel: 'sms', status: 'simulated', externalServices: false });
  assert.throws(() => assertSafeAuditChanges('client.contact_challenge.created', { channel: 'email', mode: 'simulated', externalServices: false, code: '123456' }), /reviewed shape/);

  const migration = readFileSync(new URL('../db/migrations/102_audit_approval_shapes.sql', import.meta.url), 'utf8');
  for (const eventType of ['approval.draft.created', 'approval.draft.updated', 'approval.pending_ai_proposal.revised', 'approval.submitted', 'approval.approved', 'approval.rejected', 'approval.cancelled']) {
    assert.ok(migration.includes(`WHEN '${eventType}' THEN`), `PostgreSQL shape is missing ${eventType}`);
  }
  assert.match(migration, /AND ocs_audit_approval_shape_is_safe\(p_event_type,p_changes\)/);
  const reversalMigration = readFileSync(new URL('../db/migrations/256_audit_cancelled_approval_link_removal.sql', import.meta.url), 'utf8');
  assert.match(reversalMigration, /approval\.claim_link_removed/);
  assert.match(reversalMigration, /p_changes->>'status'='cancelled'/);
  const sourceMigration = readFileSync(new URL('../db/migrations/257_audit_cancelled_approval_source.sql', import.meta.url), 'utf8');
  assert.match(sourceMigration, /approval\.claim_link_removed.*import_reversal/s);
});

test('approval edit audit events reject free-form field names and non-state status values', () => {
  for (const [eventType, validStatus, invalidStatus] of [
    ['approval.draft.updated', 'draft', 'pending'],
    ['approval.pending_ai_proposal.revised', 'pending', 'draft'],
  ]) {
    assert.deepEqual(assertSafeAuditChanges(eventType, { changedFields: ['title', 'preview'], status: validStatus }), {
      changedFields: ['title', 'preview'], status: validStatus,
    });
    assert.throws(() => assertSafeAuditChanges(eventType, { changedFields: ['candidateEmail'], status: 'draft' }), /reviewed fields/);
    assert.throws(() => assertSafeAuditChanges(eventType, { changedFields: ['title'], status: 'customer@example.invalid' }), /status is invalid/);
    assert.throws(() => assertSafeAuditChanges(eventType, { changedFields: ['title', 'title'], status: 'pending' }), /reviewed fields/);
    assert.throws(() => assertSafeAuditChanges(eventType, { changedFields: ['title'], status: invalidStatus }), /status is invalid/);
  }
  const migration = readFileSync(new URL('../db/migrations/310_minimize_approval_edit_audit_values.sql', import.meta.url), 'utf8');
  assert.match(migration, /approval\.draft\.updated','approval\.pending_ai_proposal\.revised/);
  assert.match(migration, /IN \('title','summary','preview','claimId'\)/);
  assert.match(migration, /p_event_type='approval\.draft\.updated'.*p_changes->>'status'<>'draft'/s);
  assert.match(migration, /p_event_type='approval\.pending_ai_proposal\.revised'.*p_changes->>'status'<>'pending'/s);
  assert.match(migration, /automation\.approval_draft\.created/);
  assert.match(migration, /approval\.claim_link_removed/);
});

test('document audit events retain only reviewed metadata and scanner reason codes', () => {
  const valid = [
    ['document.claim_linked', { claimId: 'synthetic-claim', draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['document.content_downloaded', { byteSize: 128, version: 2 }],
    ['document.content_integrity_failed', { version: 2 }],
    ['document.content_quarantined', { byteSize: 128, scanStatus: 'pending', status: 'quarantined' }],
    ['document.content_quarantined', { byteSize: 128, scanStatus: 'pending', status: 'quarantined', version: 2 }],
    ['document.metadata_registered', { status: 'metadata_only', visibility: 'internal' }],
    ['document.metadata_registered', { status: 'metadata_only', version: 1, visibility: 'internal' }],
    ['document.metadata_archived', { changedFields: ['status'], previousStatus: 'metadata_only', status: 'archived', visibility: 'internal' }],
    ['document.metadata_restored', { changedFields: ['status'], previousStatus: 'archived', status: 'metadata_only', visibility: 'internal' }],
    ['document.metadata_updated', { changedFields: ['fileName'], previousStatus: 'metadata_only', status: 'metadata_only', visibility: 'internal' }],
    ['document.metadata_updated', { changedFields: ['fileName'], previousStatus: 'metadata_only', status: 'metadata_only', version: 2, visibility: 'internal' }],
    ['document.policy_linked', { draftId: 'synthetic-draft', policyId: 'synthetic-policy', source: 'approved_policy_extraction' }],
    ['document.property_linked', { draftId: 'synthetic-draft', propertyId: 'synthetic-property', source: 'approved_policy_extraction' }],
    ['document.published', { policyholderId: 'synthetic-policyholder', visibility: 'customer', visibilityRevision: 2 }],
    ['document.published', { policyholderId: 'synthetic-policyholder', version: 2, visibility: 'customer', visibilityRevision: 2 }],
    ['document.publication_revoked', { policyholderId: null, visibility: 'internal', visibilityRevision: 3 }],
    ['document.template_artifact.generated', { byteSize: 128, claimVersion: 3, pageCount: 1, scanStatus: 'pending', templateDraftId: 'synthetic-template', templateVersion: 2 }],
    ['document.template_artifact.generated', { byteSize: 128, claimVersion: 3, pageCount: 1, scanStatus: 'pending', templateDraftId: 'synthetic-template', templateVersion: 2, version: 1 }],
    ['document.scan_clean', { attempt: 1 }],
    ['document.scan_clean', { attempt: 1, version: 3 }],
    ['document.scan_rejected', { attempt: 1, reason: 'malware_detected' }],
    ['document.scan_rejected', { attempt: 1, reason: 'malware_detected', version: 3 }],
    ['document.scan_unavailable', { attempt: 1, reason: 'scanner_unavailable', retryAfterSeconds: 30 }],
    ['document.scan_unavailable', { attempt: 1, reason: 'scanner_unavailable', retryAfterSeconds: 30, version: 2 }],
    ['policy.document.content_downloaded', { byteSize: 128, version: 2 }],
    ['policy.document.content_quarantined', { byteSize: 128, scanStatus: 'pending', status: 'quarantined' }],
    ['policy.document.content_quarantined', { byteSize: 128, scanStatus: 'pending', status: 'quarantined', version: 2 }],
    ['policy.document.metadata_registered', { scanStatus: 'not_uploaded', status: 'metadata_only' }],
    ['policy.document.metadata_registered', { scanStatus: 'not_uploaded', status: 'metadata_only', version: 1 }],
    ['policy.document.metadata_archived', { changedFields: ['status'], scanStatus: 'not_uploaded', status: 'archived', visibility: 'internal' }],
    ['policy.document.metadata_restored', { changedFields: ['status'], scanStatus: 'not_uploaded', status: 'metadata_only', visibility: 'internal' }],
    ['policy.document.metadata_updated', { changedFields: ['fileName'], scanStatus: 'not_uploaded', status: 'metadata_only', visibility: 'internal' }],
  ];
  for (const [eventType, changes] of valid) {
    try {
      assert.equal(assertSafeAuditChanges(eventType, changes), changes, `${eventType} ${JSON.stringify(changes)}`);
    } catch (error) {
      throw new Error(`${eventType} ${JSON.stringify(changes)}: ${error.message}`);
    }
  }
  assert.throws(() => assertSafeAuditChanges('document.scan_rejected', { attempt: 1, reason: 'infected file details' }), /prohibited content field/);
  assert.throws(() => assertSafeAuditChanges('document.content_downloaded', { byteSize: 128, version: 2, fileName: 'synthetic.pdf' }), /reviewed shape/);

  const migration = readFileSync(new URL('../db/migrations/103_audit_document_shapes.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid) assert.ok(migration.includes(`WHEN '${eventType}' THEN`), `PostgreSQL shape is missing ${eventType}`);
  assert.match(migration, /AND ocs_audit_document_shape_is_safe\(p_event_type,p_changes\)/);
});

test('agency access and membership audit events match their reviewed operational fields', () => {
  const valid = [
    ['agency.access-policy.updated', { changedScopes: ['claimScope', 'mortgageVisibility'], role: 'adjuster' }],
    ['agency.membership.updated', { fromRole: 'assistant', fromStatus: 'active', toRole: 'adjuster', toStatus: 'active' }],
    ['agency.role_capabilities.updated', { addedCapabilities: ['claims.read'], removedCapabilities: ['clients.write'], role: 'assistant' }],
  ];
  for (const [eventType, changes] of valid) assert.equal(assertSafeAuditChanges(eventType, changes), changes, eventType);
  assert.throws(() => assertSafeAuditChanges('agency.membership.updated', { fromRole: 'assistant', fromStatus: 'active', toRole: 'adjuster', toStatus: 'active', userEmail: 'synthetic@example.test' }), /reviewed shape/);

  const migration = readFileSync(new URL('../db/migrations/104_audit_access_policy_shapes.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid) assert.ok(migration.includes(`WHEN '${eventType}' THEN`), `PostgreSQL shape is missing ${eventType}`);
  assert.match(migration, /AND ocs_audit_access_policy_shape_is_safe\(p_event_type,p_changes\)/);
});

test('staff invitation draft audit events omit recipient details and use the SQL-reviewed shapes', () => {
  const valid = [
    ['agency.invitation_draft.created', { expiresAt: '2026-11-14T12:00:00.000Z', role: 'adjuster', status: 'draft' }],
    ['agency.invitation_draft.updated', { expiresAtChanged: false, fromRole: 'assistant', recipientChanged: true, toRole: 'adjuster' }],
    ['agency.invitation_draft.cancelled', { fromStatus: 'draft', toStatus: 'cancelled' }],
  ];
  for (const [eventType, changes] of valid) assert.equal(assertSafeAuditChanges(eventType, changes), changes, eventType);
  assert.throws(() => assertSafeAuditChanges('agency.invitation_draft.created', { email: 'demo@example.invalid', expiresAt: '2026-11-14T12:00:00.000Z', role: 'adjuster', status: 'draft' }), /prohibited content field|reviewed shape/);
  const migration = readFileSync(new URL('../db/migrations/336_agency_invitation_drafts.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid) assert.ok(migration.includes(`'${eventType}'`), `SQL registry is missing ${eventType}`);
  assert.match(migration, /ocs_audit_changes_are_safe_before_invitation_drafts/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.ocs_guard_audit_event_changes/);
});

test('adjuster license audit events retain lifecycle metadata without license numbers', () => {
  const valid = [
    ['agency.adjuster_license.created', { expiresAt: '2027-10-25', membershipId: 'synthetic-membership', region: 'FL', status: 'active', validFrom: '2026-10-26' }],
    ['agency.adjuster_license.updated', { changedFields: ['expiresAt', 'status'], fromStatus: 'active', toStatus: 'suspended' }],
    ['agency.adjuster_license.revoked', { previousStatus: 'suspended', region: 'FL', status: 'revoked' }],
    ['agency.adjuster_license.restored', { region: 'FL', restoredFromVersion: 1 }],
  ];
  for (const [eventType, changes] of valid) assert.equal(assertSafeAuditChanges(eventType, changes), changes, eventType);
  assert.throws(() => assertSafeAuditChanges('agency.adjuster_license.created', { expiresAt: '2027-10-25', licenseNumber: 'synthetic', membershipId: 'synthetic-membership', region: 'FL', status: 'active', validFrom: '2026-10-26' }), /prohibited content field|reviewed shape/);

  const migration = readFileSync(new URL('../db/migrations/178_adjuster_license_management.sql', import.meta.url), 'utf8');
  const restoreMigration = readFileSync(new URL('../db/migrations/190_adjuster_license_restore_audit.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid) assert.ok(`${migration}\n${restoreMigration}`.includes(`'${eventType}'`), `SQL audit registry is missing ${eventType}`);
  assert.match(migration, /ocs_audit_adjuster_license_shape_is_safe/);
  assert.match(restoreMigration,/ocs_audit_adjuster_license_shape_is_safe_before_restore/);
});

test('agency configuration and custom-field audit events retain only reviewed operational metadata', () => {
  const valid = [
    ['agency.time_zone.updated', { from: 'America/New_York', to: 'America/Chicago' }],
    ['agency.welcome_template.updated', { version: 2 }],
    ['agency.email_attachment_policy.updated', { allowedExtensions: ['.pdf'], allowedMediaTypes: ['application/pdf'], categoryCount: 6, enabled: false, maxAttachmentBytes: 5242880 }],
    ['agency.ai_policy.updated', { changedFields: ['enabled'], executionEnabled: false, providerConnected: false }],
    ['agency.custom_field.created', { entityType: 'client', fieldType: 'select' }],
    ['agency.custom_field.updated', { changedFields: ['required'], entityType: 'claim' }],
    ['agency.custom_field.updated', { backfillId: 'synthetic-backfill', changedFields: ['required'] }],
    ['agency.custom_field.updated', { backfillId: 'synthetic-backfill', changedFields: ['required'], entityType: 'claim' }],
    ['agency.custom_field.archived', { changedFields: ['status'], entityType: 'client' }],
    ['agency.custom_field.backfill.created', { entityType: 'claim', fieldId: 'synthetic-field', itemCount: 2, setRequired: false }],
    ['agency.custom_field.backfill.submitted', { status: 'pending' }],
    ['agency.custom_field.backfill.rejected', { itemCount: 2 }],
    ['agency.custom_field.backfill.applied', { itemCount: 2, setRequired: true }],
    ['agency.custom_field.backfill.cancelled', { previousStatus: 'draft' }],
    ['client.custom_fields.backfilled', { backfillId: 'synthetic-backfill', fieldId: 'synthetic-field' }],
    ['claim.custom_fields.backfilled', { backfillId: 'synthetic-backfill', fieldId: 'synthetic-field' }],
  ];
  for (const [eventType, changes] of valid) assert.equal(assertSafeAuditChanges(eventType, changes), changes, eventType);
  for (const [eventType, changes] of [
    ['agency.welcome_template.updated', { version: 2, subject: 'Synthetic template text' }],
    ['agency.email_attachment_policy.updated', { allowedExtensions: ['.pdf'], allowedMediaTypes: ['application/pdf'], categoryCount: 6, enabled: false, maxAttachmentBytes: 1024, attachmentName: 'synthetic.pdf' }],
    ['agency.custom_field.created', { entityType: 'client', fieldType: 'text', label: 'Synthetic field label' }],
    ['client.custom_fields.backfilled', { backfillId: 'synthetic-backfill', fieldId: 'synthetic-field', fieldKey: 'synthetic_private_key' }],
  ]) assert.throws(() => assertSafeAuditChanges(eventType, changes), /reviewed shape/, eventType);

  const migration = readFileSync(new URL('../db/migrations/105_audit_configuration_custom_field_shapes.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid) assert.ok(migration.includes(`'${eventType}'`), `PostgreSQL shape is missing ${eventType}`);
  assert.match(migration, /AND ocs_audit_configuration_custom_field_shape_is_safe\(p_event_type,p_changes\)/);
});

test('retention policy draft audit events carry only data class, version, and changed field names', () => {
  assertSafeAuditChanges('agency.retention_policy_draft.created',{dataClass:'document_blob',version:1});
  assertSafeAuditChanges('agency.retention_policy_draft.updated',{changedFields:['retentionDays','legalBasis'],dataClass:'document_blob',version:2});
  assert.throws(()=>assertSafeAuditChanges('agency.retention_policy_draft.updated',{changedFields:['legalBasis'],dataClass:'document_blob',version:2,legalBasis:'sensitive details'}),/reviewed shape/);
  const migration=readFileSync(new URL('../db/migrations/122_agency_retention_policy_drafts.sql',import.meta.url),'utf8');
  assert.match(migration,/AND ocs_audit_retention_policy_shape_is_safe\(p_event_type,p_changes\)/);
  assert.match(migration,/REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed\(text\) FROM PUBLIC/);
});

test('workflow, automation, and document-template events exclude names and content from audit metadata', () => {
  const valid = [
    ['agency.workflow_draft.created', { stageCount: 3, transitionCount: 2 }],
    ['agency.workflow_draft.updated', { changedFields: ['stages'] }],
    ['agency.workflow_draft.archived', { changedFields: ['status'] }],
    ['agency.workflow_draft.published', { stageCount: 3, transitionCount: 2, workflowVersion: 2 }],
    ['agency.workflow.reversion_published', { restoredFromVersion: 1, workflowVersion: 3 }],
    ['agency.document_template_draft.created', { contentLength: 120, documentType: 'welcome_letter', mappingCount: 2 }],
    ['agency.document_template_draft.updated', { changedFields: ['content'], contentLength: 121, mappingCount: 2 }],
    ['agency.document_template_draft.archived', { changedFields: ['status'], contentLength: 121, mappingCount: 2 }],
    ['agency.document_template_draft.previewed', { mappingCount: 2, missingValueCount: 0, status: 'draft', version: 1 }],
    ['agency.document_template_draft.demo_pdf_generated', { mappingCount: 2, missingValueCount: 0, pageCount: 1, syntheticOnly: true, version: 1 }],
    ['agency.automation_rule.created', { actionCount: 1, trigger: 'claim.created' }],
    ['agency.automation_rule.updated', { changedFields: ['actions'] }],
    ['agency.automation_rule.archived', { changedFields: ['status'] }],
  ];
  for (const [eventType, changes] of valid) assert.equal(assertSafeAuditChanges(eventType, changes), changes, eventType);
  assert.throws(() => assertSafeAuditChanges('agency.workflow_draft.created', { stageCount: 3, transitionCount: 2, name: 'Synthetic workflow' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('agency.document_template_draft.created', { contentLength: 120, documentType: 'welcome_letter', mappingCount: 2, content: 'Synthetic template body' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('agency.automation_rule.created', { actionCount: 1, trigger: 'claim.created', ruleName: 'Synthetic rule' }), /reviewed shape/);

  const migration = readFileSync(new URL('../db/migrations/106_audit_workflow_automation_template_shapes.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid.filter(([eventType]) => !['agency.workflow_draft.published','agency.workflow.reversion_published'].includes(eventType))) assert.ok(migration.includes(`'${eventType}'`), `PostgreSQL shape is missing ${eventType}`);
  const publicationMigration = readFileSync(new URL('../db/migrations/114_audit_workflow_publication.sql', import.meta.url), 'utf8');
  assert.ok(publicationMigration.includes("'agency.workflow_draft.published'"));
  const reversionMigration = readFileSync(new URL('../db/migrations/116_audit_workflow_reversion.sql', import.meta.url), 'utf8');
  assert.ok(reversionMigration.includes("'agency.workflow.reversion_published'"));
  assert.throws(() => assertSafeAuditChanges('agency.workflow.reversion_published', { restoredFromVersion: 1, workflowVersion: 3, workflowName: 'Synthetic name' }), /reviewed shape/);
  assert.match(migration, /AND ocs_audit_workflow_automation_template_shape_is_safe\(p_event_type,p_changes\)/);
});

test('client, claim, policy, property, mortgage, task, and calendar events use exact operational shapes', () => {
  const valid = [
    ['client.created', {}],
    ['client.updated', { changedFields: ['displayName'] }],
    ['client.updated', { changedFields: ['displayName'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['client.deleted', { mode: 'soft-delete' }],
    ['client.restored', { previousStatus: 'deleted', status: 'active' }],
    ['client.imported', { importBatchId: 'synthetic-batch', source: 'ClaimWizard' }],
    ['client.custom_fields.updated', { changedFieldCount: 1 }],
    ['claim.created', { stagePresent: true, workflowVersion: 1 }],
    ['claim.created', { draftId: '11111111-1111-4111-8111-111111111111', source: 'approved_policy_extraction', stagePresent: true, workflowVersion: 1 }],
    ['claim.assigned', { assigneeMembershipId: 'synthetic-membership', initialAssignment: true }],
    ['claim.assigned', { assigneeMembershipId: 'synthetic-membership' }],
    ['claim.updated', { changedFields: ['lossType'] }],
    ['claim.updated', { changedFields: ['lossType'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['claim.updated', { changedFields: ['lossType'], draftId: 'synthetic-draft', source: 'approved_claim_document_extraction' }],
    ['claim_document.extraction_draft.applied', { appliedFields: ['claim.lossType'], version: 5 }],
    ['claim.imported', { importBatchId: 'synthetic-batch', matchedExistingClient: true, source: 'ClaimWizard' }],
    ['claim.custom_fields.updated', { changedFieldCount: 1 }],
    ['claim_note.created', { changedFields: ['body'], visibility: 'internal' }],
    ['policy.created', {}],
    ['policy.created', { changedFields: ['carrierName'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['policy.updated', { changedFields: ['carrierName'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['policy.updated', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['policy.archived', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['policy.extraction_draft.updated', { candidateFields: ['policy.carrierName', 'claim.lossDate'] }],
    ['policy.extraction_draft.created', { candidateFields: ['policy.carrierName'], documentId: 'synthetic-document', sourceMethod: 'manual_entry' }],
    ['policy.extraction_draft.created', { sourceMethod: 'automated', status: 'pending_review' }],
    ['policy.extraction_draft.submitted', { status: 'pending_review', version: 2 }],
    ['policy.extraction_draft.approved', { acceptedFields: ['policy.carrierName'], reviewNotePresent: false, status: 'approved', version: 3 }],
    ['policy.extraction_draft.rejected', { acceptedFields: [], reviewNotePresent: true, status: 'rejected', version: 3 }],
    ['policy.extraction_draft.applied', { acceptedFields: ['policy.carrierName'], status: 'applied', version: 4 }],
    ['policyholder.created', { changedFields: ['displayName'], status: 'active' }],
    ['policyholder.deleted', { previousStatus: 'active', status: 'deleted' }],
    ['policyholder.updated', { changedFields: ['role'], previousStatus: 'active', status: 'active' }],
    ['policyholder.archived', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['policyholder.restored', { changedFields: ['status'], previousStatus: 'archived', status: 'active' }],
    ['property.created', {}],
    ['property.created', { changedFields: ['address'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['property.updated', { changedFields: ['address'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['property.updated', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['property.archived', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['property_mortgage.created', { changedFields: ['lenderName'] }],
    ['property_mortgage.created', { changedFields: ['lenderName'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['property_mortgage.updated', { changedFields: ['lenderName'], draftId: 'synthetic-draft', source: 'approved_policy_extraction' }],
    ['property_mortgage.updated', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['property_mortgage.archived', { changedFields: ['status'], previousStatus: 'active', status: 'archived' }],
    ['task.created', { checklistRequired: true }],
    ['task.updated', { changedFields: ['status'], checklistRequired: false, previousStatus: 'open', status: 'in_progress' }],
    ['task.checklist_item_created', { checklistItemId: 'synthetic-checklist-item', isRequired: true }],
    ['task.checklist_item_updated', { changedFields: ['isCompleted'], checklistItemId: 'synthetic-checklist-item', isCompleted: true, status: 'done' }],
    ['calendar_event.created', { claimId: 'synthetic-claim', eventType: 'inspection' }],
    ['calendar_event.updated', { changedFields: ['startsAt'], status: 'scheduled' }],
    ['calendar_event.cancelled', { changedFields: ['status'], status: 'cancelled' }],
    ['calendar_event.cancelled', { previousStatus: 'scheduled', status: 'cancelled' }],
  ];
  for (const [eventType, changes] of valid) {
    try {
      assert.equal(assertSafeAuditChanges(eventType, changes), changes, `${eventType} ${JSON.stringify(changes)}`);
    } catch (error) {
      throw new Error(`${eventType} ${JSON.stringify(changes)}: ${error.message}`);
    }
  }
  assert.throws(() => assertSafeAuditChanges('client.custom_fields.updated', { changedFields: ['synthetic_private_field'] }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('claim.custom_fields.updated', { changedFieldCount: 51 }), /change count is invalid/);
  assert.throws(() => assertSafeAuditChanges('claim.custom_fields.updated', { changedFieldCount: 1.5 }), /change count is invalid/);
  assert.throws(() => assertSafeAuditChanges('client.imported', { importBatchId: 'synthetic-batch', source: 'customer@example.test' }), /source value is not allowlisted/);
  assert.throws(() => assertSafeAuditChanges('document.claim_linked', { claimId: 'synthetic-claim', draftId: 'synthetic-draft', source: 'unreviewed_source' }), /source value is not allowlisted/);
  assert.throws(() => assertSafeAuditChanges('policy.extraction_draft.created', { sourceMethod: 'external provider', status: 'pending_review' }), /source method is not allowlisted/);
  assert.throws(() => assertSafeAuditChanges('client.updated', { changedFields: ['displayName'], email: 'synthetic@example.test' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('claim.created', { stage: 'Private customer stage', workflowVersion: 1 }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('claim.created', { stagePresent: false, workflowVersion: 1 }), /valid stage presence/);
  assert.throws(() => assertSafeAuditChanges('claim.created', { stagePresent: true, workflowVersion: 0 }), /valid stage presence/);
  assert.throws(() => assertSafeAuditChanges('claim.created', { stagePresent: true, workflowVersion: 1, draftId: 'synthetic-draft', source: 'approved_policy_extraction' }), /valid stage presence/);

  const migration = readFileSync(new URL('../db/migrations/107_audit_core_entity_shapes.sql', import.meta.url), 'utf8');
  const claimDocumentApplyMigration = readFileSync(new URL('../db/migrations/308_claim_document_extraction_apply.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid) {
    const source = eventType.startsWith('claim_document.extraction_draft.') ? claimDocumentApplyMigration : migration;
    assert.ok(source.includes(`'${eventType}'`), `PostgreSQL shape is missing ${eventType}`);
  }
  assert.match(migration, /AND ocs_audit_core_entity_shape_is_safe\(p_event_type,p_changes\)/);
});

test('custom-field audit migration replaces dynamic keys with bounded counts', () => {
  const migration = readFileSync(new URL('../db/migrations/231_minimize_custom_field_audit_keys.sql', import.meta.url), 'utf8');
  assert.match(migration, /changedFieldCount/);
  assert.match(migration, /BETWEEN 0 AND 50/);
  assert.match(migration, /jsonb_array_length\(changes->'changedFields'\)/);
  assert.match(migration, /Could not minimize all custom-field audit keys/);
  assert.match(migration, /REVOKE ALL ON FUNCTION ocs_audit_core_entity_shape_is_safe\(text,jsonb\) FROM PUBLIC/);
});

test('audit source and source-method values are closed catalogs in JavaScript and PostgreSQL', () => {
  const migration = readFileSync(new URL('../db/migrations/232_allowlist_audit_source_values.sql', import.meta.url), 'utf8');
  assert.match(migration, /ocs_audit_source_values_are_safe\(p_event_type,p_changes\)/);
  assert.match(migration, /verified_staff_onboarding/);
  assert.match(migration, /approved_policy_extraction/);
  assert.match(migration, /ClaimWizard','Airtable','Google Sheets/);
  assert.match(migration, /approved_classification/);
  assert.match(migration, /manual_entry','automated/);
  const simulationMigration=readFileSync(new URL('../db/migrations/346_policy_extraction_demo_simulation.sql',import.meta.url),'utf8');
  assert.match(simulationMigration,/manual_entry','automated','demo_simulation/);
  assert.match(simulationMigration,/ALTER FUNCTION public\.ocs_audit_source_values_are_safe\(text,jsonb\)[\s\S]*?RENAME TO ocs_audit_source_values_safe_before_policy_demo_simulation/);
  assert.match(simulationMigration,/ocs_audit_source_values_safe_before_policy_demo_simulation\(p_event_type,p_changes-'sourceMethod'\)/,
    'adding demo provenance must preserve the existing event-specific source allowlist');
  assert.match(simulationMigration,/ocs_audit_source_values_safe_before_policy_demo_simulation\(p_event_type,p_changes\)/,
    'source events without extraction provenance must continue through the existing validator');
  assert.match(migration, /Existing audit source values require manual review/);
  assert.doesNotThrow(() => assertSafeAuditChanges('policy.extraction_draft.created', { documentId: 'synthetic-document', sourceMethod: 'demo_simulation', candidateFields: ['client.displayName'] }));
  assert.throws(() => assertSafeAuditChanges('agency.created', { source: 'unreviewed' }), /source value is not allowlisted/);
  assert.throws(() => assertSafeAuditChanges('import_batch.created', { itemCount: 1, source: 'user supplied text', sourceRecordCount: 1 }), /source value is not allowlisted/);
});

test('import, finance, communications, portal, and Mitigation events retain only operational metadata', () => {
  const valid = [
    ['import_batch.created', { itemCount: 2, source: 'ClaimWizard', sourceRecordCount: 2 }],
    ['import_batch.submitted', { itemCount: 2 }],
    ['import_batch.cancelled', { previousStatus: 'pending' }],
    ['import_batch.applied', { itemCount: 2, source: 'ClaimWizard' }],
    ['import_batch.rejected', { itemCount: 2, source: 'ClaimWizard' }],
    ['import_batch.reversed', { itemCount: 2, reasonPresent: true, source: 'ClaimWizard', sourceRecordCount: 2 }],
    ['finance.annotation.created', { claimLinked: true, notePresent: true, sourceVersion: 3, status: 'matched' }],
    ['finance.annotation.updated', { claimLinked: false, notePresent: false, sourceVersion: 4, status: 'unmatched' }],
    ['finance.annotation.deleted', { sourceVersion: 4 }],
    ['ai_usage.reconciliation.reviewed', { decision: 'provider_charge_observed', hasObservedCost: true, previousDecision: null, version: 1 }],
    ['email_match.associated', { hasClaimAssociation: true, sourcePresent: true }],
    ['email_match.associated', { hasClaimAssociation: true, source: 'approved_classification', sourcePresent: true }],
    ['email_match.cleared', { hasClaimAssociation: false, sourcePresent: true }],
    ['phone_match.associated', { hasClaimAssociation: true, sourcePresent: true }],
    ['phone_match.cleared', { hasClaimAssociation: false, sourcePresent: true }],
    ['policy.extraction_job.queued', { status: 'queued' }],
    ['policy.extraction_job.cancelled', { status: 'cancelled' }],
    ['policy.extraction_job.purged', { status: 'purged' }],
    ['claim_export_job.purged', { status: 'purged' }],
    ['portal_request.created', { category: 'document_request', claimId: 'synthetic-claim' }],
    ['portal_request.updated', { fromStatus: 'pending', responsePresent: true, toStatus: 'completed' }],
    ['portal.document.downloaded', { byteSize: 128, version: 2 }],
    ['portal.document.content_integrity_failed', { version: 2 }],
    ['mitigation_request.created', { category: 'inspection', claimId: 'synthetic-claim' }],
    ['mitigation_request.updated', { fromStatus: 'pending', responsePresent: false, toStatus: 'accepted' }],
    ['mitigation_share.created', { claimId: 'synthetic-claim', expiresAt: '2026-12-01T00:00:00.000Z', partnerId: 'synthetic-partner', sharedSections: ['work_orders'] }],
    ['mitigation_share.activated', { claimId: 'synthetic-claim', expiresAt: '2026-12-01T00:00:00.000Z', partnerId: 'synthetic-partner', sharedSections: ['work_orders'] }],
    ['mitigation_share.updated', { claimId: 'synthetic-claim', expiresAt: '2026-12-01T00:00:00.000Z', fromStatus: 'active', partnerId: 'synthetic-partner', sharedSections: ['work_orders'], toStatus: 'active' }],
    ['mitigation_share.revoked', { claimId: 'synthetic-claim', expiresAt: '2026-12-01T00:00:00.000Z', fromStatus: 'active', partnerId: 'synthetic-partner', sharedSections: ['work_orders'], toStatus: 'revoked' }],
  ];
  for (const [eventType, changes] of valid) assert.equal(assertSafeAuditChanges(eventType, changes), changes, eventType);
  assert.throws(() => assertSafeAuditChanges('finance.annotation.created', { claimLinked: true, notePresent: true, sourceVersion: 3, status: 'matched', note: 'Synthetic free text' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('portal_request.created', { category: 'document_request', claimId: 'synthetic-claim', clientEmail: 'synthetic@example.test' }), /reviewed shape/);
  assert.throws(() => assertSafeAuditChanges('mitigation_share.created', { claimId: 'synthetic-claim', expiresAt: '2026-12-01T00:00:00.000Z', partnerId: 'synthetic-partner', sharedSections: ['work_orders'], clientName: 'Synthetic Client' }), /reviewed shape/);

  const migration = readFileSync(new URL('../db/migrations/108_audit_import_finance_portal_communications_shapes.sql', import.meta.url), 'utf8');
  const reconciliationMigration=readFileSync(new URL('../db/migrations/246_ai_usage_reconciliation_reviews.sql', import.meta.url), 'utf8');
  const policyJobRetentionMigration=readFileSync(new URL('../db/migrations/268_policy_extraction_job_retention_audit.sql', import.meta.url), 'utf8');
  const claimExportJobRetentionMigration=readFileSync(new URL('../db/migrations/269_claim_export_job_retention_audit.sql', import.meta.url), 'utf8');
  for (const [eventType] of valid.filter(([eventType]) => eventType !== 'portal.document.content_integrity_failed')) {
    const source=eventType==='ai_usage.reconciliation.reviewed'?reconciliationMigration:eventType==='policy.extraction_job.purged'?policyJobRetentionMigration:eventType==='claim_export_job.purged'?claimExportJobRetentionMigration:migration;
    assert.ok(source.includes(`'${eventType}'`), `PostgreSQL shape is missing ${eventType}`);
  }
  assert.match(migration, /AND ocs_audit_import_finance_portal_communications_shape_is_safe\(p_event_type,p_changes\)/);
  const portalIntegrityMigration = readFileSync(new URL('../db/migrations/110_audit_portal_integrity_failure_shape.sql', import.meta.url), 'utf8');
  assert.ok(portalIntegrityMigration.includes("'portal.document.content_integrity_failed'"));
  assert.match(portalIntegrityMigration, /AND ocs_audit_portal_integrity_failure_shape_is_safe\(p_event_type,p_changes\)/);
});

test('dynamic API event branches and domain-produced audit events all have reviewed shapes', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const migrationDir = new URL('../db/migrations/', import.meta.url);
  const migrationSql = readdirSync(migrationDir).filter((name) => name.endsWith('.sql'))
    .map((name) => readFileSync(new URL(name, migrationDir), 'utf8')).join('\n');
  const dynamicApiEvents = [
    'agency.custom_field.updated','agency.custom_field.archived',
    'claim_note.updated','claim_note.archived','claim_note.restored',
    'document.metadata_updated','document.metadata_archived','document.metadata_restored',
    'policy.document.metadata_updated','policy.document.metadata_archived','policy.document.metadata_restored',
    'mitigation_share.created','mitigation_share.activated','mitigation_share.updated','mitigation_share.revoked',
    'policyholder.updated','policyholder.archived','policyholder.restored',
    'property.updated','property.archived','policy.updated','policy.archived',
    'property_mortgage.updated','property_mortgage.archived','calendar_event.updated','calendar_event.cancelled',
    'email_match.associated','email_match.cleared','phone_match.associated','phone_match.cleared',
    'approval.draft.updated','approval.pending_ai_proposal.revised',
  ];
  const domainProducedEvents = [
    ['claims.js', ['claim.created','claim.assigned','claim.transitioned']],
    ['documents.js', ['document.published','document.publication_revoked']],
    ['policy-extraction.js', [
      'policy.extraction_draft.created','policy.extraction_draft.submitted','policy.extraction_draft.approved',
      'policy.extraction_draft.rejected','policy.extraction_draft.applied',
    ]],
  ];
  const source = (file) => readFileSync(new URL(`../../packages/ocs-domain/src/${file}`, import.meta.url), 'utf8');
  const reviewed = new Set(REVIEWED_AUDIT_EVENT_TYPES);
  for (const eventType of ['claim_note.updated','claim_note.archived','claim_note.restored']) {
    assertSafeAuditChanges(eventType, { changedFields: ['status'], previousStatus: 'active', status: eventType.endsWith('.archived') ? 'archived' : 'active' });
    assert.throws(() => assertSafeAuditChanges(eventType, { changedFields: ['status'], previousStatus: 'active', status: 'active', body: 'synthetic note text' }), /reviewed shape/);
  }
  for (const eventType of dynamicApiEvents) {
    assert.ok(app.includes(eventType), `dynamic API branch does not identify ${eventType}`);
    assert.ok(reviewed.has(eventType), `dynamic API event ${eventType} has no JavaScript shape`);
    assert.ok(migrationSql.includes(`'${eventType}'`), `PostgreSQL migrations do not constrain ${eventType}`);
  }
  for (const [eventType, sourceFragment] of [
    ['approval.approved', 'approval.${status}'],
    ['approval.rejected', 'approval.${status}'],
    ['policyholder.updated', 'policyholder.archived'],
    ['policyholder.archived', 'policyholder.archived'],
    ['property_mortgage.updated', 'property_mortgage.archived'],
    ['import_batch.applied', "'import_batch.'+status"],
    ['import_batch.rejected', "'import_batch.'+status"],
  ]) {
    assert.ok(app.includes(sourceFragment), `dynamic API branch does not identify ${eventType}`);
    assert.ok(reviewed.has(eventType), `dynamic API event ${eventType} has no JavaScript shape`);
    assert.ok(migrationSql.includes(`'${eventType}'`), `PostgreSQL migrations do not constrain ${eventType}`);
  }
  for (const [file, eventTypes] of domainProducedEvents) {
    const content = source(file);
    for (const eventType of eventTypes) {
      assert.ok(content.includes(eventType), `${file} does not declare ${eventType}`);
      assert.ok(reviewed.has(eventType), `domain event ${eventType} has no JavaScript shape`);
      assert.ok(migrationSql.includes(`'${eventType}'`), `PostgreSQL migrations do not constrain domain event ${eventType}`);
    }
  }
  const dynamicNoteShape = readFileSync(new URL('../db/migrations/109_audit_claim_note_dynamic_shapes.sql', import.meta.url), 'utf8');
  assert.match(dynamicNoteShape, /AND ocs_audit_claim_note_dynamic_shape_is_safe\(p_event_type,p_changes\)/);
});

test('API and PostgreSQL audit guards use the same prohibited field keys', () => {
  const migration = readFileSync(new URL('../db/migrations/096_audit_changes_guard.sql', import.meta.url), 'utf8');
  const block = migration.match(/IF normalized_key IN \(([\s\S]*?)\) THEN RETURN false;/)?.[1];
  assert.ok(block, 'database guard exposes its blocked key set');
  const databaseKeys = [...block.matchAll(/'([a-z0-9]+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(databaseKeys, [...PROHIBITED_AUDIT_CHANGE_KEYS].sort());
});

test('API and PostgreSQL audit guards reject the same sensitive-field aliases', () => {
  const migration = readFileSync(new URL('../db/migrations/098_audit_sensitive_key_aliases.sql', import.meta.url), 'utf8');
  const block = migration.match(/normalized_key LIKE ANY\s*\(ARRAY\[([\s\S]*?)\]::text\[\]\)/)?.[1];
  assert.ok(block, 'database guard exposes its sensitive-key fragments');
  const databaseFragments = [...block.matchAll(/'%([a-z0-9]+)%'/g)].map((match) => match[1]).sort();
  assert.deepEqual(databaseFragments, [...PROHIBITED_AUDIT_CHANGE_KEY_FRAGMENTS].sort());
});

test('API and PostgreSQL audit guards share structural and text bounds', () => {
  const migration = readFileSync(new URL('../db/migrations/099_audit_metadata_bounds.sql', import.meta.url), 'utf8');
  assert.match(migration, new RegExp(`p_depth>${AUDIT_CHANGE_MAX_DEPTH}\\b`));
  assert.match(migration, new RegExp(`jsonb_array_length\\(p_value\\)>${AUDIT_CHANGE_MAX_COLLECTION_ITEMS}\\b`));
  assert.match(migration, new RegExp(`object_key_count>${AUDIT_CHANGE_MAX_COLLECTION_ITEMS}\\b`));
  assert.match(migration, new RegExp(`char_length\\(p_value #>> '\\{\\}'\\)>${AUDIT_CHANGE_MAX_STRING_LENGTH}\\b`));
});

test('every SQL migration that writes audit events is inventoried and its event types have a shape contract', () => {
  const migrationsUrl = new URL('../db/migrations/', import.meta.url);
  const migrations = readdirSync(migrationsUrl).filter((name) => name.endsWith('.sql'));
  const directWriters = migrations.filter((name) => /INSERT\s+INTO\s+(?:public\.)?audit_events/i.test(readFileSync(new URL(name, migrationsUrl), 'utf8'))).sort();
  assert.deepEqual(directWriters, [
    '077_first_agency_provisioning.sql',
    '082_scanner_sealed_transition.sql',
    '093_policy_extraction_worker_lease.sql',
    '095_policy_extraction_job_finish.sql',
    '156_claim_export_job_api_transitions.sql',
    '157_claim_export_worker_lease.sql',
    '158_claim_export_job_finish.sql',
    '199_local_contact_verification_challenges.sql',
    '230_document_history_version_markers.sql',
    '279_automation_schedule_worker.sql',
    '282_canonical_claim_export_finish_id_comparison.sql',
    '356_task_automation_scheduled_sources.sql',
    '358_task_assigned_automation_event.sql',
    '359_task_due_date_automation_event.sql',
    '361_delayed_claim_task_approval_provenance.sql',
    '401_document_template_source_assets.sql',
    '402_template_source_scan_jobs.sql',
    '403_template_source_profile_inventory.sql',
    '405_template_source_bindings.sql',
    '409_template_source_creation_fences.sql',
    '410_template_binding_admission_budget.sql',
    '438_document_family_review_http.sql',
    '439_document_family_review_command_fences.sql',
    '441_document_metadata_policy_approval.sql',
    '442_document_family_durable_consent.sql',
    '443_document_family_consent_command_fences.sql',
    '446_document_family_consumable_reservations.sql',
    '447_document_family_object_journal.sql',
    '449_document_family_receipt_completion.sql',
    '453_document_family_worker_checkpoints.sql',
    '463_agency_logo_private_intake.sql',
    '464_agency_logo_scan_attestation.sql',
    '465_agency_logo_publication_commands.sql',
  ], 'new SQL audit writers require an explicit source and shape review');

  const shapes = readFileSync(new URL('100_audit_sql_writer_event_shapes.sql', migrationsUrl), 'utf8');
  const coveredEventTypes = new Set([...shapes.matchAll(/WHEN\s+'([^']+)'\s+THEN\s+RETURN/g)].map((match) => match[1]));
  for (const eventType of [
    'agency.created',
    'document.scan_clean', 'document.scan_rejected', 'document.scan_unavailable',
    'policy.extraction_job.leased', 'policy.extraction_job.lease_reclaimed', 'policy.extraction_job.failed',
    'policy.extraction_draft.created', 'policy.extraction_job.succeeded', 'policy.extraction_job.retry_scheduled',
  ]) assert.ok(coveredEventTypes.has(eventType), `missing exact SQL audit shape for ${eventType}`);

  const latestShapes = readFileSync(new URL('105_audit_configuration_custom_field_shapes.sql', migrationsUrl), 'utf8');
  for (const eventType of [
    'agency.time_zone.updated','agency.welcome_template.updated','agency.email_attachment_policy.updated','agency.ai_policy.updated',
    'agency.custom_field.created','agency.custom_field.updated','agency.custom_field.archived',
    'agency.custom_field.backfill.created','agency.custom_field.backfill.submitted','agency.custom_field.backfill.rejected',
    'agency.custom_field.backfill.applied','agency.custom_field.backfill.cancelled',
    'client.custom_fields.backfilled','claim.custom_fields.backfilled',
  ]) assert.ok(latestShapes.includes(`'${eventType}'`), `missing reviewed configuration/custom-field event shape for ${eventType}`);

  const workflowShapes = readFileSync(new URL('106_audit_workflow_automation_template_shapes.sql', migrationsUrl), 'utf8');
  for (const eventType of [
    'agency.workflow_draft.created','agency.workflow_draft.updated','agency.workflow_draft.archived',
    'agency.document_template_draft.created','agency.document_template_draft.updated','agency.document_template_draft.archived',
    'agency.document_template_draft.previewed','agency.document_template_draft.demo_pdf_generated',
    'agency.automation_rule.created','agency.automation_rule.updated','agency.automation_rule.archived',
  ]) assert.ok(workflowShapes.includes(`'${eventType}'`), `missing reviewed workflow/template event shape for ${eventType}`);
  const automationApprovalShapes=readFileSync(new URL('255_audit_task_status_automation_drafts.sql',migrationsUrl),'utf8');
  assert.ok(automationApprovalShapes.includes("'automation.approval_draft.created'"),'scheduled SQL worker draft insertion uses the minimized automation approval event shape');
  assert.ok(readFileSync(new URL('114_audit_workflow_publication.sql', migrationsUrl), 'utf8').includes("'agency.workflow_draft.published'"));

  const coreShapes = readFileSync(new URL('107_audit_core_entity_shapes.sql', migrationsUrl), 'utf8');
  for (const eventType of [
    'client.created','client.updated','client.deleted','client.restored','client.imported','client.custom_fields.updated',
    'claim.created','claim.assigned','claim.updated','claim.imported','claim.custom_fields.updated','claim_note.created',
    'policy.created','policy.updated','policy.archived','policy.extraction_draft.created','policy.extraction_draft.updated','policy.extraction_draft.submitted','policy.extraction_draft.approved','policy.extraction_draft.rejected','policy.extraction_draft.applied',
    'policyholder.created','policyholder.deleted','policyholder.updated','policyholder.archived','policyholder.restored',
    'property.created','property.updated','property.archived','property_mortgage.created','property_mortgage.updated','property_mortgage.archived',
    'task.created','task.updated','task.checklist_item_created','task.checklist_item_updated',
    'calendar_event.created','calendar_event.updated','calendar_event.cancelled',
  ]) assert.ok(coreShapes.includes(`'${eventType}'`), `missing reviewed core-entity event shape for ${eventType}`);

  const integrationShapes = readFileSync(new URL('108_audit_import_finance_portal_communications_shapes.sql', migrationsUrl), 'utf8')
    + readFileSync(new URL('268_policy_extraction_job_retention_audit.sql', migrationsUrl), 'utf8');
  for (const eventType of [
    'import_batch.created','import_batch.submitted','import_batch.cancelled','import_batch.applied','import_batch.rejected','import_batch.reversed',
    'finance.annotation.created','finance.annotation.updated','finance.annotation.deleted',
    'email_match.associated','email_match.cleared','phone_match.associated','phone_match.cleared',
    'policy.extraction_job.queued','policy.extraction_job.cancelled','policy.extraction_job.purged',
    'portal_request.created','portal_request.updated','portal.document.downloaded',
    'mitigation_request.created','mitigation_request.updated','mitigation_share.created','mitigation_share.activated','mitigation_share.updated','mitigation_share.revoked',
  ]) assert.ok(integrationShapes.includes(`'${eventType}'`), `missing reviewed import/finance/portal event shape for ${eventType}`);
  const claimExportJobShapes = readFileSync(new URL('155_claim_export_job_audit.sql', migrationsUrl), 'utf8');
  const claimExportWorkerShapes = readFileSync(new URL('157_claim_export_worker_lease.sql', migrationsUrl), 'utf8');
  const claimExportFinishShapes = readFileSync(new URL('158_claim_export_job_finish.sql', migrationsUrl), 'utf8');
  const claimExportJobRetentionShapes=readFileSync(new URL('269_claim_export_job_retention_audit.sql',migrationsUrl),'utf8');
  for (const eventType of ['claim_export_job.queued','claim_export_job.cancelled','claim_export_job.leased','claim_export_job.lease_reclaimed','claim_export_job.failed','claim_export_job.retry_scheduled','claim_export_job.succeeded','claim_export_job.purged']) {
    assert.ok(`${claimExportJobShapes}\n${claimExportWorkerShapes}\n${claimExportFinishShapes}\n${claimExportJobRetentionShapes}`.includes(`'${eventType}'`), `missing reviewed claim export job audit shape for ${eventType}`);
  }
  const contactChallengeShapes=readFileSync(new URL('200_contact_challenge_audit_shapes.sql',migrationsUrl),'utf8');
  for(const eventType of ['client.contact_challenge.created','client.contact_challenge.completed'])assert.ok(contactChallengeShapes.includes(`'${eventType}'`),`missing reviewed contact challenge audit shape for ${eventType}`);
});

test('all production audit table mutations stay inside the inventoried API and SQL writer sinks', () => {
  const serverUrl = new URL('../', import.meta.url);
  const mutations = new Map();
  const writePattern = /\b(?:INSERT\s+INTO|MERGE\s+INTO|UPDATE(?:\s+ONLY)?|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|COPY)\s+(?:public\.)?audit_events\b/gi;

  function visit(directoryUrl, prefix = '') {
    for (const entry of readdirSync(directoryUrl, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name === 'test' || entry.name === 'node_modules') continue;
        visit(new URL(`${entry.name}/`, directoryUrl), prefix ? `${prefix}/${entry.name}` : entry.name);
        continue;
      }
      if (/\.test\.(?:c|m)?js$/i.test(entry.name)) continue;
      if (!/\.(?:c|m)?js$|\.sql$/i.test(entry.name)) continue;
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const source = readFileSync(new URL(entry.name, directoryUrl), 'utf8');
      const count = [...source.matchAll(writePattern)].length;
      if (count) mutations.set(relativePath, count);
    }
  }

  visit(serverUrl);
  assert.deepEqual(Object.fromEntries([...mutations].sort(([a], [b]) => a.localeCompare(b))), {
    'db/backup-automation-rule-intent-fixture.js': 1, // reviewed synthetic restore fence, fixed empty audit metadata
    'db/backup-backfill-intent-fixture.js': 1, // synthetic restore seed, fixed empty command fence audit
    'db/backup-custom-field-intent-fixture.js': 1, // synthetic restore seed, fixed empty cancellation audit
    'app.js': 3, // audited success, failure, and authorization-denial sinks
    'db/migrations/077_first_agency_provisioning.sql': 1,
    'db/migrations/082_scanner_sealed_transition.sql': 1,
    'db/migrations/093_policy_extraction_worker_lease.sql': 2,
    'db/migrations/095_policy_extraction_job_finish.sql': 2,
    'exports/purge-expired-claim-exports.js': 1, // tenant-scoped export expiry records a minimized system-worker transition
    'db/purge-expired-policy-extraction-jobs.js': 1, // terminal policy job cleanup records a minimized system-worker transition
    'exports/purge-expired-claim-export-jobs.js': 1, // terminal claim export job cleanup records a minimized system-worker transition
    'db/migrations/156_claim_export_job_api_transitions.sql': 1,
    'db/migrations/157_claim_export_worker_lease.sql': 2,
    'db/migrations/158_claim_export_job_finish.sql': 2,
    'db/migrations/282_canonical_claim_export_finish_id_comparison.sql': 2, // preserves the approved minimized success/failure audit sinks while correcting source-ID comparison
    'db/migrations/199_local_contact_verification_challenges.sql': 2,
    'db/migrations/112_minimize_claim_transition_reason.sql': 1, // one-time minimization of legacy free-text transition events
    'db/migrations/230_document_history_version_markers.sql': 1, // scanner completion records its resulting document version
    'db/migrations/231_minimize_custom_field_audit_keys.sql': 1, // one-time removal of tenant-defined custom-field keys from audit metadata
    'db/migrations/279_automation_schedule_worker.sql': 1, // only the lease-fenced transition creates a minimized local approval-draft event
    'db/migrations/465_agency_logo_publication_commands.sql': 2, // applied logo pointer transition and actor-owned future fence, empty metadata only
    'db/migrations/464_agency_logo_scan_attestation.sql': 2, // exact-byte scan completion and final exhausted lease, empty metadata only
    'db/migrations/463_agency_logo_private_intake.sql': 2, // immutable private logo intake and actor-owned future fence; empty audit metadata only
    'db/migrations/401_document_template_source_assets.sql': 1,
    'db/migrations/402_template_source_scan_jobs.sql': 2,
    'db/migrations/403_template_source_profile_inventory.sql': 2,
    'db/migrations/405_template_source_bindings.sql': 2,
    'db/migrations/409_template_source_creation_fences.sql': 1,
    'db/migrations/441_document_metadata_policy_approval.sql': 1, // one independent policy snapshot audit
    'db/migrations/442_document_family_durable_consent.sql': 1, // one minimized trigger shared by three immutable fact tables
    'db/migrations/453_document_family_worker_checkpoints.sql': 1, // private immutable scan checkpoint audit
    'db/migrations/449_document_family_receipt_completion.sql': 1, // minimized known-object coverage completion audit
    'db/migrations/447_document_family_object_journal.sql': 1, // append-only object journal shares a minimized audit sink
    'db/migrations/446_document_family_consumable_reservations.sql': 1, // append-only reservation/events share one minimized audit sink
    'db/migrations/443_document_family_consent_command_fences.sql': 1, // one spent identity cancellation audit
    'db/migrations/439_document_family_review_command_fences.sql': 1, // immutable cancellation fact audit
    'db/migrations/438_document_family_review_http.sql': 1, // immutable human fact AFTER INSERT, empty reviewed changes and persisted actor identity
    'db/migrations/410_template_binding_admission_budget.sql': 2,
    'db/migrations/361_delayed_claim_task_approval_provenance.sql': 1, // prospective Claim Task source, same minimal audit metadata
    'db/migrations/359_task_due_date_automation_event.sql': 1, // due-date Claim scheduler retains the minimal reviewed creation shape
    'db/migrations/358_task_assigned_automation_event.sql': 1, // replaced Claim scheduler sink retains minimal automation.approval_draft.created metadata
    'db/migrations/356_task_automation_scheduled_sources.sql': 1, // fenced Task-parent branch reuses the reviewed minimal automation.approval_draft.created shape
    'db/migrations/328_minimize_configurable_claim_audit_values.sql': 2, // migration-owner rewrites minimize legacy claim creation and transition audit values
  }, 'new audit-table mutation paths require an explicit writer inventory and shape review');
});

test('production sources outside server cannot mutate audit_events outside the reviewed writer boundary',()=>{
 const unexpected=findUnexpectedAuditWriters(new URL('../../',import.meta.url));
 assert.deepEqual(unexpected,[],'audit_events writes belong in the reviewed server API/migration inventory; new executable sinks require explicit review');
});
test('audit writer source scan excludes generated release caches while still detecting unreviewed canonical source sinks',t=>{
 const root=mkdtempSync(join(tmpdir(),'ocs-audit-source-scan-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 for(const name of ['src','custom','.local-release/ocs-synthetic'])mkdirSync(join(root,name),{recursive:true});
 writeFileSync(join(root,'src/sink.js'),'const query = "DELETE FROM audit_events";');
 writeFileSync(join(root,'custom/worker.sql'),'INSERT INTO public.audit_events VALUES (1);');
 writeFileSync(join(root,'.local-release/ocs-synthetic/snapshot.js'),'const query = "TRUNCATE TABLE audit_events";');
 const repositoryUrl=pathToFileURL(root+'/');
 assert.deepEqual(findUnexpectedAuditWriters(repositoryUrl),[{path:'custom/worker.sql',count:1},{path:'src/sink.js',count:1}]);
 rmSync(join(root,'.local-release'),{recursive:true});
 assert.deepEqual(findUnexpectedAuditWriters(repositoryUrl),[{path:'custom/worker.sql',count:1},{path:'src/sink.js',count:1}]);
 rmSync(join(root,'src/sink.js'));rmSync(join(root,'custom/worker.sql'));assert.deepEqual(findUnexpectedAuditWriters(repositoryUrl),[]);
});

test('direct JavaScript maintenance writers have reviewed shapes enforced by PostgreSQL', () => {
  const serverUrl = new URL('../', import.meta.url);
  const expected = new Map([
    ['db/backup-automation-rule-intent-fixture.js', {eventType:'agency.automation_rule.command_fenced',migration:'456_automation_rule_write_intents.sql',shape:/p_event_type='agency\.automation_rule\.command_fenced'[\s\S]*?p_changes='\{\}'::jsonb/}],
    ['db/backup-backfill-intent-fixture.js', {eventType:'agency.custom_field.backfill.command_fenced',migration:'455_custom_field_backfill_write_intents.sql',shape:/p_event_type='agency\.custom_field\.backfill\.command_fenced'[\s\S]*?p_changes='\{\}'::jsonb/}],
    ['db/backup-custom-field-intent-fixture.js', {eventType:'agency.custom_field.write_intent_cancelled',migration:'454_custom_field_definition_write_intents.sql',shape:/p_event_type='agency\.custom_field\.write_intent_cancelled'[\s\S]*?p_changes='\{\}'::jsonb/}],
    ['db/purge-expired-policy-extraction-jobs.js', {
      eventType: 'policy.extraction_job.purged', migration: '268_policy_extraction_job_retention_audit.sql',
      shape: /p_event_type='policy\.extraction_job\.purged'[\s\S]*?array_agg\(object_key ORDER BY object_key\)[\s\S]*?ARRAY\['status'\]::text\[\][\s\S]*?p_changes->>'status'='purged'/,
    }],
    ['exports/purge-expired-claim-export-jobs.js', {
      eventType: 'claim_export_job.purged', migration: '269_claim_export_job_retention_audit.sql',
      shape: /p_event_type='claim_export_job\.purged'[\s\S]*?array_agg\(object_key ORDER BY object_key\)[\s\S]*?ARRAY\['status'\]::text\[\][\s\S]*?p_changes->>'status'='purged'/,
    }],
    ['exports/purge-expired-claim-exports.js', {
      eventType: 'claim_export.expired', migration: '230_document_history_version_markers.sql',
      shape: /WHEN 'claim_export\.expired' THEN RETURN actual_keys=ARRAY\['claimCount','status'\]::text\[\];/,
    }],
  ]);
  const found = new Map();
  function visit(directoryUrl, prefix = '') {
    for (const entry of readdirSync(directoryUrl, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name === 'test' || entry.name === 'node_modules') continue;
        visit(new URL(`${entry.name}/`, directoryUrl), prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (/\.(?:c|m)?js$/i.test(entry.name) && !/\.test\.(?:c|m)?js$/i.test(entry.name)) {
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        const source = readFileSync(new URL(entry.name, directoryUrl), 'utf8');
        if (!/INSERT\s+INTO\s+(?:public\.)?audit_events/i.test(source)) continue;
        if (relativePath === 'app.js') continue; // app.js uses the shared assertSafeAuditChanges sink.
        const eventType = source.match(/INSERT\s+INTO\s+(?:public\.)?audit_events[\s\S]*?VALUES\s*\([\s\S]*?'([a-z][a-z0-9_.]+)'/i)?.[1];
        found.set(relativePath, eventType);
      }
    }
  }
  visit(serverUrl);
  assert.deepEqual(found, new Map([...expected].map(([path, contract]) => [path, contract.eventType])), 'new direct JavaScript audit writers require an explicit reviewed contract');

  const migrationsUrl = new URL('../db/migrations/', import.meta.url);
  const migrationSql = readdirSync(migrationsUrl).filter((name) => name.endsWith('.sql'))
    .map((name) => readFileSync(new URL(name, migrationsUrl), 'utf8')).join('\n');
  for (const [writer, contract] of expected) {
    assert.ok(REVIEWED_AUDIT_EVENT_TYPES.includes(contract.eventType), `${writer} emits an unreviewed JavaScript event shape`);
    const migration = readFileSync(new URL(`../db/migrations/${contract.migration}`, import.meta.url), 'utf8');
    assert.ok(migrationSql.includes(`'${contract.eventType}'`), `PostgreSQL has no database-side shape contract for ${contract.eventType}`);
    assert.match(migration, contract.shape, `PostgreSQL does not enforce the exact minimized shape for ${contract.eventType}`);
  }
});

test('audit readers stay inventoried and expose only minimized activity projections', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const routePattern = /\bapp\.(?:get|post|put|patch|delete)\s*\(\s*(['"])(\/[^'"]+)\1/g;
  const routes = [...app.matchAll(routePattern)];
  const expected = new Map([
    ['/v1/dashboard/summary', { permission: "lockCurrentAgencyCapability(db,actor,'activity.read')", projection: /const activityItems=\(await db\.query\(`SELECT e\.id,CASE WHEN e\.object_type IN \('task','document','calendar_event','claim_note','portal_request'\) THEN jsonb_build_object\('kind',e\.object_type,'id',e\.object_id\) ELSE NULL END AS "sourceReference",e\.event_type AS "eventType",e\.object_type AS "objectType",e\.result,c\.id AS "claimId"[\s\S]*?FROM audit_events e/ }],
    ['/v1/clients/:clientId/activity', { permission: "requirePermission(request,reply,'activity.read')", projection: /const select=`SELECT e\.id,e\.event_type AS "eventType",e\.object_type AS "objectType",e\.object_id AS "objectId",e\.result,c\.id AS "claimId"[\s\S]*?AS "occurredAt"`/ }],
    ['/v1/claims/:claimId/activity', { permission: "requirePermission(request,reply,'activity.read')", projection: /SELECT e\.id,e\.event_type AS "eventType",e\.object_type AS "objectType",e\.object_id AS "objectId",e\.result[\s\S]*?AS "occurredAt"/ }],
    ['/v1/tasks/:taskId/activity', { permission: "requirePermission(request,reply,'activity.read')", projection: /SELECT e\.id,e\.event_type AS "eventType",'task'::text AS "objectType",e\.object_id AS "objectId",e\.result[\s\S]*?AS "occurredAt" FROM audit_events e/ }],
    ['/v1/activity', { permission: "requirePermission(request,reply,'audit.read_all')", projection: /SELECT id,event_type AS "eventType",object_type AS "objectType",object_id AS "objectId",result,to_char\(occurred_at[\s\S]*?AS "occurredAt" FROM audit_events/ }],
  ]);
  const observed = [];
  for (let index = 0; index < routes.length; index += 1) {
    const [, , path] = routes[index];
    if (!expected.has(path)) continue;
    const end = routes[index + 1]?.index ?? app.length;
    const block = app.slice(routes[index].index, end);
    if (!block.includes('audit_events')) continue;
    observed.push(path);
    const contract = expected.get(path);
    assert.ok(block.includes(contract.permission), `${path} keeps its dedicated activity permission`);
    assert.match(block, contract.projection, `${path} keeps its reviewed projection`);
    assert.doesNotMatch(block, /\bSELECT\s+(?:e\.)?\*\b/i, `${path} must not use a wildcard projection`);
    assert.doesNotMatch(block, /\be\.changes(?!\s*->)|\be\.(?:actor_id|request_id)\b|\be\.(?:actor_id|request_id)\s+AS\b/i, `${path} must not return raw audit payload or actor/request identifiers`);
  }
  assert.deepEqual(observed.sort(), [...expected.keys()].sort(), 'every current audit reader is explicitly reviewed');
  const claimRoute = app.slice(app.indexOf("app.get('/v1/claims/:claimId/activity'"), app.indexOf("app.get('/v1/claims/:claimId/relationship-history'"));
  assert.equal([...claimRoute.matchAll(/SELECT e\.id,e\.event_type AS "eventType"/g)].length, 2, 'both claim scope branches retain their minimized projection');
});

test('every literal API audit event has an exact shape in JavaScript and PostgreSQL', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const migrationsUrl = new URL('../db/migrations/', import.meta.url);
  const migrations = readdirSync(migrationsUrl).filter((name) => name.endsWith('.sql'));
  const migrationSql = migrations.map((name) => readFileSync(new URL(name, migrationsUrl), 'utf8')).join('\n');
  const reviewed = new Set(REVIEWED_AUDIT_EVENT_TYPES);
  const literalApiEvents = new Set([...app.matchAll(/(?:audit|auditFailure)\s*\(\s*db\s*,\s*request\s*,\s*'([^']+)'/g)].map((match) => match[1]));
  const unresolvedPrefix = [...literalApiEvents].filter((eventType) => eventType.endsWith('.'));
  assert.deepEqual(unresolvedPrefix, ['import_batch.'], 'dynamic event prefixes require explicit enumeration below');
  literalApiEvents.delete('import_batch.');
  for (const eventType of literalApiEvents) {
    assert.ok(reviewed.has(eventType), `API emits ${eventType} without an exact JavaScript shape`);
    assert.ok(migrationSql.includes(`'${eventType}'`), `PostgreSQL migrations do not constrain ${eventType}`);
  }
  for (const eventType of ['import_batch.applied', 'import_batch.rejected']) {
    assert.ok(reviewed.has(eventType), `dynamic import result ${eventType} has no JavaScript shape`);
    assert.ok(migrationSql.includes(`'${eventType}'`), `PostgreSQL migrations do not constrain ${eventType}`);
  }
  assert.ok(app.includes("'authorization.denied'"), 'the direct authorization-denial writer is inventoried');
  assert.match(app, /serializeSafeAuditChanges\('authorization\.denied'/, 'the direct authorization-denial writer uses the reviewed JavaScript serializer');
  assert.ok(reviewed.has('authorization.denied'), 'authorization.denied has a reviewed JavaScript shape');
  assert.ok(migrationSql.includes("'authorization.denied'"), 'PostgreSQL constrains authorization.denied');
});

test('PostgreSQL reviewed event registry matches the JavaScript allowlist exactly', () => {
  const migration = readFileSync(new URL('../db/migrations/114_audit_workflow_publication.sql', import.meta.url), 'utf8');
  const claimExportMigration = readFileSync(new URL('../db/migrations/117_claim_exports.sql', import.meta.url), 'utf8');
  const retentionMigration = readFileSync(new URL('../db/migrations/122_agency_retention_policy_drafts.sql', import.meta.url), 'utf8');
  const latestMigration = readFileSync(new URL('../db/migrations/193_agency_company_profile_audit.sql', import.meta.url), 'utf8');
  const claimDocumentApplyRegistryMigration = readFileSync(new URL('../db/migrations/308_claim_document_extraction_apply.sql', import.meta.url), 'utf8');
  const integrationInboxDraftRejectionRegistryMigration = readFileSync(new URL('../db/migrations/318_integration_inbox_draft_rejection_audit.sql', import.meta.url), 'utf8');
  const cancelledApprovalRegistry = readFileSync(new URL('../db/migrations/256_audit_cancelled_approval_link_removal.sql', import.meta.url), 'utf8');
  const registry = latestMigration.match(/CREATE (?:OR REPLACE )?FUNCTION ocs_audit_event_type_is_reviewed\(p_event_type text\)[\s\S]*?AS \$\$([\s\S]*?)\$\$/)?.[1];
  assert.ok(registry, 'PostgreSQL extends the fail-closed event registry');
  const familyFenceMigration=readFileSync(new URL('../db/migrations/439_document_family_review_command_fences.sql',import.meta.url),'utf8');
  const familyFenceEvents=[...new Set([...familyFenceMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(familyFenceEvents,['document.family_review.intent_cancelled']);
  const familyReviewMigration=readFileSync(new URL('../db/migrations/438_document_family_review_http.sql',import.meta.url),'utf8');
  const familyReviewEvents=[...new Set([...familyReviewMigration.matchAll(/'document\.family_(?:retention_evidence|review)\.(?:listed|viewed|requested|decided)'/g)].map(([event])=>event.slice(1,-1)))];
  assert.deepEqual(familyReviewEvents.sort(),['document.family_retention_evidence.listed','document.family_retention_evidence.viewed','document.family_review.decided','document.family_review.listed','document.family_review.requested','document.family_review.viewed']);
  const supportCommentMigration=readFileSync(new URL('../db/migrations/424_support_ticket_comments.sql',import.meta.url),'utf8');
  const supportCommentEvents=[...new Set([...supportCommentMigration.matchAll(/'support_ticket\.(?:comment_created|comment_intent_cancelled)'/g)].map(([event])=>event.slice(1,-1)))];assert.equal(supportCommentEvents.length,2);
  const supportIntentMigration=readFileSync(new URL('../db/migrations/422_support_ticket_creation_cancellations.sql',import.meta.url),'utf8');
  const supportUpdateIntentMigration=readFileSync(new URL('../db/migrations/423_support_update_write_intents.sql',import.meta.url),'utf8');
  const taskIntentMigration=readFileSync(new URL('../db/migrations/363_task_creation_cancellations.sql',import.meta.url),'utf8');
  const checklistIntentMigration=readFileSync(new URL('../db/migrations/365_task_checklist_creation_cancellations.sql',import.meta.url),'utf8');
  const calendarIntentMigration=readFileSync(new URL('../db/migrations/366_calendar_event_creation_recovery.sql',import.meta.url),'utf8');
  const staffViewMigration=readFileSync(new URL('../db/migrations/368_staff_claim_view_audit.sql',import.meta.url),'utf8');
  const viewIntentMigration=readFileSync(new URL('../db/migrations/369_staff_claim_view_creation_intents.sql',import.meta.url),'utf8');
  const clientViewMigration=readFileSync(new URL('../db/migrations/370_staff_client_views.sql',import.meta.url),'utf8');
  const clientIntentMigration=readFileSync(new URL('../db/migrations/371_client_creation_recovery.sql',import.meta.url),'utf8');
  const sharedIntentMigration=readFileSync(new URL('../db/migrations/376_staff_shared_view_creation_intents.sql',import.meta.url),'utf8');
  const sharedMutationMigration=readFileSync(new URL('../db/migrations/377_staff_shared_view_mutations.sql',import.meta.url),'utf8');
  const portalIntentMigration=readFileSync(new URL('../db/migrations/379_portal_request_write_intents.sql',import.meta.url),'utf8');
  const assetIntentMigration=readFileSync(new URL('../db/migrations/380_client_asset_write_intents.sql',import.meta.url),'utf8');
  const claimIntentMigration=readFileSync(new URL('../db/migrations/385_client_claim_creation_fences.sql',import.meta.url),'utf8');
  const policyUploadIntentMigration=readFileSync(new URL('../db/migrations/387_policy_source_upload_fences.sql',import.meta.url),'utf8');
  const manualDraftIntentMigration=readFileSync(new URL('../db/migrations/389_manual_draft_creation_fences.sql',import.meta.url),'utf8');
  const draftWriteMigration=readFileSync(new URL('../db/migrations/390_policy_draft_write_intents.sql',import.meta.url),'utf8');
  const noteWriteMigration=readFileSync(new URL('../db/migrations/391_claim_note_write_intents.sql',import.meta.url),'utf8');
  const workflowActivationMigration=readFileSync(new URL('../db/migrations/395_workflow_activation_write_intents.sql',import.meta.url),'utf8');
  const workflowDraftWriteMigration=readFileSync(new URL('../db/migrations/394_workflow_draft_write_intents.sql',import.meta.url),'utf8');
  const claimCommandIntentMigration=readFileSync(new URL('../db/migrations/417_claim_command_write_intents.sql',import.meta.url),'utf8');
  const claimUpdateIntentMigration=readFileSync(new URL('../db/migrations/418_claim_update_write_intents.sql',import.meta.url),'utf8');
  const labelRestoreIntentMigration=readFileSync(new URL('../db/migrations/416_membership_label_restore_intents.sql',import.meta.url),'utf8');
  const invitationWriteIntentMigration=readFileSync(new URL('../db/migrations/415_invitation_draft_write_intents.sql',import.meta.url),'utf8');
  const licenseWriteIntentMigration=readFileSync(new URL('../db/migrations/414_adjuster_license_write_intents.sql',import.meta.url),'utf8');
  const membershipUpdateIntentMigration=readFileSync(new URL('../db/migrations/413_membership_update_intents.sql',import.meta.url),'utf8');
  const clientUpdateIntentMigration=readFileSync(new URL('../db/migrations/412_client_update_intents.sql',import.meta.url),'utf8');
  const taskWriteMigration=readFileSync(new URL('../db/migrations/392_task_write_intents.sql',import.meta.url),'utf8');
  const calendarWriteMigration=readFileSync(new URL('../db/migrations/397_calendar_event_write_intents.sql',import.meta.url),'utf8');
  const automationRuleWriteMigration=readFileSync(new URL('../db/migrations/456_automation_rule_write_intents.sql',import.meta.url),'utf8');
  const customFieldBackfillWriteMigration=readFileSync(new URL('../db/migrations/455_custom_field_backfill_write_intents.sql',import.meta.url),'utf8');
  const customFieldDefinitionWriteMigration=readFileSync(new URL('../db/migrations/454_custom_field_definition_write_intents.sql',import.meta.url),'utf8');
  const templateWriteMigration=readFileSync(new URL('../db/migrations/398_document_template_draft_write_intents.sql',import.meta.url),'utf8');
  const claimTemplateIntentMigration=readFileSync(new URL('../db/migrations/400_claim_template_artifact_cancellations.sql',import.meta.url),'utf8');
  const templateSourceAssetMigration=readFileSync(new URL('../db/migrations/401_document_template_source_assets.sql',import.meta.url),'utf8');
  const templateSourceScanMigration=readFileSync(new URL('../db/migrations/402_template_source_scan_jobs.sql',import.meta.url),'utf8');
  const templateSourceProfileMigration=readFileSync(new URL('../db/migrations/403_template_source_profile_inventory.sql',import.meta.url),'utf8');
  const sourceCreationFenceMigration=readFileSync(new URL('../db/migrations/409_template_source_creation_fences.sql',import.meta.url),'utf8');
  const templateBindingMigration=readFileSync(new URL('../db/migrations/405_template_source_bindings.sql',import.meta.url),'utf8');
  const metadataIntentMigration=readFileSync(new URL('../db/migrations/426_claim_document_metadata_creation_cancellations.sql',import.meta.url),'utf8');
  const versionContentMigration=readFileSync(new URL('../db/migrations/432_document_version_content_read.sql',import.meta.url),'utf8');
  const versionIntentMigration=readFileSync(new URL('../db/migrations/431_document_version_creation_cancellations.sql',import.meta.url),'utf8');
  const consentAuditMigrations=['441_document_metadata_policy_approval.sql','442_document_family_durable_consent.sql','443_document_family_consent_command_fences.sql','444_document_family_human_discovery.sql'].map(name=>readFileSync(new URL('../db/migrations/'+name,import.meta.url),'utf8'));
  const consentAuditEvents=[...new Set(consentAuditMigrations.flatMap(sql=>[...sql.matchAll(/'(agency\.retention_policy\.approved|document\.family_(?:consent|plan)\.[a-z_]+)'/g)].map(([,event])=>event)))];
  assert.deepEqual(consentAuditEvents.sort(),['agency.retention_policy.approved','document.family_consent.command_viewed','document.family_consent.decided','document.family_consent.intent_cancelled','document.family_consent.listed','document.family_consent.requested','document.family_consent.revoked','document.family_consent.terms_viewed','document.family_consent.viewed','document.family_plan.listed','document.family_plan.viewed']);
  for(const sql of consentAuditMigrations)assert.ok(sql.includes("p_changes='{}'::jsonb"),'consent/policy event changes stay explicitly minimized in SQL');
  const reservationAudit=readFileSync(new URL('../db/migrations/446_document_family_consumable_reservations.sql',import.meta.url),'utf8');
  const reservationEvents=[...new Set([...reservationAudit.matchAll(/'(document\.family_reservation\.[a-z_]+)'/g)].map(([,event])=>event))];
  assert.deepEqual(reservationEvents.sort(),['document.family_reservation.cancelled','document.family_reservation.consumed','document.family_reservation.leased','document.family_reservation.reserved']);
  assert.ok(reservationAudit.includes("p_changes='{}'::jsonb"));
  const objectAudit=readFileSync(new URL('../db/migrations/447_document_family_object_journal.sql',import.meta.url),'utf8');
  const objectEvents=[...new Set([...objectAudit.matchAll(/'(document\.family_object_removal\.[a-z_]+)'/g)].map(([,event])=>event))];
  assert.deepEqual(objectEvents.sort(),['document.family_object_removal.ambiguous','document.family_object_removal.attempt_started','document.family_object_removal.prepared','document.family_object_removal.receipt_observed']);
  assert.ok(objectAudit.includes("p_changes='{}'::jsonb"));
  const coverageAudit=readFileSync(new URL('../db/migrations/449_document_family_receipt_completion.sql',import.meta.url),'utf8');
  assert.ok(coverageAudit.includes("p_event_type='document.family_receipts.completed'")&&coverageAudit.includes("p_changes='{}'::jsonb"));
  const humanJobAudit=readFileSync(new URL('../db/migrations/452_document_family_human_job_status.sql',import.meta.url),'utf8');assert.ok(humanJobAudit.includes("p_event_type='document.family_job.listed'")&&humanJobAudit.includes("p_changes='{}'::jsonb"));
  const carrierMigration=readFileSync(new URL('../db/migrations/461_agency_carrier_catalog.sql',import.meta.url),'utf8');
  const carrierEvents=[...new Set([...carrierMigration.matchAll(/'(agency\.carrier\.[a-z_]+)'/g)].map(([,event])=>event))];assert.deepEqual(carrierEvents.sort(),['agency.carrier.archived','agency.carrier.command_fenced','agency.carrier.created','agency.carrier.updated']);
  const logoMigration=readFileSync(new URL('../db/migrations/463_agency_logo_private_intake.sql',import.meta.url),'utf8');
  const logoEvents=[...new Set([...logoMigration.matchAll(/'(agency\.logo\.[a-z_]+)'/g)].map(([,event])=>event))];assert.deepEqual(logoEvents.sort(),['agency.logo.creation_cancelled','agency.logo.quarantined']);assert.ok(logoMigration.includes("p_changes='{}'::jsonb"));
  const logoScanMigration=readFileSync(new URL('../db/migrations/464_agency_logo_scan_attestation.sql',import.meta.url),'utf8');
  const logoScanEvents=[...new Set([...logoScanMigration.matchAll(/'(agency\.logo\.scan_[a-z_]+)'/g)].map(([,event])=>event))];assert.deepEqual(logoScanEvents.sort(),['agency.logo.scan_clean','agency.logo.scan_failed','agency.logo.scan_rejected','agency.logo.scan_unavailable']);assert.ok(logoScanMigration.includes("p_changes='{}'::jsonb"));
  const logoPublicationMigration=readFileSync(new URL('../db/migrations/465_agency_logo_publication_commands.sql',import.meta.url),'utf8');
  const logoPublicationEvents=[...new Set([...logoPublicationMigration.matchAll(/'(agency\.logo\.(?:published|retired|command_fenced))'/g)].map(([,event])=>event))];assert.deepEqual(logoPublicationEvents.sort(),['agency.logo.command_fenced','agency.logo.published','agency.logo.retired']);assert.ok(logoPublicationMigration.includes("p_changes='{}'::jsonb"));
  const profileIntentMigration=readFileSync(new URL('../db/migrations/467_agency_profile_write_intents.sql',import.meta.url),'utf8');
  const profileIntentEvents=[...new Set([...profileIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(profileIntentEvents,['agency.company_profile.write_intent_cancelled']);
  const partnerIntentMigration=readFileSync(new URL('../db/migrations/469_mitigation_partner_write_intents.sql',import.meta.url),'utf8');
  const partnerIntentEvents=[...new Set([...partnerIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(partnerIntentEvents,['agency.mitigation_partner.command_fenced']);
  const shareIntentMigration=readFileSync(new URL('../db/migrations/470_mitigation_share_write_intents.sql',import.meta.url),'utf8');
  const shareIntentEvents=[...new Set([...shareIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(shareIntentEvents,['mitigation_share.command_fenced']);assert.ok(shareIntentMigration.includes("p_changes='{}'::jsonb"));
  const financeIntentMigration=readFileSync(new URL('../db/migrations/476_finance_annotation_write_intents.sql',import.meta.url),'utf8');
  const financeIntentEvents=[...new Set([...financeIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(financeIntentEvents,['finance.annotation.command_fenced']);assert.ok(financeIntentMigration.includes("p_changes='{}'::jsonb"));
  const requestIntentMigration=readFileSync(new URL('../db/migrations/471_mitigation_request_write_intents.sql',import.meta.url),'utf8');
  const requestIntentEvents=[...new Set([...requestIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(requestIntentEvents,['mitigation_request.command_fenced']);assert.ok(requestIntentMigration.includes("p_changes='{}'::jsonb"));
  const creationIntentMigration=readFileSync(new URL('../db/migrations/473_mitigation_request_creation_intents.sql',import.meta.url),'utf8');
  const creationIntentEvents=[...new Set([...creationIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(creationIntentEvents,['mitigation_request.creation_fenced']);assert.ok(creationIntentMigration.includes("p_changes='{}'::jsonb"));
  const importCreationMigration=readFileSync(new URL('../db/migrations/478_import_batch_creation_intents.sql',import.meta.url),'utf8');
  const importCreationEvents=[...new Set([...importCreationMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,v])=>v))];assert.deepEqual(importCreationEvents,['import_batch.creation_fenced']);assert.ok(importCreationMigration.includes("p_changes='{}'::jsonb"));
  const uploadIntentSql=readFileSync(new URL('../db/migrations/479_claim_document_content_upload_intents.sql',import.meta.url),'utf8');
  const uploadIntentEvents=[...new Set([...uploadIntentSql.matchAll(/p_event_type='([^']+)'/g)].map(match=>match[1]))];
  assert.deepEqual(uploadIntentEvents,['document.content_upload_intent_cancelled']);
  assert.ok(uploadIntentSql.includes("p_changes='{}'::jsonb"));
  const resolutionSql=readFileSync(new URL('../db/migrations/483_provider_import_row_resolutions.sql',import.meta.url),'utf8');
  const resolutionEvents=[...new Set([...resolutionSql.matchAll(/p_event_type='([^']+)'/g)].map(match=>match[1]))];
  assert.deepEqual(resolutionEvents,['import_batch.row_resolved']);
  assert.ok(resolutionSql.includes("p_changes='{}'::jsonb"));
  const exceptionSql=readFileSync(new URL('../db/migrations/484_provider_import_review_exceptions.sql',import.meta.url),'utf8');
  const exceptionEvents=[...new Set([...exceptionSql.matchAll(/p_event_type='([^']+)'/g)].map(match=>match[1]))];
  assert.deepEqual(exceptionEvents,['import_batch.review_exception_recorded']);
  assert.ok(exceptionSql.includes("p_changes='{}'::jsonb"));
  const correctionSql=readFileSync(new URL('../db/migrations/485_provider_import_exception_corrections.sql',import.meta.url),'utf8');
  const correctionEvents=[...new Set([...correctionSql.matchAll(/p_event_type='([^']+)'/g)].map(match=>match[1]))];
  assert.deepEqual(correctionEvents,['import_batch.review_exception_corrected']);
  assert.ok(correctionSql.includes("p_changes='{}'::jsonb"));
  const sqlEventTypes = [
    ...correctionEvents,
    ...exceptionEvents,
    ...resolutionEvents,
    ...uploadIntentEvents,
    ...importCreationEvents,
    ...creationIntentEvents,
    ...requestIntentEvents,
    ...financeIntentEvents,
    ...shareIntentEvents,
    ...partnerIntentEvents,
    ...profileIntentEvents,
    ...logoPublicationEvents,
    ...logoScanEvents,
    ...logoEvents,
    ...carrierEvents,
    'document.family_checkpoint.saved',
    'document.family_job.listed',
    'document.family_receipts.completed',
    ...objectEvents,
    ...reservationEvents,
    ...consentAuditEvents,
    ...new Set([...versionContentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...versionIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...metadataIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...supportUpdateIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...claimCommandIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...claimUpdateIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...labelRestoreIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...invitationWriteIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...licenseWriteIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...membershipUpdateIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...clientUpdateIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...sourceCreationFenceMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...templateBindingMigration.matchAll(/'agency\.document_template_source\.(?:bound|binding_cancelled)'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...templateSourceProfileMigration.matchAll(/'agency\.document_template_source\.profile_(?:accepted|rejected|unavailable|failed)'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...templateSourceScanMigration.matchAll(/'agency\.document_template_source\.scan_(?:clean|rejected|unavailable|failed)'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...templateSourceAssetMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...claimTemplateIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...automationRuleWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...customFieldBackfillWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...customFieldDefinitionWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...templateWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...calendarWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...workflowActivationMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...workflowDraftWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...taskWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...noteWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...draftWriteMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...manualDraftIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...policyUploadIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...claimIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...assetIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...portalIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...sharedMutationMigration.matchAll(/'staff_shared_view\.(?:updated|deleted|grant_created|grant_creation_intent_cancelled)'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...sharedIntentMigration.matchAll(/'staff_shared_view\.(?:created|creation_intent_cancelled|grant_revoked)'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...clientIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...new Set([...clientViewMigration.matchAll(/'staff_client_view\.(?:created|updated|deleted|creation_intent_cancelled)'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...viewIntentMigration.matchAll(/'staff_claim_view\.creation_intent_cancelled'/g)].map(match=>match[0].slice(1,-1))),
    ...new Set([...staffViewMigration.matchAll(/'staff_claim_view\.(?:created|updated|deleted)'/g)].map(match=>match[0].slice(1,-1))),
    ...[...calendarIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType),
    ...[...checklistIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType),
    ...new Set([...supportIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType)),
    ...[...taskIntentMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType),
    ...[...registry.matchAll(/'([^']+)'/g)].map((match) => match[1]),
    ...[...claimDocumentApplyRegistryMigration.matchAll(/'claim_document\.extraction_draft\.(?:created|updated|submitted|approved|rejected|applied)'/g)].map((match) => match[0].slice(1, -1)),
    ...[...integrationInboxDraftRejectionRegistryMigration.matchAll(/'integration_inbox\.draft\.rejected'/g)].map((match) => match[0].slice(1, -1)),
  ].sort();
  const claimExportRegistry = claimExportMigration.match(/CREATE OR REPLACE FUNCTION ocs_audit_event_type_is_reviewed[\s\S]*?AS \$\$([\s\S]*?)\$\$/)?.[1];
  assert.ok(claimExportRegistry, 'claim export events are retained in the legacy registry');
  const claimExportEventTypes = [...claimExportRegistry.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const retentionRegistry = retentionMigration.match(/CREATE FUNCTION ocs_audit_event_type_is_reviewed\(p_event_type text\)[\s\S]*?AS \$\$([\s\S]*?)\$\$/)?.[1];
  assert.ok(retentionRegistry, 'retention audit events are retained in the legacy registry');
  const retentionEventTypes = [...retentionRegistry.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const previousMigration = readFileSync(new URL('../db/migrations/111_audit_event_registry_fail_closed.sql', import.meta.url), 'utf8');
  const previousRegistry = previousMigration.match(/CREATE FUNCTION ocs_audit_event_type_is_reviewed[\s\S]*?AS \$\$([\s\S]*?)\$\$/)?.[1];
  const previousEventTypes = [...previousRegistry.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const automationApprovalMigration = readFileSync(new URL('../db/migrations/145_audit_automation_approval_draft.sql', import.meta.url), 'utf8');
  assert.match(automationApprovalMigration, /p_event_type='automation\.approval_draft\.created'/);
  const supportTicketMigration = readFileSync(new URL('../db/migrations/146_internal_support_tickets.sql', import.meta.url), 'utf8');
  const claimExportJobMigration = readFileSync(new URL('../db/migrations/155_claim_export_job_audit.sql', import.meta.url), 'utf8');
  const supportAccessPolicyMigration = readFileSync(new URL('../db/migrations/188_support_access_policy_audit.sql', import.meta.url), 'utf8');
  const claimDocumentExtractionMigration = readFileSync(new URL('../db/migrations/308_claim_document_extraction_apply.sql', import.meta.url), 'utf8');
  const contactChallengeAuditMigration = readFileSync(new URL('../db/migrations/200_contact_challenge_audit_shapes.sql', import.meta.url), 'utf8');
  const licenseAuditMigration = readFileSync(new URL('../db/migrations/178_adjuster_license_management.sql', import.meta.url), 'utf8');
  const licenseRestoreAuditMigration = readFileSync(new URL('../db/migrations/190_adjuster_license_restore_audit.sql', import.meta.url), 'utf8');
  const portalVisibilityAuditMigration = readFileSync(new URL('../db/migrations/236_agency_portal_visibility_policy.sql', import.meta.url), 'utf8');
  const aiUsageReconciliationMigration = readFileSync(new URL('../db/migrations/246_ai_usage_reconciliation_reviews.sql', import.meta.url), 'utf8');
  const policyJobRetentionAuditMigration = readFileSync(new URL('../db/migrations/268_policy_extraction_job_retention_audit.sql', import.meta.url), 'utf8');
  const claimExportJobRetentionMigration = readFileSync(new URL('../db/migrations/269_claim_export_job_retention_audit.sql', import.meta.url), 'utf8');
  const mitigationPartnerDirectoryMigration = readFileSync(new URL('../db/migrations/271_mitigation_partner_directory_audit.sql', import.meta.url), 'utf8');
  const automationScheduleAuditMigration = readFileSync(new URL('../db/migrations/277_automation_schedule_audit.sql', import.meta.url), 'utf8');
  const importCheckpointAuditMigration = readFileSync(new URL('../db/migrations/295_import_sync_checkpoint_audit.sql', import.meta.url), 'utf8');
  const importPageReviewAuditMigration = readFileSync(new URL('../db/migrations/297_import_sync_page_review_audit.sql', import.meta.url), 'utf8');
  const integrationInboxAuditMigration = readFileSync(new URL('../db/migrations/317_integration_inbox_audit.sql', import.meta.url), 'utf8');
  const integrationInboxDraftRejectionMigration = readFileSync(new URL('../db/migrations/318_integration_inbox_draft_rejection_audit.sql', import.meta.url), 'utf8');
  const integrationInboxClassificationApprovalMigration = readFileSync(new URL('../db/migrations/320_integration_inbox_classification_approval_audit.sql', import.meta.url), 'utf8');
  const invitationDraftMigration = readFileSync(new URL('../db/migrations/336_agency_invitation_drafts.sql', import.meta.url), 'utf8');
  const providerImportMappingMigration = readFileSync(new URL('../db/migrations/342_provider_import_field_mappings.sql', import.meta.url), 'utf8');
  const signaturePacketMigration = readFileSync(new URL('../db/migrations/350_signature_packet_demo_preparation.sql', import.meta.url), 'utf8');
  const supportTicketEventTypes = ['support_ticket.created','support_ticket.updated','support_ticket.assigned'];
  const claimExportJobEventTypes = ['claim_export_job.queued','claim_export_job.cancelled','claim_export_job.leased','claim_export_job.lease_reclaimed','claim_export_job.failed','claim_export_job.retry_scheduled','claim_export_job.succeeded'];
  const contactChallengeEventTypes = [...contactChallengeAuditMigration.matchAll(/'client\.contact_challenge\.(?:created|completed)'/g)].map(([eventType])=>eventType.slice(1,-1));
  const mitigationPartnerEventTypes = [...mitigationPartnerDirectoryMigration.matchAll(/'agency\.mitigation_partner\.(?:created|updated)'/g)].map(([eventType])=>eventType.slice(1,-1));
  const invitationDraftEventTypes=[...invitationDraftMigration.matchAll(/'agency\.invitation_draft\.(?:created|updated|cancelled)'/g)].map(([eventType])=>eventType.slice(1,-1));
  assert.match(supportTicketMigration,/p_event_type IN \('support_ticket\.created','support_ticket\.updated','support_ticket\.assigned'\)/);
  const reversionMigration = readFileSync(new URL('../db/migrations/116_audit_workflow_reversion.sql', import.meta.url), 'utf8');
  assert.match(reversionMigration, /p_event_type IN \('agency\.workflow_draft\.published','agency\.workflow\.reversion_published'\)[\s\S]*?ocs_audit_event_type_is_reviewed_before_workflow_publication\(p_event_type\)/);
  const importCheckpointEventTypes=[...importCheckpointAuditMigration.matchAll(/p_event_type IN \('([^']+)','([^']+)'\)/g)].flatMap(([,created,updated])=>[created,updated]);
  const importPageReviewEventTypes=[...importPageReviewAuditMigration.matchAll(/p_event_type IN \('([^']+)','([^']+)'\)/g)].flatMap(([,created,updated])=>[created,updated]);
  const integrationInboxEventTypes=[...integrationInboxAuditMigration.matchAll(/'(agency\.integration_connection\.proposed|integration_inbox\.(?:received|triaged|associated|drafted|ignored))'/g)].map(([,eventType])=>eventType);
  integrationInboxEventTypes.push(...[...integrationInboxDraftRejectionMigration.matchAll(/'(integration_inbox\.draft\.rejected)'/g)].map(([,eventType])=>eventType));
  integrationInboxEventTypes.push(...[...integrationInboxClassificationApprovalMigration.matchAll(/'(integration_inbox\.draft\.(?:submitted|applied))'/g)].map(([,eventType])=>eventType));
  const partnerDocumentMigration=readFileSync(new URL('../db/migrations/475_mitigation_document_publications.sql',import.meta.url),'utf8'),partnerDocumentEvents=[...new Set([...partnerDocumentMigration.matchAll(/'(mitigation_document\.[a-z_]+)'/g)].map(([,event])=>event))];assert.equal(partnerDocumentEvents.length,5);
  assert.deepEqual([...new Set([...partnerDocumentEvents,...familyFenceEvents, ...familyReviewEvents, ...sqlEventTypes, ...retentionEventTypes, ...claimExportEventTypes, ...previousEventTypes, ...mitigationPartnerEventTypes, ...[...supportAccessPolicyMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...licenseAuditMigration.matchAll(/'agency\.adjuster_license\.(?:created|updated|revoked)'/g)].map(([eventType])=>eventType.slice(1,-1)), ...[...licenseRestoreAuditMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...claimDocumentExtractionMigration.matchAll(/'claim_document\.extraction_draft\.(?:created|updated|submitted|approved|rejected)'/g)].map(([eventType])=>eventType.slice(1,-1)), ...[...portalVisibilityAuditMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...aiUsageReconciliationMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...cancelledApprovalRegistry.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...policyJobRetentionAuditMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...claimExportJobRetentionMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...automationScheduleAuditMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...importCheckpointEventTypes, ...importPageReviewEventTypes, ...integrationInboxEventTypes, ...invitationDraftEventTypes, ...[...providerImportMappingMigration.matchAll(/p_event_type='([^']+)'/g)].map(([,eventType])=>eventType), ...[...signaturePacketMigration.matchAll(/'signature_packet\.prepared'/g)].map(([eventType])=>eventType.slice(1,-1)), 'automation.approval_draft.created', ...supportTicketEventTypes, ...supportCommentEvents, ...claimExportJobEventTypes, ...contactChallengeEventTypes])].sort(), [...REVIEWED_AUDIT_EVENT_TYPES].sort());
  assert.match(supportTicketMigration,/AND ocs_audit_event_type_is_reviewed\(p_event_type\)/);
  assert.match(migration, /AND ocs_audit_event_type_is_reviewed\(p_event_type\)/);
  assert.match(claimExportMigration, /claim_export\.created[\s\S]*claim_export\.downloaded[\s\S]*claim_export\.revoked/);
  assert.match(claimExportJobMigration,/claim_export_job\.queued[\s\S]*claim_export_job\.cancelled/);
  assert.match(migration, /ocs_audit_event_type_is_reviewed_before_workflow_publication\(p_event_type\)/);
  assert.match(migration, /AND ocs_audit_authorization_denied_shape_is_safe\(p_event_type,p_changes\)/);
  assert.match(migration, /agency\.workflow_draft\.published/);
  assert.match(aiUsageReconciliationMigration,/p_event_type='ai_usage\.reconciliation\.reviewed'/);
  assert.match(policyJobRetentionAuditMigration,/p_changes->>'status'='purged'/,'PostgreSQL constrains the job retention event to an exact status-only shape');
  assert.match(claimExportJobRetentionMigration,/p_changes->>'status'='purged'/,'PostgreSQL constrains the export queue purge event to an exact status-only shape');
  assert.match(importCheckpointAuditMigration,/p_changes->>'externalServices'='false'/,'PostgreSQL refuses to audit checkpoint transitions as connected to providers');
  assert.match(importCheckpointAuditMigration,/p_changes->>'action' IN \('advance','record_failure','pause','resume','expire','restart'\)/);
});

test('reviewable audit schema exposes immutable copies of every exact change shape', () => {
  assert.deepEqual(REVIEWED_AUDIT_EVENT_SHAPES.map(({ eventType }) => eventType), REVIEWED_AUDIT_EVENT_TYPES);
  assert.ok(REVIEWED_AUDIT_EVENT_SHAPES.every(({ shapes }) => Array.isArray(shapes) && shapes.length > 0));
  assert.ok(Object.isFrozen(REVIEWED_AUDIT_EVENT_SHAPES));
  assert.ok(REVIEWED_AUDIT_EVENT_SHAPES.every(({ shapes }) => Object.isFrozen(shapes) && shapes.every(Object.isFrozen)));
  assert.throws(() => REVIEWED_AUDIT_EVENT_SHAPES[0].shapes[0].push('unreviewed'), TypeError);
});

test('task reopening audit accepts only a minimized justified done-to-open transition', () => {
  const changes={changedFields:['status'],checklistRequired:true,previousStatus:'done',status:'open',reasonPresent:true};
  assert.deepEqual(assertSafeAuditChanges('task.updated',changes),changes);
  for(const invalid of [{reasonPresent:false},{reasonPresent:'true'},{status:'done'},{previousStatus:'cancelled'},{changedFields:['status','title']},{checklistRequired:'true'},{reason:'Synthetic secret'}]) {
    assert.throws(()=>assertSafeAuditChanges('task.updated',{...changes,...invalid}));
  }
  assert.doesNotThrow(()=>assertSafeAuditChanges('task.updated',{changedFields:['status'],checklistRequired:false,previousStatus:'open',status:'done'}));
});

test('assignment scheduling audit metadata accepts only the reviewed operational shape',()=>{
 const changes={actionIndex:0,delayMinutes:5,eventType:'task.assigned',ruleId:'41111111-1111-4111-8111-111111111111',ruleVersion:2};assert.deepEqual(assertSafeAuditChanges('agency.automation_scheduled_action.created',changes),changes);
 assert.throws(()=>assertSafeAuditChanges('agency.automation_scheduled_action.created',{...changes,fromAssigneeMembershipId:'71111111-1111-4111-8111-aaaaaaaaaaaa'}));assert.throws(()=>assertSafeAuditChanges('agency.automation_scheduled_action.created',{...changes,eventType:'task.invented'}));
});

test('due-date automation audit accepts operational metadata without prior or current deadline payload',()=>{
 const changes={actionIndex:0,delayMinutes:5,eventType:'task.due_date_changed',ruleId:'41111111-1111-4111-8111-111111111111',ruleVersion:2};assert.deepEqual(assertSafeAuditChanges('agency.automation_scheduled_action.created',changes),changes);
 assert.throws(()=>assertSafeAuditChanges('agency.automation_scheduled_action.created',{...changes,fromDueAt:'none'}));assert.throws(()=>assertSafeAuditChanges('agency.automation_scheduled_action.created',{...changes,toDueAt:'2026-12-01T10:00:00.000000Z'}));
});

test('Task intent cancellation audit accepts only an empty operational receipt',()=>{
  assert.deepEqual(assertSafeAuditChanges('task.creation_intent_cancelled',{}),{});
  for(const value of [{title:'Synthetic private title'},{keyHash:'a'.repeat(64)},{claimId:'synthetic'},{payload:{}}])assert.throws(()=>assertSafeAuditChanges('task.creation_intent_cancelled',value));
});

test('Checklist intent cancellation audit accepts only an empty operational receipt',()=>{
  assert.deepEqual(assertSafeAuditChanges('task.checklist_creation_intent_cancelled',{}),{});
  for(const value of [{title:'Synthetic private title'},{keyHash:'a'.repeat(64)},{taskId:'synthetic'},{payload:{}}])assert.throws(()=>assertSafeAuditChanges('task.checklist_creation_intent_cancelled',value));
});

test('Calendar creation intent cancellation audit accepts only an empty changes object',()=>{
  assert.equal(serializeSafeAuditChanges('calendar_event.creation_intent_cancelled',{}),'{}');
  for(const changes of [{title:'Synthetic'},{key:'opaque'},{claimId:'opaque'},{state:'cancelled'}])assert.throws(()=>serializeSafeAuditChanges('calendar_event.creation_intent_cancelled',changes));
});

 test('personal Claim view audit has no configuration content in any mutation',()=>{
  for(const event of ['staff_claim_view.created','staff_claim_view.updated','staff_claim_view.deleted','staff_claim_view.creation_intent_cancelled']){
    assert.equal(serializeSafeAuditChanges(event,{}),'{}');
    for(const changes of [{name:'Synthetic'},{q:'Synthetic'},{configuration:{}},{columns:['status']},{key:'opaque'},{clientId:'synthetic'}])assert.throws(()=>serializeSafeAuditChanges(event,changes));
  }
 });


test('personal Client view audit events omit all names, configuration and nonce material',()=>{
 for(const event of ['staff_client_view.created','staff_client_view.updated','staff_client_view.deleted','staff_client_view.creation_intent_cancelled']){
  assert.equal(serializeSafeAuditChanges(event,{}),'{}');
  for(const changes of [{name:'Synthetic private'},{q:'private'},{configuration:{}},{key:'private'},{digest:'opaque'},{columns:['email']},{clientId:'private'}])assert.throws(()=>serializeSafeAuditChanges(event,changes));
 }
});

test('Portal document actor party audit context permits only a public UUID and retains legacy shapes',()=>{
 const party='22111111-1111-4111-8111-111111111111';
 for(const[eventType,base]of[['portal.document.downloaded',{byteSize:128,version:2}],['portal.document.content_integrity_failed',{version:2}]]){
  assert.deepEqual(assertSafeAuditChanges(eventType,base),base);assert.deepEqual(assertSafeAuditChanges(eventType,{...base,actorPolicyholderId:party}),{...base,actorPolicyholderId:party});
  for(const value of[null,3,'not-a-uuid','private@example.invalid',{},[]])assert.throws(()=>assertSafeAuditChanges(eventType,{...base,actorPolicyholderId:value}));
  for(const key of['actorId','identityId','policyholderName','email'])assert.throws(()=>assertSafeAuditChanges(eventType,{...base,actorPolicyholderId:party,[key]:party}));
 }
 assert.throws(()=>assertSafeAuditChanges('document.content_downloaded',{byteSize:128,version:2,actorPolicyholderId:party}));
});


test('Portal write intent fence audit is reviewed only with empty metadata',()=>{assert.equal(serializeSafeAuditChanges('portal_request.write_intent_cancelled',{}),'{}');for(const value of[{requestId:'93333333-3333-4333-8333-333333333333'},{response:'PRIVATE'},{idempotencyKey:'PRIVATE'},{kind:'schedule'}])assert.throws(()=>serializeSafeAuditChanges('portal_request.write_intent_cancelled',value))});

test('Client asset intent fence audit accepts only empty reviewed metadata',()=>{assert.equal(serializeSafeAuditChanges('client_asset.write_intent_cancelled',{}),'{}');for(const value of[{clientId:'21111111-1111-4111-8111-111111111111'},{address:'PRIVATE'},{kind:'create'}])assert.throws(()=>serializeSafeAuditChanges('client_asset.write_intent_cancelled',value))});

test('Claim creation cancellation audit accepts only empty operational changes',()=>{
 assert.deepEqual(assertSafeAuditChanges('claim.creation_intent_cancelled',{}),{});
 for(const value of[{lossType:'water'},{clientId:'synthetic'},{claimId:'synthetic'},{keyHash:'a'.repeat(64)},{payload:{}}])assert.throws(()=>assertSafeAuditChanges('claim.creation_intent_cancelled',value));
});

test('Policy Draft future fence audit retains only empty metadata',()=>{assert.equal(serializeSafeAuditChanges('policy.extraction_draft.write_intent_cancelled',{}),'{}');for(const value of[{draftId:'93333333-3333-4333-8333-333333333333'},{reviewNote:'PRIVATE'},{kind:'apply'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('policy.extraction_draft.write_intent_cancelled',value))});

test('Calendar command fence audit permits only empty reviewed metadata',()=>{assert.equal(serializeSafeAuditChanges('calendar_event.write_intent_cancelled',{}),'{}');for(const value of[{eventId:'93333333-3333-4333-8333-333333333333'},{claimId:null},{title:'PRIVATE'},{kind:'update'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('calendar_event.write_intent_cancelled',value))});

test('Client update intent cancellation audit admits only empty changes',()=>{assert.doesNotThrow(()=>assertSafeAuditChanges('client.write_intent_cancelled',{}));assert.throws(()=>assertSafeAuditChanges('client.write_intent_cancelled',{version:1}),/reviewed shape/);});

test('membership update future fence audit is empty and refuses private or authority payload',()=>{assert.equal(serializeSafeAuditChanges('agency.membership.write_intent_cancelled',{}),'{}');for(const fields of [{displayLabel:'PRIVATE'},{role:'agency_admin'},{status:'revoked'},{key:'PRIVATE'}])assert.throws(()=>serializeSafeAuditChanges('agency.membership.write_intent_cancelled',fields))});

test('license command fence audit permits only empty metadata',()=>{assert.equal(serializeSafeAuditChanges('agency.adjuster_license.write_intent_cancelled',{}),'{}');for(const value of[{licenseId:'93333333-3333-4333-8333-333333333333'},{region:'GA'},{kind:'update'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('agency.adjuster_license.write_intent_cancelled',value))});

test('invitation future command fence audit permits only empty metadata',()=>{assert.equal(serializeSafeAuditChanges('agency.invitation_draft.write_intent_cancelled',{}),'{}');for(const value of[{email:'synthetic@example.invalid'},{role:'adjuster'},{kind:'cancel'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('agency.invitation_draft.write_intent_cancelled',value))});

test('membership label restore future fence permits only empty audit metadata',()=>{assert.equal(serializeSafeAuditChanges('agency.membership.label_restore_intent_cancelled',{}),'{}');for(const changes of[{displayLabel:'PRIVATE'},{historyVersion:1},{role:'assistant'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('agency.membership.label_restore_intent_cancelled',changes))});



test('Claim command future fence audit accepts only empty metadata',()=>{assert.equal(serializeSafeAuditChanges('claim.command_intent_cancelled',{}),'{}');for(const value of[{reason:'PRIVATE'},{transitionKey:'close'},{assigneeMembershipId:'71111111-1111-4111-8111-111111111111'},{reopen:true},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('claim.command_intent_cancelled',value))});

test('Claim update intent audit accepts only empty changes',()=>{assert.equal(serializeSafeAuditChanges('claim.update_intent_cancelled',{}),'{}');for(const changes of[{region:'FL'},{claimId:'PRIVATE'},{version:1},{lossType:'fire'}])assert.throws(()=>serializeSafeAuditChanges('claim.update_intent_cancelled',changes))});

test('support creation intent cancellation audit contains no ticket content, nonce, hash or association',()=>{
 assert.deepEqual(assertSafeAuditChanges('support_ticket.creation_intent_cancelled',{}),{});
 for(const changes of [{subject:'Synthetic private'},{description:'PRIVATE'},{key:'opaque'},{keyHash:'a'.repeat(64)},{claimId:'opaque'},{state:'cancelled'}])assert.throws(()=>assertSafeAuditChanges('support_ticket.creation_intent_cancelled',changes));
});

test('Support update future fence audit permits only empty changes without command content or authority',()=>{assert.equal(serializeSafeAuditChanges('support_ticket.update_intent_cancelled',{}),'{}');for(const value of[{subject:'PRIVATE'},{description:'PRIVATE'},{ownerMembershipId:'PRIVATE'},{version:1},{assign:true},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('support_ticket.update_intent_cancelled',value))});

test('Internal Support comment audit metadata is empty and never carries text or nonce',()=>{for(const event of['support_ticket.comment_created','support_ticket.comment_intent_cancelled']){assert.equal(serializeSafeAuditChanges(event,{}),'{}');for(const value of[{body:'PRIVATE'},{text:'PRIVATE'},{keyHash:'a'.repeat(64)},{ticketId:'PRIVATE'}])assert.throws(()=>serializeSafeAuditChanges(event,value))}});

test('Document metadata cancellation audit excludes content, raw nonce and request references',()=>{assert.equal(serializeSafeAuditChanges('document.metadata_creation_intent_cancelled',{}),'{}');for(const value of[{fileName:'PRIVATE'},{documentType:'PRIVATE'},{claimId:'PRIVATE'},{documentId:'PRIVATE'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('document.metadata_creation_intent_cancelled',value));});

test('Version creation cancellation audit has no content, raw nonce, target or artifact payload',()=>{assert.equal(serializeSafeAuditChanges('document.version_creation_intent_cancelled',{}),'{}');for(const value of[{fileName:'PRIVATE'},{documentId:'PRIVATE'},{artifactId:'PRIVATE'},{keyHash:'a'.repeat(64)},{claimId:'PRIVATE'}])assert.throws(()=>serializeSafeAuditChanges('document.version_creation_intent_cancelled',value));});

test('Historical content audit binds a UUID artifact and bounded size without lifecycle or content fields',()=>{const artifactId='a2208000-1111-4111-8111-111111111111';assertSafeAuditChanges('document.version_content_downloaded',{artifactId,byteSize:33});assertSafeAuditChanges('document.version_content_integrity_failed',{artifactId});for(const patch of[{artifactId:'PRIVATE'},{artifactId,byteSize:0},{artifactId,byteSize:52428801},{artifactId,byteSize:1,fileName:'PRIVATE'},{artifactId,version:1}])assert.throws(()=>assertSafeAuditChanges('document.version_content_downloaded',patch));});

test('Family human command cancellation audit permits only empty changes',()=>{assert.equal(serializeSafeAuditChanges('document.family_review.intent_cancelled',{}),'{}');assert.throws(()=>serializeSafeAuditChanges('document.family_review.intent_cancelled',{state:'cancelled'}));});

test('Agency profile durable cancellation audit admits only empty changes without original key hash or profile fields',()=>{assert.deepEqual(assertSafeAuditChanges('agency.company_profile.write_intent_cancelled',{}),{});for(const value of[{keyHash:'a'.repeat(64)},{legalName:'PRIVATE'},{version:1}])assert.throws(()=>assertSafeAuditChanges('agency.company_profile.write_intent_cancelled',value));});

test('canonical agency display name audit extends only reviewed field names and preserves the historical SQL shape helper',()=>{assert.deepEqual(assertSafeAuditChanges('agency.company_profile.updated',{changedFields:['displayName','legalName']}),{changedFields:['displayName','legalName']});assert.throws(()=>assertSafeAuditChanges('agency.company_profile.updated',{changedFields:['displayName'],displayName:'PRIVATE value'}));const sql=readFileSync(new URL('../db/migrations/468_editable_agency_display_name.sql',import.meta.url),'utf8');assert.match(sql,/GRANT UPDATE\(display_name\) ON public\.agencies TO ocs_app/);assert.match(sql,/CREATE OR REPLACE FUNCTION ocs_audit_agency_company_profile_shape_is_safe/);assert.match(sql,/BETWEEN 1 AND 8/);assert.doesNotMatch(sql,/GRANT UPDATE\s+ON|GRANT.*\bstatus\b|GRANT.*\bid\b/);});

test('Mitigation request future fence audit carries only empty operational metadata',()=>{for(const changes of[{response:'PRIVATE'},{body:'PRIVATE'},{title:'PRIVATE'},{requestId:'PRIVATE'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('mitigation_request.creation_fenced',changes));assert.equal(serializeSafeAuditChanges('mitigation_request.creation_fenced',{}),'{}');assert.equal(serializeSafeAuditChanges('mitigation_request.command_fenced',{}),'{}');for(const changes of[{response:'PRIVATE'},{body:'PRIVATE'},{title:'PRIVATE'},{requestId:'PRIVATE'},{version:1},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('mitigation_request.command_fenced',changes));});

test('Financial annotation future fence audit contains no source, note, claim, amount or original nonce',()=>{assert.equal(serializeSafeAuditChanges('finance.annotation.command_fenced',{}),'{}');for(const changes of[{note:'PRIVATE'},{sourceRowId:'PRIVATE'},{claimId:'PRIVATE'},{amountCents:100},{keyHash:'a'.repeat(64)},{sourceVersion:'PRIVATE'}])assert.throws(()=>serializeSafeAuditChanges('finance.annotation.command_fenced',changes));});

test('Import creation future fence audit exposes no source, row, CSV, actor or original nonce',()=>{assert.equal(serializeSafeAuditChanges('import_batch.creation_fenced',{}),'{}');for(const changes of[{source:'ClaimWizard'},{rows:['PRIVATE']},{csv:'PRIVATE'},{batchId:'PRIVATE'},{actorId:'PRIVATE'},{keyHash:'a'.repeat(64)}])assert.throws(()=>serializeSafeAuditChanges('import_batch.creation_fenced',changes));});
