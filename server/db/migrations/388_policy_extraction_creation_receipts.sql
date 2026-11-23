BEGIN;
-- Spent manual draft creation nonces survive response snapshot retention/erasure.
-- No candidates, contact data, raw nonce, source bytes or parent/draft FKs.
CREATE TABLE policy_extraction_creation_receipts (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 client_id uuid NOT NULL,
 document_id uuid NOT NULL,
 draft_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE policy_extraction_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_extraction_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY policy_extraction_creation_receipt_actor ON policy_extraction_creation_receipts
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON policy_extraction_creation_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON policy_extraction_creation_receipts FROM PUBLIC,ocs_app;
COMMIT;
