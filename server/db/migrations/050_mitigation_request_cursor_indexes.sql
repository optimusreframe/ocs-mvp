CREATE INDEX mitigation_requests_claim_cursor_idx
  ON mitigation_requests(agency_id, claim_id, created_at DESC, id DESC);

CREATE INDEX mitigation_requests_partner_claim_cursor_idx
  ON mitigation_requests(agency_id, partner_id, claim_id, created_at DESC, id DESC);
