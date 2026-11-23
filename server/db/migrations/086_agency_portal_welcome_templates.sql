BEGIN;

CREATE TABLE agency_portal_welcome_templates (
  agency_id uuid PRIMARY KEY REFERENCES agencies(id),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE agency_portal_welcome_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_portal_welcome_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_portal_welcome_templates
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON agency_portal_welcome_templates TO ocs_app;

COMMIT;
