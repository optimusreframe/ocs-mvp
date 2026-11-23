CREATE TABLE phone_claim_matches (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  source_activity_id text NOT NULL CHECK (source_activity_id ~ '^phone-demo-[a-z0-9-]{1,48}$'),
  claim_id uuid,
  version integer NOT NULL CHECK (version > 0),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, source_activity_id),
  FOREIGN KEY (agency_id, claim_id) REFERENCES claims(agency_id, id) ON DELETE RESTRICT
);

CREATE INDEX phone_claim_matches_agency_claim_idx
  ON phone_claim_matches(agency_id, claim_id, source_activity_id);

ALTER TABLE phone_claim_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_claim_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON phone_claim_matches
  USING (agency_id = current_setting('ocs.agency_id', true)::uuid)
  WITH CHECK (agency_id = current_setting('ocs.agency_id', true)::uuid);

GRANT SELECT, INSERT, UPDATE ON phone_claim_matches TO ocs_app;
REVOKE DELETE ON phone_claim_matches FROM ocs_app;

COMMENT ON TABLE phone_claim_matches IS
  'Synthetic phone activity to claim associations only; never stores numbers, call content, or message content.';
