BEGIN;

CREATE OR REPLACE FUNCTION enforce_scanner_document_transition() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    IF current_user='ocs_app' THEN
      IF TG_OP='INSERT' THEN
        IF NOT (
          (NEW.status='metadata_only' AND NEW.scan_status='not_uploaded' AND NEW.visibility='internal') OR
          (NEW.document_type='policy_source' AND NEW.status='quarantined' AND NEW.scan_status='pending'
            AND NEW.visibility='internal' AND NEW.classification='internal'
            AND NEW.storage_key IS NOT NULL AND NEW.content_sha256 IS NOT NULL AND NEW.byte_size>0)
        ) THEN
          RAISE EXCEPTION 'web application may register metadata only or a quarantined internal policy upload'
            USING ERRCODE='42501';
        END IF;
      ELSE
        IF NEW.scan_status IN ('clean','rejected') OR NEW.status='available_internal' THEN
          RAISE EXCEPTION 'web application cannot set scanner results' USING ERRCODE='42501';
        END IF;
        IF NEW.scan_status<>OLD.scan_status AND NOT (OLD.scan_status='not_uploaded' AND NEW.scan_status='pending' AND NEW.status='quarantined') THEN
          RAISE EXCEPTION 'web application cannot change scan state' USING ERRCODE='42501';
        END IF;
      END IF;
    END IF;
    IF current_user='ocs_scanner' THEN
      IF TG_OP='INSERT' OR OLD.agency_id<>NEW.agency_id OR OLD.status<>'quarantined' OR OLD.scan_status<>'pending' THEN
        RAISE EXCEPTION 'scanner may update only pending quarantined content' USING ERRCODE='42501';
      END IF;
      IF NOT ((NEW.status='quarantined' AND NEW.scan_status IN ('pending','rejected')) OR
              (NEW.status='available_internal' AND NEW.scan_status='clean')) THEN
        RAISE EXCEPTION 'scanner transition is not allowed' USING ERRCODE='42501';
      END IF;
    END IF;
    RETURN NEW;
  END
  $$;

DROP TRIGGER documents_scanner_transition_guard ON documents;
CREATE TRIGGER documents_scanner_transition_guard
  BEFORE INSERT OR UPDATE OF status, scan_status ON documents
  FOR EACH ROW EXECUTE FUNCTION enforce_scanner_document_transition();

COMMIT;
