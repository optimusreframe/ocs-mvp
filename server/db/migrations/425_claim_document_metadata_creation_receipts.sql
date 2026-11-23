BEGIN;
-- Spent creation identity survives disposable snapshots and target erasure.
-- No document/actor FK, raw nonce, filename, metadata or response payload.
CREATE TABLE claim_document_metadata_creation_receipts (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 claim_id uuid NOT NULL,
 document_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE claim_document_metadata_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_document_metadata_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY claim_document_metadata_creation_receipt_actor ON claim_document_metadata_creation_receipts
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON claim_document_metadata_creation_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON claim_document_metadata_creation_receipts FROM PUBLIC,ocs_app;
COMMIT;
