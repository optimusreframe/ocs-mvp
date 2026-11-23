BEGIN;

CREATE TABLE portal_requests (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid NOT NULL,
  policyholder_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('general','appointment','documents','other')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 3000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_review','answered','closed')),
  public_response text NOT NULL DEFAULT '' CHECK (length(public_response) <= 2000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,claim_id,policyholder_id)
    REFERENCES claim_policyholders(agency_id,claim_id,policyholder_id)
);

CREATE INDEX portal_requests_claim_status_idx
  ON portal_requests(agency_id,claim_id,status,created_at DESC,id DESC);

ALTER TABLE portal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_requests
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON portal_requests TO ocs_app;

COMMIT;
