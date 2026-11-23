CREATE INDEX portal_requests_claim_cursor_idx
  ON portal_requests(agency_id, claim_id, created_at DESC, id DESC);

CREATE INDEX portal_requests_policyholder_cursor_idx
  ON portal_requests(agency_id, policyholder_id, claim_id, created_at DESC, id DESC);
