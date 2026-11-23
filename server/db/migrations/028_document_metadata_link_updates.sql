BEGIN;

-- Keep scanner state transitions protected while allowing the application to
-- link verified documents to newly created business records.
DROP TRIGGER documents_scanner_transition_guard ON documents;
CREATE TRIGGER documents_scanner_transition_guard
  BEFORE INSERT OR UPDATE OF status, scan_status ON documents
  FOR EACH ROW EXECUTE FUNCTION enforce_scanner_document_transition();

COMMIT;
