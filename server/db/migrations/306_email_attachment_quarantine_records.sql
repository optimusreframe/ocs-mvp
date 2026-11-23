BEGIN;

CREATE TABLE agency_email_attachment_quarantines (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('policy_documents','estimates','photos','invoices','correspondence','other')),
  file_name text NOT NULL CHECK (file_name IN ('policy-demo.pdf','estimate-demo.pdf','photo-demo.jpg','invoice-demo.pdf','correspondence-demo.pdf','other-demo.pdf')),
  media_type text NOT NULL CHECK (media_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 0 AND 10485760),
  policy_version integer NOT NULL CHECK (policy_version>0),
  policy_accepted boolean NOT NULL DEFAULT true CHECK (policy_accepted),
  status text NOT NULL CHECK (status IN ('quarantine_pending_simulation','scanner_clean_simulated','scanner_rejected_simulated','classification_draft','classification_approved_local','classification_rejected_local','deleted_local')),
  scanner_result text NOT NULL DEFAULT 'not_run' CHECK (scanner_result IN ('not_run','clean','rejected')),
  scanner_evidence text NOT NULL DEFAULT 'none' CHECK (scanner_evidence IN ('none','simulation_only')),
  classification_draft_status text CHECK (classification_draft_status IS NULL OR classification_draft_status IN ('pending_human_review','approved_local','rejected_local')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  terminal_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  contains_file_bytes boolean NOT NULL DEFAULT false CHECK (contains_file_bytes=false),
  external_services boolean NOT NULL DEFAULT false CHECK (external_services=false),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,policy_version) REFERENCES agency_email_attachment_policy_history(agency_id,version) ON DELETE RESTRICT,
  CHECK ((status='quarantine_pending_simulation' AND scanner_result='not_run' AND scanner_evidence='none' AND classification_draft_status IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND terminal_at IS NULL)
    OR (status='scanner_clean_simulated' AND scanner_result='clean' AND scanner_evidence='simulation_only' AND classification_draft_status IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND terminal_at IS NULL)
    OR (status='scanner_rejected_simulated' AND scanner_result='rejected' AND scanner_evidence='simulation_only' AND classification_draft_status IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND terminal_at IS NOT NULL)
    OR (status='classification_draft' AND scanner_result='clean' AND scanner_evidence='simulation_only' AND classification_draft_status='pending_human_review' AND reviewed_by IS NULL AND reviewed_at IS NULL AND terminal_at IS NULL)
    OR (status='classification_approved_local' AND scanner_result='clean' AND scanner_evidence='simulation_only' AND classification_draft_status='approved_local' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND terminal_at IS NOT NULL)
    OR (status='classification_rejected_local' AND scanner_result='clean' AND scanner_evidence='simulation_only' AND classification_draft_status='rejected_local' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND terminal_at IS NOT NULL)
    OR (status='deleted_local' AND terminal_at IS NOT NULL))
);
CREATE INDEX agency_email_attachment_quarantine_list_idx
  ON agency_email_attachment_quarantines(agency_id,updated_at DESC,id DESC) WHERE status<>'deleted_local';
CREATE UNIQUE INDEX agency_email_attachment_quarantine_dedupe_idx
  ON agency_email_attachment_quarantines(agency_id,policy_version,category,file_name,media_type,size_bytes) WHERE status<>'deleted_local';
CREATE INDEX agency_email_attachment_quarantine_terminal_idx
  ON agency_email_attachment_quarantines(agency_id,terminal_at,id) WHERE terminal_at IS NOT NULL;

CREATE TABLE agency_email_attachment_quarantine_events (
  event_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  quarantine_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('created','scan_simulated_clean','scan_simulated_rejected','classification_draft_created','classification_approved','classification_rejected','deleted')),
  prior_status text CHECK (prior_status IS NULL OR prior_status IN ('quarantine_pending_simulation','scanner_clean_simulated','scanner_rejected_simulated','classification_draft','classification_approved_local','classification_rejected_local','deleted_local')),
  next_status text NOT NULL CHECK (next_status IN ('quarantine_pending_simulation','scanner_clean_simulated','scanner_rejected_simulated','classification_draft','classification_approved_local','classification_rejected_local','deleted_local')),
  prior_version integer,
  next_version integer NOT NULL CHECK (next_version>0),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (agency_id,quarantine_id) REFERENCES agency_email_attachment_quarantines(agency_id,id) ON DELETE RESTRICT,
  UNIQUE (agency_id,quarantine_id,next_version),
  CHECK ((event_type='created' AND prior_status IS NULL AND prior_version IS NULL AND next_status='quarantine_pending_simulation' AND next_version=1)
    OR (event_type='scan_simulated_clean' AND prior_status='quarantine_pending_simulation' AND next_status='scanner_clean_simulated' AND prior_version+1=next_version)
    OR (event_type='scan_simulated_rejected' AND prior_status='quarantine_pending_simulation' AND next_status='scanner_rejected_simulated' AND prior_version+1=next_version)
    OR (event_type='classification_draft_created' AND prior_status='scanner_clean_simulated' AND next_status='classification_draft' AND prior_version+1=next_version)
    OR (event_type='classification_approved' AND prior_status='classification_draft' AND next_status='classification_approved_local' AND prior_version+1=next_version)
    OR (event_type='classification_rejected' AND prior_status='classification_draft' AND next_status='classification_rejected_local' AND prior_version+1=next_version)
    OR (event_type='deleted' AND prior_status IN ('quarantine_pending_simulation','scanner_clean_simulated','scanner_rejected_simulated','classification_draft','classification_approved_local','classification_rejected_local') AND next_status='deleted_local' AND prior_version+1=next_version))
);
CREATE INDEX agency_email_attachment_quarantine_events_record_idx
  ON agency_email_attachment_quarantine_events(agency_id,quarantine_id,next_version);

