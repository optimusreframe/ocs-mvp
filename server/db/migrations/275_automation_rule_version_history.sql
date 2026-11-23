BEGIN;

CREATE TABLE agency_automation_rule_versions (
  agency_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  trigger text NOT NULL CHECK (trigger IN ('claim.created','claim.stage_changed','task.created','task.status_changed')),
  conditions jsonb NOT NULL CHECK (jsonb_typeof(conditions)='array' AND octet_length(conditions::text)<=8192),
  actions jsonb NOT NULL CHECK (jsonb_typeof(actions)='array' AND jsonb_array_length(actions) BETWEEN 1 AND 5 AND octet_length(actions::text)<=8192),
  status text NOT NULL CHECK (status IN ('draft','active','paused','archived')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,rule_id,version),
  FOREIGN KEY (agency_id,rule_id) REFERENCES agency_automation_rules(agency_id,id) ON DELETE CASCADE
);

CREATE INDEX agency_automation_rule_versions_listing_idx
  ON agency_automation_rule_versions(agency_id,rule_id,version DESC);

ALTER TABLE agency_automation_rule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_automation_rule_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_automation_rule_versions
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT ON agency_automation_rule_versions TO ocs_app;

INSERT INTO agency_automation_rule_versions(agency_id,rule_id,version,name,trigger,conditions,actions,status,created_by,created_at)
SELECT agency_id,id,version,name,trigger,conditions,actions,status,updated_by,updated_at
FROM agency_automation_rules;

COMMENT ON TABLE agency_automation_rule_versions IS
  'Tenant-scoped immutable snapshots of automation rule revisions; rollback creates a new draft revision.';

COMMIT;
