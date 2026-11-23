BEGIN;

-- Reconcile the retention taxonomy with every persisted table. This check
-- permits classification only; unsupported classes cannot be drafted for
-- preview and this migration never enables deletion or assumes a period.
ALTER TABLE public.agency_retention_policy_drafts
  DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;

ALTER TABLE public.agency_retention_policy_drafts
  ADD CONSTRAINT agency_retention_policy_drafts_data_class_check
  CHECK (data_class IN (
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
    'oidc_login_transaction',
    'rate_limit_window',
    'relationship_history',
    'configuration_history',
    'adjuster_license_record',
    'agency_configuration',
    'agency_membership',
    'claim_relationship_record',
    'claim_workflow',
    'communication_match',
    'finance_source_mirror',
    'mitigation_partner_record',
    'retention_policy_draft'
  ));

COMMIT;
