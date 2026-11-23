BEGIN;

ALTER TABLE agency_portal_welcome_templates
  ADD COLUMN subject_es text,
  ADD COLUMN body_es text,
  ADD CONSTRAINT welcome_template_es_pair CHECK (
    (subject_es IS NULL AND body_es IS NULL) OR
    (subject_es IS NOT NULL AND body_es IS NOT NULL AND
      length(btrim(subject_es)) BETWEEN 1 AND 200 AND
      length(btrim(body_es)) BETWEEN 1 AND 4000)
  );

ALTER TABLE agency_portal_welcome_template_history
  ADD COLUMN subject_es text,
  ADD COLUMN body_es text,
  ADD CONSTRAINT welcome_template_history_es_pair CHECK (
    (subject_es IS NULL AND body_es IS NULL) OR
    (subject_es IS NOT NULL AND body_es IS NOT NULL AND
      length(btrim(subject_es)) BETWEEN 1 AND 200 AND
      length(btrim(body_es)) BETWEEN 1 AND 4000)
  );

CREATE OR REPLACE FUNCTION app_capture_welcome_template_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.agency_portal_welcome_template_history(agency_id,version,subject,body,subject_es,body_es,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.subject,NEW.body,NEW.subject_es,NEW.body_es,NEW.updated_by,NEW.updated_at);
  ELSIF OLD.subject IS DISTINCT FROM NEW.subject OR OLD.body IS DISTINCT FROM NEW.body
     OR OLD.subject_es IS DISTINCT FROM NEW.subject_es OR OLD.body_es IS DISTINCT FROM NEW.body_es THEN
    INSERT INTO public.agency_portal_welcome_template_history(agency_id,version,subject,body,subject_es,body_es,changed_by,changed_at)
    VALUES(NEW.agency_id,NEW.version,NEW.subject,NEW.body,NEW.subject_es,NEW.body_es,NEW.updated_by,NEW.updated_at);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app_capture_welcome_template_history() FROM PUBLIC;

DROP TRIGGER agency_portal_welcome_template_history_update ON agency_portal_welcome_templates;
CREATE TRIGGER agency_portal_welcome_template_history_update
AFTER UPDATE OF subject,body,subject_es,body_es ON agency_portal_welcome_templates
FOR EACH ROW EXECUTE FUNCTION app_capture_welcome_template_history();

COMMIT;
