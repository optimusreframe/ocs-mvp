import { fail } from './errors.js';

/** Data classes are a taxonomy only; none carries an assumed retention period. */
export const RETENTION_DATA_CLASSES = Object.freeze([
  'idempotency_snapshot',
  'claim_export',
  'claim_export_job',
  'policy_extraction_job',
  'policy_extraction_draft',
  'claim_document_extraction_draft',
  'document_metadata',
  'document_blob',
  'document_template_provenance',
  'import_staging',
  'import_source_map',
  'approval_record',
  'portal_request',
  'claim_note',
  'finance_annotation',
  'automation_preview_run',
  'custom_field_backfill',
  'calendar_event',
  'staff_claim_view',
  'staff_client_view',
  'staff_shared_view',
  'support_ticket',
  'mitigation_request',
  'client_record',
  'policyholder_record',
  'property_record',
  'policy_record',
  'claim_record',
  'task_record',
  'task_checklist_record',
  'mortgage_record',
  'portal_identity_binding',
  'mitigation_identity_binding',
  'mitigation_share_record',
  'auth_principal',
  'auth_identity_binding',
  'agency_record',
  'auth_session',
  'worker_identity',
  'platform_operator',
  'platform_operator_event',
  'support_access_grant',
  'support_access_grant_event',
  'support_access_grant_idempotency',
  'audit_event',
  'staff_session',
  'portal_session',
  'stepup_challenge',
  'portal_delivery_outbox',
  'portal_provider_credential_verification_job',
  'client_contact_verification_challenge',
  'cryptographic_key_registry',
  'oidc_login_transaction',
  'rate_limit_window',
  'relationship_history',
  'configuration_history',
  'adjuster_license_record',
  'agency_configuration',
  'ai_usage_ledger',
  'agency_membership',
  'claim_relationship_record',
  'claim_workflow',
  'communication_match',
  'integration_inbox_event',
  'integration_inbox_draft',
  'finance_source_mirror',
  'mitigation_partner_record',
  'retention_policy_draft',
  'email_attachment_quarantine',
]);

/** A data class is non-draftable until it has a tenant-safe, reviewable lifecycle. */
export const RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS = Object.freeze({
  staff_session: 'source_not_tenant_scoped',
  auth_principal: 'source_not_tenant_scoped',
  auth_identity_binding: 'source_not_tenant_scoped',
  agency_record: 'source_not_tenant_scoped',
  auth_session: 'source_not_tenant_scoped',
  worker_identity: 'no_safe_terminal_state',
  platform_operator: 'source_not_tenant_scoped',
  platform_operator_event: 'source_not_tenant_scoped',
  support_access_grant: 'source_not_tenant_scoped',
  support_access_grant_event: 'source_not_tenant_scoped',
  support_access_grant_idempotency: 'source_not_tenant_scoped',
  audit_event: 'lineage_requires_manual_review',
  oidc_login_transaction: 'source_not_tenant_scoped',
  portal_delivery_outbox: 'no_safe_terminal_state',
  portal_provider_credential_verification_job: 'no_safe_terminal_state',
  claim_export: 'operational_ttl_managed',
  claim_note: 'no_safe_terminal_state',
  claim_record: 'no_safe_terminal_state',
  client_record: 'no_safe_terminal_state',
  policyholder_record: 'no_safe_terminal_state',
  property_record: 'no_safe_terminal_state',
  policy_record: 'no_safe_terminal_state',
  task_record: 'no_safe_terminal_state',
  mortgage_record: 'no_safe_terminal_state',
  support_ticket: 'no_safe_terminal_state',
  calendar_event: 'no_safe_terminal_state',
  staff_claim_view: 'no_safe_terminal_state',
  staff_client_view: 'no_safe_terminal_state',
  staff_shared_view: 'no_safe_terminal_state',
  task_checklist_record: 'no_safe_terminal_state',
  client_contact_verification_challenge: 'no_safe_terminal_state',
  portal_identity_binding: 'no_safe_terminal_state',
  mitigation_identity_binding: 'no_safe_terminal_state',
  mitigation_share_record: 'no_safe_terminal_state',
  cryptographic_key_registry: 'source_not_tenant_scoped',
  rate_limit_window: 'source_not_tenant_scoped',
  finance_annotation: 'no_safe_terminal_state',
  import_staging: 'no_safe_terminal_state',
  import_source_map: 'lineage_requires_manual_review',
  claim_document_extraction_draft: 'lineage_requires_manual_review',
  relationship_history: 'lineage_requires_manual_review',
  configuration_history: 'lineage_requires_manual_review',
  adjuster_license_record: 'no_safe_terminal_state',
  agency_configuration: 'no_safe_terminal_state',
  ai_usage_ledger: 'no_safe_terminal_state',
  agency_membership: 'no_safe_terminal_state',
  claim_relationship_record: 'lineage_requires_manual_review',
  claim_workflow: 'no_safe_terminal_state',
  communication_match: 'no_safe_terminal_state',
  integration_inbox_event: 'lineage_requires_manual_review',
  integration_inbox_draft: 'no_safe_terminal_state',
  finance_source_mirror: 'no_safe_terminal_state',
  mitigation_partner_record: 'no_safe_terminal_state',
  retention_policy_draft: 'no_safe_terminal_state',
});
export const RETENTION_PREVIEW_UNSUPPORTED_CLASSES = Object.freeze(Object.keys(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS));

