CREATE INDEX memberships_active_user_agency_idx
  ON memberships(user_id, agency_id)
  INCLUDE (id, role)
  WHERE status='active';
