BEGIN;
-- Spent upload nonces outlive disposable response snapshots and record erasure.
-- No file/contact content, raw nonce, storage key or parent/Document FK.
CREATE TABLE policy_source_upload_receipts (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 client_id uuid NOT NULL,
 document_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE policy_source_upload_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_source_upload_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY policy_source_upload_receipt_actor ON policy_source_upload_receipts
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON policy_source_upload_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON policy_source_upload_receipts FROM PUBLIC,ocs_app;
COMMIT;
