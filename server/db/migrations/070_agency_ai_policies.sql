BEGIN;

CREATE TABLE agency_ai_policies (
  agency_id uuid PRIMARY KEY REFERENCES agencies(id),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(settings)='object' AND octet_length(settings::text)<=4096),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE agency_ai_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_ai_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_ai_policies
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_ai_policies TO ocs_app;

COMMENT ON TABLE agency_ai_policies IS
  'Tenant-scoped AI policy proposal and budget configuration. Provider connections and model execution remain disabled.';

COMMIT;
