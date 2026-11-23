BEGIN;

-- Spent creation nonces survive disposal of the 24-hour response snapshot.
-- No Task/item FK: a future approved erasure must not revive a spent nonce.
CREATE TABLE task_checklist_creation_receipts (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  request_hash char(64) NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  task_id uuid NOT NULL,
  item_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, actor_id, key_hash)
);

ALTER TABLE task_checklist_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_checklist_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON task_checklist_creation_receipts
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
-- No retention duration or purge is authorized for this checklist record.
GRANT SELECT, INSERT ON task_checklist_creation_receipts TO ocs_app;
REVOKE UPDATE, DELETE ON task_checklist_creation_receipts FROM PUBLIC, ocs_app;

COMMIT;
