BEGIN;

CREATE TABLE ocs_control.resource_attestation_key_incidents (
  event_id uuid PRIMARY KEY,
  operation_id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL,
  key_id text NOT NULL CHECK (key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  effective_at timestamptz NOT NULL,
  recovery_key_id text NOT NULL CHECK (recovery_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  actor_id text NOT NULL CHECK (actor_id ~ '^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$'),
  occurred_at timestamptz NOT NULL,
  command_sha256 bytea NOT NULL CHECK (octet_length(command_sha256) = 32),
  recovery_signature bytea NOT NULL CHECK (octet_length(recovery_signature) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id,key_id),
  CHECK (effective_at <= occurred_at)
);

CREATE FUNCTION ocs_control.reject_resource_attestation_incident_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'agency attestation key incident records are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER resource_attestation_key_incidents_append_only
  BEFORE UPDATE OR DELETE ON ocs_control.resource_attestation_key_incidents
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_resource_attestation_incident_mutation();

REVOKE ALL ON ocs_control.resource_attestation_key_incidents FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_control.reject_resource_attestation_incident_mutation() FROM PUBLIC;

COMMIT;
