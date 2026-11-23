BEGIN;

CREATE TABLE agency_portal_welcome_template_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,version)
);
ALTER TABLE agency_portal_welcome_template_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_portal_welcome_template_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_portal_welcome_template_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_portal_welcome_template_history TO ocs_app;

INSERT INTO agency_portal_welcome_template_history(agency_id,version,subject,body,changed_by,changed_at)
SELECT agency_id,version,subject,body,updated_by,updated_at FROM agency_portal_welcome_templates;

CREATE FUNCTION app_capture_welcome_template_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.agency_portal_welcome_template_history(agency_id,version,subject,body,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.subject,NEW.body,NEW.updated_by,NEW.updated_at);
  ELSIF OLD.subject IS DISTINCT FROM NEW.subject OR OLD.body IS DISTINCT FROM NEW.body THEN
    INSERT INTO public.agency_portal_welcome_template_history(agency_id,version,subject,body,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.subject,NEW.body,NEW.updated_by,NEW.updated_at);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_welcome_template_history() FROM PUBLIC;
CREATE TRIGGER agency_portal_welcome_template_history_insert
AFTER INSERT ON agency_portal_welcome_templates FOR EACH ROW EXECUTE FUNCTION app_capture_welcome_template_history();
CREATE TRIGGER agency_portal_welcome_template_history_update
AFTER UPDATE OF subject,body ON agency_portal_welcome_templates FOR EACH ROW EXECUTE FUNCTION app_capture_welcome_template_history();

CREATE FUNCTION reject_agency_portal_welcome_template_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'welcome template history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_portal_welcome_template_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_portal_welcome_template_history_immutable
BEFORE UPDATE OR DELETE ON agency_portal_welcome_template_history FOR EACH ROW EXECUTE FUNCTION reject_agency_portal_welcome_template_history_mutation();

COMMIT;
