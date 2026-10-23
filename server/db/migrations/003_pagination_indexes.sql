BEGIN;

CREATE INDEX clients_agency_name_id_idx
  ON clients (agency_id, display_name, id)
  WHERE status <> 'deleted';

CREATE INDEX claims_agency_updated_id_idx
  ON claims (agency_id, updated_at DESC, id DESC);

CREATE INDEX audit_events_agency_time_id_idx
  ON audit_events (agency_id, occurred_at DESC, id DESC);

COMMIT;
