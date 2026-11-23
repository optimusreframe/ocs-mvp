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
    'mitigation_shares.manage','approvals.read','approvals.write','activity.read','automations.manage','workflows.manage',
    'documents.templates.manage'
  ]::text[]);

CREATE TABLE agency_document_template_drafts (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  document_type text NOT NULL CHECK (document_type ~ '^[a-z][a-z0-9_-]{0,39}$'),
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 20000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','archived')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id)
);

CREATE INDEX agency_document_template_drafts_listing_idx
  ON agency_document_template_drafts(agency_id,status,updated_at DESC,id);
ALTER TABLE agency_document_template_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_document_template_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_document_template_drafts
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_document_template_drafts TO ocs_app;

COMMENT ON TABLE agency_document_template_drafts IS
  'Tenant-scoped plain-text document template proposals. Preview uses fixed synthetic values; no document is generated or distributed.';

COMMIT;
