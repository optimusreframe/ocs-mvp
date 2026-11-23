BEGIN;

CREATE TABLE agency_email_attachment_policies (
  agency_id uuid PRIMARY KEY REFERENCES agencies(id),
  enabled boolean NOT NULL DEFAULT false,
  allowed_media_types text[] NOT NULL DEFAULT ARRAY['application/pdf','image/jpeg','image/png']::text[],
  max_attachment_bytes integer NOT NULL DEFAULT 5242880 CHECK (max_attachment_bytes BETWEEN 1 AND 10485760),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(allowed_media_types) BETWEEN 1 AND 3),
  CHECK (allowed_media_types <@ ARRAY['application/pdf','image/jpeg','image/png']::text[]),
  CHECK (array_position(allowed_media_types,NULL) IS NULL)
);

ALTER TABLE agency_email_attachment_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_email_attachment_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_email_attachment_policies
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_email_attachment_policies TO ocs_app;

COMMENT ON TABLE agency_email_attachment_policies IS
  'Tenant-scoped allowlist for a future incoming-email attachment processor; disabled by default and does not connect to mail services.';

COMMIT;
