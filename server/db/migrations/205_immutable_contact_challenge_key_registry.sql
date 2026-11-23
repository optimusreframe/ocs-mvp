BEGIN;

CREATE TABLE contact_challenge_key_registry (
  key_id text PRIMARY KEY CHECK (key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  key_commitment bytea NOT NULL CHECK (octet_length(key_commitment)=32),
  registered_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON contact_challenge_key_registry FROM PUBLIC,ocs_app;

CREATE FUNCTION app_reject_contact_challenge_key_registry_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'contact key registry entries are immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION app_reject_contact_challenge_key_registry_mutation() FROM PUBLIC;
CREATE TRIGGER contact_challenge_key_registry_immutable
  BEFORE UPDATE OR DELETE ON contact_challenge_key_registry
  FOR EACH ROW EXECUTE FUNCTION app_reject_contact_challenge_key_registry_mutation();

COMMENT ON TABLE contact_challenge_key_registry IS
  'Platform-level registry of SHA-256 commitments for 256-bit random contact HMAC keys. Key bytes are never stored; IDs are permanent and rows cannot be updated or deleted.';

ALTER TABLE agency_retention_policy_drafts DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts ADD CONSTRAINT agency_retention_policy_drafts_data_class_check
  CHECK (data_class IN (
    'idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job','policy_extraction_draft',
    'claim_document_extraction_draft','document_metadata','document_blob','document_template_provenance','import_staging',
    'import_source_map','approval_record','portal_request','claim_note','finance_annotation','automation_preview_run',
    'custom_field_backfill','calendar_event','support_ticket','mitigation_request','client_record','policyholder_record',
    'property_record','policy_record','claim_record','task_record','task_checklist_record','mortgage_record',
    'portal_identity_binding','mitigation_identity_binding','mitigation_share_record','auth_principal','auth_identity_binding',
    'agency_record','auth_session','worker_identity','platform_operator','platform_operator_event','support_access_grant',
    'support_access_grant_event','support_access_grant_idempotency','audit_event','staff_session','portal_session',
    'stepup_challenge','portal_delivery_outbox','client_contact_verification_challenge','cryptographic_key_registry','oidc_login_transaction',
    'rate_limit_window','relationship_history','configuration_history','adjuster_license_record','agency_configuration',
    'agency_membership','claim_relationship_record','claim_workflow','communication_match','finance_source_mirror',
    'mitigation_partner_record','retention_policy_draft'
  ));

COMMIT;
