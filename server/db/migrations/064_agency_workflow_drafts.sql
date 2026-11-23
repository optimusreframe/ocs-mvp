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
    'mitigation_shares.manage','approvals.read','approvals.write','activity.read','automations.manage','workflows.manage'
  ]::text[]);

CREATE TABLE agency_workflow_drafts (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  initial_stage text NOT NULL,
  stages jsonb NOT NULL CHECK (jsonb_typeof(stages)='array' AND octet_length(stages::text)<=24000),
  transitions jsonb NOT NULL CHECK (jsonb_typeof(transitions)='array' AND octet_length(transitions::text)<=24000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id)
);

CREATE INDEX agency_workflow_drafts_listing_idx
  ON agency_workflow_drafts(agency_id,status,created_at,id);
ALTER TABLE agency_workflow_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_workflow_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_workflow_drafts
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_workflow_drafts TO ocs_app;

COMMENT ON TABLE agency_workflow_drafts IS
  'Tenant-scoped editable workflow proposals. No publishing or claim runtime effect is enabled.';

COMMIT;
