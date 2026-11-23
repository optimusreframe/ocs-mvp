BEGIN;
-- Minimal spent creation nonces; never content, mappings, raw keys or private paths.
-- No actor/target FK: erasure must not permit a second private artifact creation.
CREATE TABLE claim_template_artifact_receipts (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 claim_id uuid NOT NULL,
 template_id uuid NOT NULL,
 expected_template_version integer NOT NULL CHECK(expected_template_version>0),
 expected_claim_version integer CHECK(expected_claim_version IS NULL OR expected_claim_version>0),
 document_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE claim_template_artifact_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_template_artifact_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY claim_template_artifact_receipt_actor ON claim_template_artifact_receipts
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON claim_template_artifact_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON claim_template_artifact_receipts FROM PUBLIC,ocs_app;
COMMIT;
