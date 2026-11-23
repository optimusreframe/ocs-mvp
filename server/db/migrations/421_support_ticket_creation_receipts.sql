BEGIN;
-- A spent support-ticket creation nonce survives disposable response retention.
-- No actor/target FK: erasure cannot permit another ticket with the same nonce.
-- No raw nonce, subject, description, contact data or request/response snapshots.
CREATE TABLE support_ticket_creation_receipts (
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 request_hash char(64) NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 ticket_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE support_ticket_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_ticket_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY support_ticket_creation_receipt_actor ON support_ticket_creation_receipts
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON support_ticket_creation_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON support_ticket_creation_receipts FROM PUBLIC,ocs_app;
COMMIT;
