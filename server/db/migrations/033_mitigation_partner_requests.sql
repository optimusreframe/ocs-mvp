BEGIN;

CREATE TABLE mitigation_partners (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  status text NOT NULL CHECK (status IN ('active','suspended','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,id)
);

CREATE TABLE claim_mitigation_partners (
  agency_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  partner_id uuid NOT NULL,
  shared_sections text[] NOT NULL DEFAULT ARRAY['work_order']::text[],
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,claim_id,partner_id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  FOREIGN KEY (agency_id,partner_id) REFERENCES mitigation_partners(agency_id,id),
  CHECK (cardinality(shared_sections) > 0),
  CHECK (shared_sections <@ ARRAY['work_order','documents','photos','schedule']::text[])
);

CREATE TABLE mitigation_requests (
  id uuid NOT NULL,
  agency_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  partner_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('general','documents','scheduling')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_review','answered','closed')),
  partner_response text NOT NULL DEFAULT '' CHECK (length(partner_response) <= 2000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,claim_id,partner_id)
    REFERENCES claim_mitigation_partners(agency_id,claim_id,partner_id)
);

CREATE INDEX mitigation_requests_claim_status_idx
  ON mitigation_requests(agency_id,claim_id,status,created_at DESC,id DESC);

ALTER TABLE mitigation_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_partners FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mitigation_partners
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());

ALTER TABLE claim_mitigation_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_mitigation_partners FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_mitigation_partners
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());

ALTER TABLE mitigation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mitigation_requests
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());

GRANT SELECT ON mitigation_partners,claim_mitigation_partners TO ocs_app;
GRANT SELECT,INSERT,UPDATE ON mitigation_requests TO ocs_app;

ALTER TABLE agency_role_capabilities
  DROP CONSTRAINT agency_role_capabilities_capabilities_check;

ALTER TABLE agency_role_capabilities
  ADD CONSTRAINT agency_role_capabilities_capabilities_check
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign',
    'tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','documents.publish','documents.extract','documents.review_extraction',
    'portal_requests.read','portal_requests.write','mitigation_requests.read','mitigation_requests.write',
    'approvals.read','approvals.write','activity.read'
  ]::text[]);

COMMIT;
