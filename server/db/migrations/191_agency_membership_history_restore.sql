BEGIN;

CREATE TABLE agency_membership_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  display_label text,
  role text NOT NULL CHECK (role IN ('agency_admin','adjuster','assistant','accounting')),
  status text NOT NULL CHECK (status IN ('active','suspended','revoked')),
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,membership_id,version),
  FOREIGN KEY (agency_id,membership_id) REFERENCES memberships(agency_id,id) ON DELETE CASCADE,
  CHECK (display_label IS NULL OR (length(display_label) BETWEEN 1 AND 120 AND btrim(display_label)=display_label AND display_label !~ '[[:cntrl:]]'))
);
ALTER TABLE agency_membership_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_membership_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_membership_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_membership_history TO ocs_app;

INSERT INTO agency_membership_history(agency_id,membership_id,version,display_label,role,status,changed_by,changed_at)
SELECT agency_id,id,version,display_label,role,status,NULL,updated_at FROM memberships;

CREATE FUNCTION app_capture_agency_membership_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; tracked_changed boolean;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  tracked_changed := TG_OP='INSERT' OR ROW(NEW.display_label,NEW.role,NEW.status) IS DISTINCT FROM ROW(OLD.display_label,OLD.role,OLD.status);
  IF TG_OP='UPDATE' AND actor_id IS NOT NULL AND NEW.version<OLD.version THEN
    RAISE EXCEPTION 'membership versions cannot decrease' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND actor_id IS NOT NULL AND tracked_changed AND NEW.version<=OLD.version THEN
    RAISE EXCEPTION 'membership changes require a new version' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' OR NEW.version>OLD.version THEN
    INSERT INTO public.agency_membership_history(agency_id,membership_id,version,display_label,role,status,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.id,NEW.version,NEW.display_label,NEW.role,NEW.status,actor_id,COALESCE(NEW.updated_at,clock_timestamp()));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_agency_membership_history() FROM PUBLIC;
CREATE TRIGGER agency_membership_history_insert AFTER INSERT ON memberships
  FOR EACH ROW EXECUTE FUNCTION app_capture_agency_membership_history();
CREATE TRIGGER agency_membership_history_update AFTER UPDATE OF display_label,role,status,version ON memberships
  FOR EACH ROW EXECUTE FUNCTION app_capture_agency_membership_history();

CREATE FUNCTION reject_agency_membership_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'agency membership history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_membership_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_membership_history_immutable BEFORE UPDATE OR DELETE ON agency_membership_history
  FOR EACH ROW EXECUTE FUNCTION reject_agency_membership_history_mutation();

COMMIT;
