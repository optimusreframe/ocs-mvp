BEGIN;

CREATE INDEX tasks_agency_updated_id_idx
  ON tasks (agency_id, updated_at DESC, id DESC);

COMMIT;
