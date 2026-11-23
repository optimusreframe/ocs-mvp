BEGIN;

CREATE TABLE approval_requests (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid,
  action_type text NOT NULL CHECK (action_type IN ('email_draft','sms_draft','call_note','document_generation','portal_update','ai_proposal','payment_proposal','signature_packet','workflow_change')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  summary text NOT NULL DEFAULT '' CHECK (length(summary) <= 2000),
  preview jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(preview) = 'object' AND octet_length(preview::text) <= 8192),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  decided_by uuid,
  decision_note text NOT NULL DEFAULT '' CHECK (length(decision_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  CHECK ((status IN ('approved','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL) OR status NOT IN ('approved','rejected'))
);

CREATE INDEX approval_requests_agency_status_created_idx ON approval_requests(agency_id,status,created_at DESC,id DESC);
CREATE INDEX approval_requests_creator_idx ON approval_requests(agency_id,created_by,created_at DESC,id DESC);

ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON approval_requests
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON approval_requests TO ocs_app;

COMMIT;
