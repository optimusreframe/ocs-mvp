CREATE INDEX approval_requests_agency_created_cursor_idx
  ON approval_requests(agency_id, created_at DESC, id DESC);
