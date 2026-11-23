BEGIN;

ALTER TABLE documents
  ADD COLUMN scan_attempts integer NOT NULL DEFAULT 0 CHECK (scan_attempts >= 0),
  ADD COLUMN scan_lease_token uuid,
  ADD COLUMN scan_lease_until timestamptz,
  ADD COLUMN scan_retry_after timestamptz;

ALTER TABLE documents
  ADD CONSTRAINT documents_scan_lease_pair CHECK ((scan_lease_token IS NULL) = (scan_lease_until IS NULL));

CREATE INDEX documents_scan_queue_idx
  ON documents (agency_id, scan_retry_after, updated_at, id)
  WHERE status='quarantined' AND scan_status='pending';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_scanner') THEN
    CREATE ROLE ocs_scanner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
      PASSWORD NULL;
  END IF;
END
$$;

ALTER ROLE ocs_scanner NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
  PASSWORD NULL;
GRANT USAGE ON SCHEMA public TO ocs_scanner;
GRANT SELECT (id, agency_id, storage_key, content_sha256, status, scan_status, content_version, scan_attempts, scan_lease_token, scan_lease_until, scan_retry_after, updated_at)
  ON documents TO ocs_scanner;
GRANT UPDATE (status, scan_status, content_version, updated_at, scan_attempts, scan_lease_token, scan_lease_until, scan_retry_after)
  ON documents TO ocs_scanner;
GRANT INSERT (id, agency_id, actor_id, event_type, object_type, object_id, result, changes, request_id)
  ON audit_events TO ocs_scanner;

CREATE POLICY scanner_document_select_scope ON documents
  AS RESTRICTIVE FOR SELECT TO ocs_scanner
  USING (agency_id=app_current_agency() AND (
    (status='quarantined' AND scan_status IN ('pending','rejected')) OR
    (status='available_internal' AND scan_status='clean')
  ));
CREATE POLICY scanner_document_update_scope ON documents
  AS RESTRICTIVE FOR UPDATE TO ocs_scanner
  USING (agency_id=app_current_agency() AND status='quarantined' AND scan_status='pending')
  WITH CHECK (true);

CREATE FUNCTION enforce_scanner_document_transition() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    IF current_user='ocs_app' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.status<>'metadata_only' OR NEW.scan_status<>'not_uploaded' OR NEW.visibility<>'internal' THEN
          RAISE EXCEPTION 'web application may register metadata only' USING ERRCODE='42501';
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

CREATE TRIGGER documents_scanner_transition_guard
  BEFORE INSERT OR UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION enforce_scanner_document_transition();

CREATE POLICY scanner_audit_scope ON audit_events
  AS RESTRICTIVE FOR INSERT TO ocs_scanner
  WITH CHECK (agency_id=app_current_agency() AND actor_id='00000000-0000-4000-8000-000000000018');

COMMENT ON ROLE ocs_scanner IS 'Local development only; restricted document scan worker. Replace with managed workload identity before production.';
COMMENT ON COLUMN documents.scan_lease_token IS 'Short-lived local scanner worker lease; never controlled by web actors.';

COMMIT;
