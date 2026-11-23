BEGIN;

ALTER TABLE claim_mitigation_partners
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

ALTER TABLE claim_mitigation_partners
  ADD CONSTRAINT claim_mitigation_partners_expiration_after_creation
  CHECK (expires_at IS NULL OR expires_at > created_at);

CREATE INDEX claim_mitigation_partners_active_idx
  ON claim_mitigation_partners(agency_id,claim_id,status,expires_at);

GRANT INSERT,UPDATE ON claim_mitigation_partners TO ocs_app;

ALTER TABLE agency_role_capabilities
  DROP CONSTRAINT agency_role_capabilities_capabilities_check;

ALTER TABLE agency_role_capabilities
  ADD CONSTRAINT agency_role_capabilities_capabilities_check
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign',
    'tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','documents.publish','documents.extract','documents.review_extraction',
    'portal_requests.read','portal_requests.write','mitigation_requests.read','mitigation_requests.write','mitigation_shares.manage',
    'approvals.read','approvals.write','activity.read'
  ]::text[]);

COMMIT;
