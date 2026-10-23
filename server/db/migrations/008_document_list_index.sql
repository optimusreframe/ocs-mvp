BEGIN;

CREATE INDEX documents_agency_claim_created_id_idx
  ON documents (agency_id, claim_id, created_at DESC, id DESC);

COMMIT;
