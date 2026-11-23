BEGIN;

CREATE TABLE claim_relationship_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  relation_type text NOT NULL CHECK (relation_type IN ('claim_policyholder','email_claim_match','phone_claim_match')),
  source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 128),
  previous_claim_id uuid,
  next_claim_id uuid,
  policyholder_id uuid,
  change_kind text NOT NULL CHECK (change_kind IN ('linked','unlinked','associated','cleared','reassigned')),
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((relation_type='claim_policyholder' AND policyholder_id IS NOT NULL AND source_key=policyholder_id::text)
      OR (relation_type='email_claim_match' AND policyholder_id IS NULL AND source_key ~ '^email-demo-[a-z0-9-]{1,48}$')
      OR (relation_type='phone_claim_match' AND policyholder_id IS NULL AND source_key ~ '^phone-demo-[a-z0-9-]{1,48}$')),
  CHECK (previous_claim_id IS DISTINCT FROM next_claim_id),
  CHECK ((change_kind='linked' AND relation_type='claim_policyholder' AND previous_claim_id IS NULL AND next_claim_id IS NOT NULL)
      OR (change_kind='unlinked' AND relation_type='claim_policyholder' AND previous_claim_id IS NOT NULL AND next_claim_id IS NULL)
      OR (change_kind='associated' AND relation_type IN ('email_claim_match','phone_claim_match') AND next_claim_id IS NOT NULL)
      OR (change_kind='cleared' AND relation_type IN ('email_claim_match','phone_claim_match') AND previous_claim_id IS NOT NULL AND next_claim_id IS NULL)
      OR (change_kind='reassigned' AND relation_type IN ('email_claim_match','phone_claim_match') AND previous_claim_id IS NOT NULL AND next_claim_id IS NOT NULL))
);

CREATE INDEX claim_relationship_history_previous_claim_idx
  ON claim_relationship_history(agency_id,previous_claim_id,id DESC);
CREATE INDEX claim_relationship_history_next_claim_idx
  ON claim_relationship_history(agency_id,next_claim_id,id DESC);
ALTER TABLE claim_relationship_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_relationship_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_relationship_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON claim_relationship_history TO ocs_app;

CREATE FUNCTION ocs_capture_claim_relationship_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  history_agency uuid;
  relation text;
  source text;
  old_claim uuid;
  new_claim uuid;
  holder uuid;
  kind text;
  actor uuid;
BEGIN
  actor := NULLIF(current_setting('ocs.actor_id',true),'')::uuid;
  IF TG_TABLE_NAME='claim_policyholders' THEN
    IF TG_OP='INSERT' THEN
      history_agency:=NEW.agency_id;relation:='claim_policyholder';source:=NEW.policyholder_id::text;new_claim:=NEW.claim_id;holder:=NEW.policyholder_id;kind:='linked';
    ELSE
      history_agency:=OLD.agency_id;relation:='claim_policyholder';source:=OLD.policyholder_id::text;old_claim:=OLD.claim_id;holder:=OLD.policyholder_id;kind:='unlinked';
    END IF;
  ELSIF TG_TABLE_NAME='email_claim_matches' OR TG_TABLE_NAME='phone_claim_matches' THEN
    relation:=CASE WHEN TG_TABLE_NAME='email_claim_matches' THEN 'email_claim_match' ELSE 'phone_claim_match' END;
    IF TG_OP='INSERT' THEN
      IF NEW.claim_id IS NULL THEN RETURN NEW; END IF;
      history_agency:=NEW.agency_id;
      IF TG_TABLE_NAME='email_claim_matches' THEN source:=NEW.source_message_id; ELSE source:=NEW.source_activity_id; END IF;
      new_claim:=NEW.claim_id;kind:='associated';
    ELSE
      IF OLD.claim_id IS NOT DISTINCT FROM NEW.claim_id THEN RETURN NEW; END IF;
      history_agency:=NEW.agency_id;
      IF TG_TABLE_NAME='email_claim_matches' THEN source:=NEW.source_message_id; ELSE source:=NEW.source_activity_id; END IF;
      old_claim:=OLD.claim_id;new_claim:=NEW.claim_id;
      kind:=CASE WHEN OLD.claim_id IS NULL THEN 'associated' WHEN NEW.claim_id IS NULL THEN 'cleared' ELSE 'reassigned' END;
      IF old_claim IS NULL AND new_claim IS NULL THEN RETURN NEW; END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported relationship history source';
  END IF;
  INSERT INTO public.claim_relationship_history(agency_id,relation_type,source_key,previous_claim_id,next_claim_id,policyholder_id,change_kind,changed_by)
  VALUES(history_agency,relation,source,old_claim,new_claim,holder,kind,actor);
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION ocs_capture_claim_relationship_history() FROM PUBLIC;

CREATE TRIGGER claim_policyholders_relationship_history
  AFTER INSERT OR DELETE ON claim_policyholders
  FOR EACH ROW EXECUTE FUNCTION ocs_capture_claim_relationship_history();
CREATE TRIGGER email_claim_matches_relationship_history_insert
  AFTER INSERT ON email_claim_matches
  FOR EACH ROW EXECUTE FUNCTION ocs_capture_claim_relationship_history();
CREATE TRIGGER email_claim_matches_relationship_history_update
  AFTER UPDATE OF claim_id ON email_claim_matches
  FOR EACH ROW EXECUTE FUNCTION ocs_capture_claim_relationship_history();
CREATE TRIGGER phone_claim_matches_relationship_history_insert
  AFTER INSERT ON phone_claim_matches
  FOR EACH ROW EXECUTE FUNCTION ocs_capture_claim_relationship_history();
CREATE TRIGGER phone_claim_matches_relationship_history_update
  AFTER UPDATE OF claim_id ON phone_claim_matches
  FOR EACH ROW EXECUTE FUNCTION ocs_capture_claim_relationship_history();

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
    'stepup_challenge','oidc_login_transaction','rate_limit_window','relationship_history'
  ));

COMMIT;