ALTER TABLE agency_email_attachment_quarantines ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_email_attachment_quarantines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_email_attachment_quarantines
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
ALTER TABLE agency_email_attachment_quarantine_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_email_attachment_quarantine_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_email_attachment_quarantine_events
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_email_attachment_quarantines TO ocs_app;
GRANT SELECT,INSERT ON agency_email_attachment_quarantine_events TO ocs_app;
REVOKE UPDATE,DELETE,TRUNCATE ON agency_email_attachment_quarantine_events FROM ocs_app;

CREATE FUNCTION guard_agency_email_attachment_quarantine_update()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'attachment quarantine records are soft-deleted only' USING ERRCODE='55000'; END IF;
  IF NEW.id<>OLD.id OR NEW.agency_id<>OLD.agency_id OR NEW.category<>OLD.category OR NEW.file_name<>OLD.file_name
    OR NEW.media_type<>OLD.media_type OR NEW.size_bytes<>OLD.size_bytes OR NEW.policy_version<>OLD.policy_version
    OR NEW.policy_accepted<>OLD.policy_accepted OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at
    OR NEW.contains_file_bytes<>false OR NEW.external_services<>false OR NEW.version<>OLD.version+1 THEN
    RAISE EXCEPTION 'attachment quarantine metadata is immutable and transitions must be versioned' USING ERRCODE='55000';
  END IF;
  IF NOT ((OLD.status='quarantine_pending_simulation' AND NEW.status IN ('scanner_clean_simulated','scanner_rejected_simulated','deleted_local'))
    OR (OLD.status='scanner_clean_simulated' AND NEW.status IN ('classification_draft','deleted_local'))
    OR (OLD.status='scanner_rejected_simulated' AND NEW.status='deleted_local')
    OR (OLD.status='classification_draft' AND NEW.status IN ('classification_approved_local','classification_rejected_local','deleted_local'))
    OR (OLD.status IN ('classification_approved_local','classification_rejected_local') AND NEW.status='deleted_local')) THEN
    RAISE EXCEPTION 'attachment quarantine state transition is not allowed' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_agency_email_attachment_quarantine_update() FROM PUBLIC;
CREATE TRIGGER agency_email_attachment_quarantine_update_guard
BEFORE UPDATE OR DELETE ON agency_email_attachment_quarantines
FOR EACH ROW EXECUTE FUNCTION guard_agency_email_attachment_quarantine_update();

CREATE FUNCTION reject_agency_email_attachment_quarantine_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'attachment quarantine event history is append-only' USING ERRCODE='55000'; END $$;
REVOKE ALL ON FUNCTION reject_agency_email_attachment_quarantine_event_mutation() FROM PUBLIC;
CREATE TRIGGER agency_email_attachment_quarantine_events_immutable
BEFORE UPDATE OR DELETE ON agency_email_attachment_quarantine_events
FOR EACH ROW EXECUTE FUNCTION reject_agency_email_attachment_quarantine_event_mutation();

CREATE FUNCTION require_agency_email_attachment_quarantine_event()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.agency_email_attachment_quarantine_events event
    WHERE event.agency_id=NEW.agency_id AND event.quarantine_id=NEW.id AND event.next_version=NEW.version
      AND event.next_status=NEW.status) THEN
    RAISE EXCEPTION 'attachment quarantine state transition requires a matching append-only event' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION require_agency_email_attachment_quarantine_event() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER agency_email_attachment_quarantine_event_required
AFTER INSERT OR UPDATE ON agency_email_attachment_quarantines
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_agency_email_attachment_quarantine_event();

COMMENT ON TABLE agency_email_attachment_quarantines IS
  'Tenant-scoped synthetic metadata-only attachment review lifecycle. No file bytes, external services, or unreviewed customer data are accepted.';
COMMENT ON TABLE agency_email_attachment_quarantine_events IS
  'Append-only, tenant-scoped version transition history for synthetic attachment quarantine records.';

ALTER TABLE agency_retention_policy_drafts DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts ADD CONSTRAINT agency_retention_policy_drafts_data_class_check CHECK (data_class IN (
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
    'finance_source_mirror',
    'mitigation_partner_record',
    'retention_policy_draft',
    'email_attachment_quarantine'
  ));
ALTER TABLE agency_retention_holds DROP CONSTRAINT agency_retention_holds_data_class_check;
ALTER TABLE agency_retention_holds ADD CONSTRAINT agency_retention_holds_data_class_check CHECK (data_class=ANY(ARRAY[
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
    'finance_source_mirror',
    'mitigation_partner_record',
    'retention_policy_draft',
    'email_attachment_quarantine'
  ]::text[]));

COMMIT;
