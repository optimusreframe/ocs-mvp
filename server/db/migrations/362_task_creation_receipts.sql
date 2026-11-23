BEGIN;

-- Minimal operation tombstones: snapshot expiry must never authorize another Task.
-- No task FK: an eventual approved erasure may remove the Task while this nonce
-- remains spent. Replays then fail closed through the current Task reader.
CREATE TABLE task_creation_receipts (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  request_hash char(64) NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  task_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, actor_id, key_hash)
);

ALTER TABLE task_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON task_creation_receipts
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
-- The web role cannot edit or retire a spent nonce. No retention period assumed.
GRANT SELECT, INSERT ON task_creation_receipts TO ocs_app;
REVOKE UPDATE, DELETE ON task_creation_receipts FROM PUBLIC, ocs_app;

COMMIT;
