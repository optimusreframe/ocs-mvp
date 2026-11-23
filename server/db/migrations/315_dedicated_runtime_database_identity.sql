BEGIN;

-- Provisioning inserts one immutable marker into each agency-dedicated database.
-- The API verifies this marker against the signed deployment manifest before startup.
CREATE TABLE ocs_runtime_identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  agency_id uuid NOT NULL UNIQUE REFERENCES agencies(id) ON DELETE RESTRICT,
  database_resource_id text NOT NULL CHECK (
    database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND position('..' IN database_resource_id) = 0
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION reject_ocs_runtime_identity_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'runtime database identity is immutable' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER ocs_runtime_identity_immutable
  BEFORE UPDATE OR DELETE ON ocs_runtime_identity
  FOR EACH ROW EXECUTE FUNCTION reject_ocs_runtime_identity_mutation();

ALTER TABLE ocs_runtime_identity ENABLE ROW LEVEL SECURITY;
ALTER TABLE ocs_runtime_identity FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ocs_runtime_identity
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());

REVOKE ALL ON ocs_runtime_identity FROM PUBLIC;
REVOKE ALL ON FUNCTION reject_ocs_runtime_identity_mutation() FROM PUBLIC;
GRANT SELECT ON ocs_runtime_identity TO ocs_app;

COMMIT;
