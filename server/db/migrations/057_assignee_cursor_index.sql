BEGIN;

CREATE INDEX memberships_active_agency_role_id_idx
  ON memberships(agency_id, role, id)
  WHERE status = 'active';

COMMIT;
