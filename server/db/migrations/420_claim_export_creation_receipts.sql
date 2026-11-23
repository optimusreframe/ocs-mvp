BEGIN;
-- A spent export or export-job creation nonce survives disposable response retention.
-- No actor/target FK: erasure cannot permit another artifact/job with the same nonce.
-- No raw nonce, filters, contact data, CSV bytes or request/response snapshots.
CREATE TABLE claim_export_creation_receipts (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN ('claim-export.create','claim-export-job.create')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 record_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,operation,key_hash)
);
ALTER TABLE claim_export_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_export_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY claim_export_creation_receipt_actor ON claim_export_creation_receipts
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON claim_export_creation_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON claim_export_creation_receipts FROM PUBLIC,ocs_app;
COMMIT;
