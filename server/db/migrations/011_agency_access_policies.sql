BEGIN;

CREATE TABLE agency_access_policies (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  role text NOT NULL CHECK (role IN ('adjuster', 'assistant')),
  client_scope text NOT NULL DEFAULT 'assigned_or_created'
    CHECK (client_scope IN ('assigned_or_created', 'agency_wide')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, role)
);

ALTER TABLE agency_access_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_access_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_access_policies
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON agency_access_policies TO ocs_app;

COMMIT;
