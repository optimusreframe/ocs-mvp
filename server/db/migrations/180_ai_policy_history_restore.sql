BEGIN;

CREATE TABLE agency_ai_policy_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings)='object' AND octet_length(settings::text)<=4096),
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,version)
);
ALTER TABLE agency_ai_policy_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_ai_policy_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_ai_policy_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_ai_policy_history TO ocs_app;

INSERT INTO agency_ai_policy_history(agency_id,version,settings,changed_by,changed_at)
SELECT agency_id,version,settings,updated_by,updated_at FROM agency_ai_policies;

CREATE FUNCTION app_capture_ai_policy_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.agency_ai_policy_history(agency_id,version,settings,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.settings,NEW.updated_by,NEW.updated_at);
  ELSIF OLD.settings IS DISTINCT FROM NEW.settings THEN
    INSERT INTO public.agency_ai_policy_history(agency_id,version,settings,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.settings,NEW.updated_by,NEW.updated_at);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_ai_policy_history() FROM PUBLIC;
CREATE TRIGGER agency_ai_policy_history_insert
AFTER INSERT ON agency_ai_policies FOR EACH ROW EXECUTE FUNCTION app_capture_ai_policy_history();
CREATE TRIGGER agency_ai_policy_history_update
AFTER UPDATE OF settings ON agency_ai_policies FOR EACH ROW EXECUTE FUNCTION app_capture_ai_policy_history();

CREATE FUNCTION reject_agency_ai_policy_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- A hard deletion of an agency is the only lifecycle operation that may
  -- cascade history removal. Direct row deletion remains rejected.
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'AI policy history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_ai_policy_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_ai_policy_history_immutable
BEFORE UPDATE OR DELETE ON agency_ai_policy_history FOR EACH ROW EXECUTE FUNCTION reject_agency_ai_policy_history_mutation();

ALTER TABLE agency_retention_policy_drafts
  DROP CONSTRAINT agency_retention_policy_drafts_data_class_check;
ALTER TABLE agency_retention_policy_drafts
  ADD CONSTRAINT agency_retention_policy_drafts_data_class_check
  CHECK (data_class IN (
    'idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job',
    'policy_extraction_draft','document_metadata','document_blob','document_template_provenance',
    'import_staging','import_source_map','approval_record','portal_request','claim_note',
    'finance_annotation','automation_preview_run','custom_field_backfill','calendar_event',
    'support_ticket','mitigation_request','client_record','policyholder_record','property_record',
    'policy_record','claim_record','task_record','task_checklist_record','mortgage_record',
    'portal_identity_binding','mitigation_identity_binding','mitigation_share_record',
    'auth_principal','auth_identity_binding','agency_record','auth_session','worker_identity',
    'platform_operator','platform_operator_event','support_access_grant','support_access_grant_event',
    'support_access_grant_idempotency','audit_event','staff_session','portal_session',
    'stepup_challenge','oidc_login_transaction','rate_limit_window','relationship_history',
    'configuration_history'
  ));

COMMIT;
