BEGIN;

ALTER TABLE agency_access_policies
  ADD COLUMN mortgage_visibility text NOT NULL DEFAULT 'hidden'
    CHECK (mortgage_visibility IN ('visible', 'hidden'));

CREATE TABLE property_mortgages (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  property_id uuid NOT NULL,
  lender_name text NOT NULL CHECK (length(lender_name) BETWEEN 1 AND 160),
  loan_status text NOT NULL DEFAULT 'unknown'
    CHECK (loan_status IN ('active', 'paid_off', 'unknown')),
  escrow_status text NOT NULL DEFAULT 'unknown'
    CHECK (escrow_status IN ('escrowed', 'not_escrowed', 'unknown')),
  last_verified_on date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, id),
  FOREIGN KEY (agency_id, property_id) REFERENCES properties(agency_id, id)
);

CREATE INDEX property_mortgages_agency_property_idx
  ON property_mortgages(agency_id, property_id, status, id);

ALTER TABLE property_mortgages ENABLE ROW LEVEL SECURITY;
ALTER TABLE property_mortgages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON property_mortgages
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON property_mortgages TO ocs_app;

COMMIT;
