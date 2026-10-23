BEGIN;

CREATE INDEX audit_events_agency_object_time_id_idx
  ON audit_events (agency_id, object_type, object_id, occurred_at DESC, id DESC);

COMMIT;
