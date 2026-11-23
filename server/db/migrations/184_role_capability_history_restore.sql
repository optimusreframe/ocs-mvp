BEGIN;

CREATE TABLE agency_role_capability_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('adjuster','assistant','accounting')),
  version integer NOT NULL CHECK (version > 0),
  capabilities text[] NOT NULL,
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,role,version)
);
ALTER TABLE agency_role_capability_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_role_capability_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_role_capability_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_role_capability_history TO ocs_app;

INSERT INTO agency_role_capability_history(agency_id,role,version,capabilities,changed_by,changed_at)
SELECT agency_id,role,version,capabilities,updated_by,updated_at FROM agency_role_capabilities;

CREATE FUNCTION app_capture_role_capability_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.version<OLD.version OR (NEW.capabilities IS DISTINCT FROM OLD.capabilities AND NEW.version<=OLD.version) THEN
      RAISE EXCEPTION 'role capability changes require a new version' USING ERRCODE='23514';
    END IF;
    IF NEW.version=OLD.version THEN RETURN NEW; END IF;
  END IF;
  INSERT INTO public.agency_role_capability_history(agency_id,role,version,capabilities,changed_by,changed_at)
  VALUES(NEW.agency_id,NEW.role,NEW.version,NEW.capabilities,NEW.updated_by,NEW.updated_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_role_capability_history() FROM PUBLIC;
CREATE TRIGGER agency_role_capability_history_insert AFTER INSERT ON agency_role_capabilities
  FOR EACH ROW EXECUTE FUNCTION app_capture_role_capability_history();
CREATE TRIGGER agency_role_capability_history_update AFTER UPDATE OF capabilities,version ON agency_role_capabilities
  FOR EACH ROW EXECUTE FUNCTION app_capture_role_capability_history();

CREATE FUNCTION reject_agency_role_capability_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'role capability history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_role_capability_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_role_capability_history_immutable BEFORE UPDATE OR DELETE
  ON agency_role_capability_history FOR EACH ROW EXECUTE FUNCTION reject_agency_role_capability_history_mutation();

COMMIT;