/** Platform-scoped data cannot be placed under an agency's class-wide hold. */
export const RETENTION_AGENCY_HOLDABLE_CLASSES = Object.freeze(
  RETENTION_DATA_CLASSES.filter((dataClass) => RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[dataClass] !== 'source_not_tenant_scoped'),
);

/** Known, explicitly reviewed hold-aware paths. An absent key means no consumer is registered here. */
export const RETENTION_HOLD_ENFORCEMENT_PATHS = Object.freeze({
  staff_claim_view: Object.freeze(['personal_claim_view_database_mutation_guard']),
  staff_client_view: Object.freeze(['personal_client_view_database_mutation_guard']),
  staff_shared_view: Object.freeze(['shared_view_database_content_guard']),
  idempotency_snapshot: Object.freeze(['request_retry_after_expiry', 'idempotency_retention_worker']),
  claim_export: Object.freeze(['expired_export_cleanup', 'private_storage_reconciliation']),
  claim_export_job: Object.freeze(['expired_export_job_cleanup']),
  policy_extraction_job: Object.freeze(['expired_policy_extraction_cleanup']),
  document_blob: Object.freeze(['document_blob_removal_worker_and_database_guard']),
  finance_annotation: Object.freeze(['delete_reconciliation_annotation']),
  policyholder_record: Object.freeze(['delete_policyholder', 'import_reversal']),
  client_record: Object.freeze(['delete_client', 'import_reversal']),
  property_record: Object.freeze(['delete_property', 'import_reversal']),
  policy_record: Object.freeze(['delete_policy']),
  mortgage_record: Object.freeze(['delete_mortgage']),
  claim_relationship_record: Object.freeze(['remove_claim_relationships']),
  claim_record: Object.freeze(['import_reversal']),
});

export const RETENTION_POLICY_DRAFTABLE_CLASSES = Object.freeze(
  RETENTION_DATA_CLASSES.filter((dataClass) => !RETENTION_PREVIEW_UNSUPPORTED_CLASSES.includes(dataClass)),
);

const dataClasses = new Set(RETENTION_DATA_CLASSES);

/** Validate a draft without permitting activation or implicit defaults. */
export function validateRetentionPolicyDraft(input = {}) {
  const dataClass = input.dataClass;
  if (!dataClasses.has(dataClass)) fail('VALIDATION_ERROR', 'Unknown retention data class.', 422);
  const retentionDays = input.retentionDays ?? null;
  const legalBasis = typeof input.legalBasis === 'string' ? input.legalBasis.trim() || null : input.legalBasis ?? null;
  if (retentionDays !== null && (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 36500)) {
    fail('VALIDATION_ERROR', 'Retention days must be between 1 and 36,500.', 422);
  }
  if (legalBasis !== null && (typeof legalBasis !== 'string' || legalBasis.length > 500 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(legalBasis))) {
    fail('VALIDATION_ERROR', 'Retention legal basis must be plain text up to 500 characters.', 422);
  }
  if ((retentionDays === null) !== (legalBasis === null)) {
    fail('VALIDATION_ERROR', 'Retention days and legal basis must be supplied together.', 422);
  }
  return { dataClass, retentionDays, legalBasis };
}

/**
 * Fail-closed retention decision for a future policy-backed purge worker.
 * `retentionStartedAt` must be the lifecycle timestamp approved for that data
 * class (usually the terminal transition), never an inferred creation time.
 * This function never deletes or mutates a record and has no default period.
 */
export function evaluateRetentionEligibility({ dataClass, policy, retentionStartedAt, now = Date.now(), hasLegalHold = false } = {}) {
  if (!dataClasses.has(dataClass)) fail('VALIDATION_ERROR', 'Unknown retention data class.', 422);
  const unsupportedReason = RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS[dataClass];
  if (unsupportedReason) return { eligible: false, reason: unsupportedReason };
  if (hasLegalHold || policy?.legalHold === true) return { eligible: false, reason: 'legal_hold' };
  if (!policy || policy.dataClass !== dataClass || policy.status !== 'active') {
    return { eligible: false, reason: 'policy_unconfigured' };
  }
  if (!Number.isSafeInteger(policy.retentionDays) || policy.retentionDays < 1 || policy.retentionDays > 36500 || typeof policy.legalBasis !== 'string' || !policy.legalBasis.trim()) {
    return { eligible: false, reason: 'policy_incomplete' };
  }
  const timestamp = (value) => value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  const started = timestamp(retentionStartedAt);
  const clock = timestamp(now);
  if (!Number.isFinite(started) || !Number.isFinite(clock)) return { eligible: false, reason: 'invalid_timestamp' };
  const cutoff = started + policy.retentionDays * 24 * 60 * 60 * 1000;
  const cutoffDate = new Date(cutoff);
  if (!Number.isFinite(cutoffDate.getTime())) return { eligible: false, reason: 'invalid_timestamp' };
  return {
    eligible: clock >= cutoff,
    reason: clock >= cutoff ? 'retention_elapsed' : 'retention_active',
    cutoffAt: cutoffDate.toISOString(),
  };
}
