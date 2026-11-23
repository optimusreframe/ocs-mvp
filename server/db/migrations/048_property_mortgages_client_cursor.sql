BEGIN;

CREATE INDEX property_mortgages_agency_status_created_idx
  ON property_mortgages(agency_id, status, created_at DESC, id DESC);

COMMIT;
