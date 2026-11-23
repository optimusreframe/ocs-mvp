BEGIN;

DROP POLICY scanner_document_select_scope ON documents;
CREATE POLICY scanner_document_select_scope ON documents
  AS RESTRICTIVE FOR SELECT TO ocs_scanner
  USING (agency_id = app_current_agency() AND status = 'quarantined' AND scan_status = 'pending');

COMMIT;
