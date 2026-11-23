BEGIN;

ALTER TABLE policyholders
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX policyholders_client_status_name_cursor_idx
  ON policyholders(agency_id, client_id, status, display_name, id)
  WHERE status IN ('active','archived');

COMMIT;
