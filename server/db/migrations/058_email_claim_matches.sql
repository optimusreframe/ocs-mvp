BEGIN;

CREATE TABLE email_claim_matches (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  source_message_id text NOT NULL CHECK (source_message_id ~ '^email-demo-[a-z0-9-]{1,48}$'),
  claim_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, source_message_id),
  FOREIGN KEY (agency_id, claim_id) REFERENCES claims(agency_id, id) ON DELETE SET NULL (claim_id)
);

CREATE INDEX email_claim_matches_agency_claim_idx
  ON email_claim_matches(agency_id, claim_id, source_message_id);
ALTER TABLE email_claim_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_claim_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON email_claim_matches
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON email_claim_matches TO ocs_app;

COMMENT ON TABLE email_claim_matches IS
  'Local synthetic inbox associations only. It stores a demo message key and claim link; no email body, address, attachment, or provider token is stored.';

COMMIT;
