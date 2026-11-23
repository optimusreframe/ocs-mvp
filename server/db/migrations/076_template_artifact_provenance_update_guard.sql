BEGIN;

CREATE OR REPLACE FUNCTION require_template_artifact_provenance() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    IF TG_OP='UPDATE' AND OLD.document_type IS NOT DISTINCT FROM NEW.document_type THEN
      RETURN NULL;
    END IF;
    IF NEW.document_type='generated_template' AND NOT EXISTS (
      SELECT 1 FROM document_template_artifact_sources source
      WHERE source.agency_id=NEW.agency_id AND source.document_id=NEW.id
    ) THEN
      RAISE EXCEPTION 'generated template documents require immutable template provenance'
        USING ERRCODE='23514';
    END IF;
    RETURN NULL;
  END
  $$;

DROP TRIGGER generated_template_provenance_required ON documents;

CREATE CONSTRAINT TRIGGER generated_template_provenance_required
  AFTER INSERT OR UPDATE ON documents
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION require_template_artifact_provenance();

COMMIT;
