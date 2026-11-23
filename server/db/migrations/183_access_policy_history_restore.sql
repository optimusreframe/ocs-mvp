BEGIN;

CREATE TABLE agency_access_policy_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('adjuster','assistant')),
  version integer NOT NULL CHECK (version > 0),
  client_scope text NOT NULL CHECK (client_scope IN ('assigned_or_created','agency_wide')),
  claim_scope text NOT NULL CHECK (claim_scope IN ('assigned_or_created','agency_wide')),
  task_scope text NOT NULL CHECK (task_scope IN ('assigned_or_created','agency_wide')),
  client_contact_visibility text NOT NULL CHECK (client_contact_visibility IN ('visible','hidden')),
  mortgage_visibility text NOT NULL CHECK (mortgage_visibility IN ('visible','hidden')),
  document_access text NOT NULL CHECK (document_access IN ('standard_only','all')),
  note_access text NOT NULL CHECK (note_access IN ('standard_only','all')),
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,role,version)
);

ALTER TABLE agency_access_policy_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_access_policy_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_access_policy_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_access_policy_history TO ocs_app;

INSERT INTO agency_access_policy_history(
  agency_id,role,version,client_scope,claim_scope,task_scope,
  client_contact_visibility,mortgage_visibility,document_access,note_access,changed_by,changed_at
)
SELECT agency_id,role,version,client_scope,claim_scope,task_scope,
  client_contact_visibility,mortgage_visibility,document_access,note_access,updated_by,updated_at
FROM agency_access_policies;

CREATE FUNCTION app_capture_access_policy_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE changed boolean := true;
        scopes_changed boolean := false;
BEGIN
  IF TG_OP='UPDATE' THEN
    scopes_changed := ROW(OLD.client_scope,OLD.claim_scope,OLD.task_scope,
        OLD.client_contact_visibility,OLD.mortgage_visibility,OLD.document_access,OLD.note_access)
      IS DISTINCT FROM ROW(NEW.client_scope,NEW.claim_scope,NEW.task_scope,
        NEW.client_contact_visibility,NEW.mortgage_visibility,NEW.document_access,NEW.note_access);
    IF NEW.version<OLD.version OR (scopes_changed AND NEW.version<=OLD.version) THEN
      RAISE EXCEPTION 'access policy scope changes require a new version' USING ERRCODE='23514';
    END IF;
    changed := NEW.version>OLD.version;
  END IF;
  IF changed THEN
    INSERT INTO public.agency_access_policy_history(
      agency_id,role,version,client_scope,claim_scope,task_scope,
      client_contact_visibility,mortgage_visibility,document_access,note_access,changed_by,changed_at
    ) VALUES (
      NEW.agency_id,NEW.role,NEW.version,NEW.client_scope,NEW.claim_scope,NEW.task_scope,
      NEW.client_contact_visibility,NEW.mortgage_visibility,NEW.document_access,NEW.note_access,NEW.updated_by,NEW.updated_at
    );
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_access_policy_history() FROM PUBLIC;
CREATE TRIGGER agency_access_policy_history_insert
AFTER INSERT ON agency_access_policies FOR EACH ROW EXECUTE FUNCTION app_capture_access_policy_history();
CREATE TRIGGER agency_access_policy_history_update
AFTER UPDATE OF client_scope,claim_scope,task_scope,client_contact_visibility,mortgage_visibility,document_access,note_access
ON agency_access_policies FOR EACH ROW EXECUTE FUNCTION app_capture_access_policy_history();

CREATE FUNCTION reject_agency_access_policy_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'access policy history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_access_policy_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_access_policy_history_immutable
BEFORE UPDATE OR DELETE ON agency_access_policy_history FOR EACH ROW EXECUTE FUNCTION reject_agency_access_policy_history_mutation();

COMMIT;
