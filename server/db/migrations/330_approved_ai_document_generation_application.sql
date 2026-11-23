BEGIN;

ALTER TABLE approval_requests
  ADD COLUMN applied_document_id uuid;

CREATE UNIQUE INDEX documents_agency_claim_document_scope_idx
  ON documents (agency_id, claim_id, id);

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_applied_document_scope_fk
  FOREIGN KEY (agency_id, claim_id, applied_document_id) REFERENCES documents(agency_id, claim_id, id);

CREATE UNIQUE INDEX approval_requests_applied_document_once_idx
  ON approval_requests (agency_id, applied_document_id)
  WHERE applied_document_id IS NOT NULL;

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_applied_document_state_check
  CHECK (
    applied_document_id IS NULL OR (
      status = 'approved'
      AND action_type = 'ai_proposal'
      AND claim_id IS NOT NULL
      AND preview->>'actionScope' = 'documentGeneration'
    )
  );

COMMENT ON COLUMN approval_requests.applied_document_id IS
  'Private claim document created only after an approved documentGeneration proposal is explicitly applied.';

COMMIT;
