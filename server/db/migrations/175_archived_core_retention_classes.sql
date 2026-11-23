BEGIN;

-- Expose terminal tenant core records for policy review. Counts are previews
-- only; relational cleanup and deletion remain disabled pending approved rules.
ALTER TABLE public.agency_retention_policy_drafts
  DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;

ALTER TABLE public.agency_retention_policy_drafts
  ADD CONSTRAINT agency_retention_policy_drafts_data_class_check
  CHECK (data_class IN (
    'idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job',
    'policy_extraction_draft','document_metadata','document_blob','document_template_provenance',
    'import_staging','import_source_map','approval_record','portal_request','claim_note',
    'finance_annotation','automation_preview_run','custom_field_backfill','calendar_event',
    'support_ticket','mitigation_request','client_record','policyholder_record','property_record',
    'policy_record','claim_record','task_record','task_checklist_record','mortgage_record',
    'audit_event','staff_session','portal_session','stepup_challenge','oidc_login_transaction',
    'rate_limit_window'
  ));

COMMIT;
