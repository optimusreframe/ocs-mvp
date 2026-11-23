CREATE INDEX policyholders_client_name_cursor_idx
  ON policyholders(agency_id, client_id, display_name, id)
  WHERE status='active';
