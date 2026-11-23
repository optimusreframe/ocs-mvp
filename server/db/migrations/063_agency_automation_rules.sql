BEGIN;

ALTER TABLE agency_role_capabilities
  DROP CONSTRAINT agency_role_capabilities_capabilities_check;
ALTER TABLE agency_role_capabilities
  ADD CONSTRAINT agency_role_capabilities_capabilities_check
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign',
    'tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','documents.publish','documents.extract','documents.review_extraction',
    'portal_requests.read','portal_requests.write','mitigation_requests.read','mitigation_requests.write',
    'mitigation_shares.manage','approvals.read','approvals.write','activity.read','automations.manage'
  ]::text[]);

CREATE TABLE agency_automation_rules (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  trigger text NOT NULL CHECK (trigger IN ('claim.created','claim.stage_changed','task.created','task.status_changed')),
  conditions jsonb NOT NULL CHECK (jsonb_typeof(conditions)='array' AND octet_length(conditions::text)<=8192),
  actions jsonb NOT NULL CHECK (jsonb_typeof(actions)='array' AND jsonb_array_length(actions) BETWEEN 1 AND 5 AND octet_length(actions::text)<=8192),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','paused','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id)
);

CREATE INDEX agency_automation_rules_listing_idx
  ON agency_automation_rules(agency_id,status,updated_at DESC,id);

ALTER TABLE agency_automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_automation_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_automation_rules
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_automation_rules TO ocs_app;

COMMENT ON TABLE agency_automation_rules IS
  'Tenant-scoped, versioned automation rule drafts. No scheduler or automatic side effects are enabled.';

COMMIT;
