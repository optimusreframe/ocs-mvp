BEGIN;

CREATE TABLE ocs_control.tenant_runtime_lease_events (
  event_id uuid PRIMARY KEY,
  lease_id uuid NOT NULL,
  agency_id uuid NOT NULL,
  deployment_id uuid NOT NULL,
  worker_kind text NOT NULL CHECK (worker_kind ~ '^[a-z][a-z0-9-]{1,63}$'),
  worker_runtime_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  event_type text NOT NULL CHECK (event_type IN ('acquired','renewed','released','revoked')),
  occurred_at timestamptz NOT NULL,
  expires_at timestamptz,
  reason_code text CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  command_sha256 bytea NOT NULL CHECK (octet_length(command_sha256) = 32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (lease_id,generation),
  CHECK ((event_type IN ('acquired','renewed') AND expires_at IS NOT NULL AND expires_at > occurred_at AND reason_code IS NULL)
      OR (event_type IN ('released','revoked') AND expires_at IS NULL AND reason_code IS NOT NULL))
);

CREATE INDEX tenant_runtime_lease_events_identity_latest
  ON ocs_control.tenant_runtime_lease_events(agency_id,worker_kind,worker_runtime_id,created_at DESC,event_id DESC);
CREATE INDEX tenant_runtime_lease_events_agency_latest
  ON ocs_control.tenant_runtime_lease_events(agency_id,created_at DESC,event_id DESC);

CREATE FUNCTION ocs_control.reject_runtime_lease_event_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'runtime lease events are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER tenant_runtime_lease_events_append_only
  BEFORE UPDATE OR DELETE ON ocs_control.tenant_runtime_lease_events
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_runtime_lease_event_mutation();

REVOKE ALL ON ocs_control.tenant_runtime_lease_events FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_control.reject_runtime_lease_event_mutation() FROM PUBLIC;

COMMIT;
