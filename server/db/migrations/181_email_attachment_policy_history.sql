BEGIN;

CREATE TABLE agency_email_attachment_policy_history (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  enabled boolean NOT NULL,
  allowed_media_types text[] NOT NULL,
  max_attachment_bytes integer NOT NULL CHECK (max_attachment_bytes BETWEEN 1 AND 10485760),
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,version),
  CHECK (cardinality(allowed_media_types) BETWEEN 1 AND 3),
  CHECK (allowed_media_types <@ ARRAY['application/pdf','image/jpeg','image/png']::text[]),
  CHECK (array_position(allowed_media_types,NULL) IS NULL)
);
ALTER TABLE agency_email_attachment_policy_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_email_attachment_policy_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_email_attachment_policy_history
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT ON agency_email_attachment_policy_history TO ocs_app;

INSERT INTO agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,max_attachment_bytes,changed_by,changed_at)
SELECT agency_id,version,enabled,allowed_media_types,max_attachment_bytes,updated_by,updated_at
FROM agency_email_attachment_policies;

CREATE FUNCTION app_capture_email_attachment_policy_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,max_attachment_bytes,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.allowed_media_types,NEW.max_attachment_bytes,NEW.updated_by,NEW.updated_at);
  ELSIF OLD.enabled IS DISTINCT FROM NEW.enabled
    OR OLD.allowed_media_types IS DISTINCT FROM NEW.allowed_media_types
    OR OLD.max_attachment_bytes IS DISTINCT FROM NEW.max_attachment_bytes THEN
    INSERT INTO public.agency_email_attachment_policy_history(agency_id,version,enabled,allowed_media_types,max_attachment_bytes,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.enabled,NEW.allowed_media_types,NEW.max_attachment_bytes,NEW.updated_by,NEW.updated_at);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_email_attachment_policy_history() FROM PUBLIC;
CREATE TRIGGER agency_email_attachment_policy_history_insert
AFTER INSERT ON agency_email_attachment_policies FOR EACH ROW EXECUTE FUNCTION app_capture_email_attachment_policy_history();
CREATE TRIGGER agency_email_attachment_policy_history_update
AFTER UPDATE OF enabled,allowed_media_types,max_attachment_bytes ON agency_email_attachment_policies FOR EACH ROW EXECUTE FUNCTION app_capture_email_attachment_policy_history();

CREATE FUNCTION reject_agency_email_attachment_policy_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'email attachment policy history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_email_attachment_policy_history_mutation() FROM PUBLIC;
CREATE TRIGGER agency_email_attachment_policy_history_immutable
BEFORE UPDATE OR DELETE ON agency_email_attachment_policy_history FOR EACH ROW EXECUTE FUNCTION reject_agency_email_attachment_policy_history_mutation();

COMMIT;
