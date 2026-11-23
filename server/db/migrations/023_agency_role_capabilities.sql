BEGIN;

CREATE TABLE agency_role_capabilities (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  role text NOT NULL CHECK (role IN ('adjuster','assistant','accounting')),
  capabilities text[] NOT NULL DEFAULT ARRAY[]::text[],
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,role),
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign',
    'tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','approvals.read','approvals.write','activity.read'
  ]::text[])
);

ALTER TABLE agency_role_capabilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_role_capabilities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_role_capabilities
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON agency_role_capabilities TO ocs_app;

INSERT INTO agency_role_capabilities(agency_id,role,capabilities,updated_by)
SELECT a.id, roles.role, roles.capabilities, a.id
FROM agencies a
CROSS JOIN (VALUES
  ('adjuster'::text,ARRAY['clients.read','clients.write','claims.read','claims.write','claims.assign','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','approvals.read','approvals.write','activity.read']::text[]),
  ('assistant'::text,ARRAY['clients.read','clients.write','claims.read','claims.write','tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write','documents.read','documents.write','approvals.read','approvals.write','activity.read']::text[]),
  ('accounting'::text,ARRAY['clients.read']::text[])
) AS roles(role,capabilities)
ON CONFLICT (agency_id,role) DO NOTHING;

COMMIT;
