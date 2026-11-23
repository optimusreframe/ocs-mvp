BEGIN;

CREATE TABLE ocs_control.resource_attestation_key_state (
  agency_id uuid PRIMARY KEY,
  active_key_id text NOT NULL CHECK (active_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  generation bigint NOT NULL CHECK (generation > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ocs_control.resource_attestation_key_events (
  event_id uuid PRIMARY KEY,
  operation_id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  prior_key_id text CHECK (prior_key_id IS NULL OR prior_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  next_key_id text NOT NULL CHECK (next_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  actor_id text NOT NULL CHECK (actor_id ~ '^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$'),
  occurred_at timestamptz NOT NULL,
  command_sha256 bytea NOT NULL CHECK (octet_length(command_sha256) = 32),
  authorization_signature bytea CHECK (authorization_signature IS NULL OR octet_length(authorization_signature) = 64),
  next_key_proof_signature bytea NOT NULL CHECK (octet_length(next_key_proof_signature) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((generation = 1 AND prior_key_id IS NULL AND authorization_signature IS NULL)
      OR (generation > 1 AND prior_key_id IS NOT NULL AND authorization_signature IS NOT NULL))
);

CREATE TRIGGER resource_attestation_key_events_append_only
  BEFORE UPDATE OR DELETE ON ocs_control.resource_attestation_key_events
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_signing_key_event_mutation();

CREATE FUNCTION ocs_control.guard_resource_attestation_key_state_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.agency_id IS DISTINCT FROM OLD.agency_id
    OR NEW.generation <> OLD.generation + 1
    OR NEW.active_key_id = OLD.active_key_id THEN
    RAISE EXCEPTION 'agency attestation key must advance by one audited generation' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ocs_control.reject_resource_attestation_key_state_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'agency attestation key state cannot be deleted' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION ocs_control.assert_resource_attestation_key_state_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.generation <> 1 OR NOT EXISTS (
      SELECT 1 FROM ocs_control.resource_attestation_key_events e
      WHERE e.agency_id=NEW.agency_id AND e.generation=NEW.generation
        AND e.prior_key_id IS NULL AND e.next_key_id=NEW.active_key_id
    ) THEN
      RAISE EXCEPTION 'initial agency attestation key requires its append-only proof event' USING ERRCODE = '55000';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM ocs_control.resource_attestation_key_events e
    WHERE e.agency_id=NEW.agency_id AND e.generation=NEW.generation
      AND e.prior_key_id=OLD.active_key_id AND e.next_key_id=NEW.active_key_id
  ) THEN
    RAISE EXCEPTION 'agency attestation key update requires its append-only rotation event' USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER resource_attestation_key_state_generation_guard
  BEFORE UPDATE ON ocs_control.resource_attestation_key_state
  FOR EACH ROW EXECUTE FUNCTION ocs_control.guard_resource_attestation_key_state_update();
CREATE TRIGGER resource_attestation_key_state_delete_guard
  BEFORE DELETE ON ocs_control.resource_attestation_key_state
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_resource_attestation_key_state_delete();
CREATE CONSTRAINT TRIGGER resource_attestation_key_state_event_guard
  AFTER INSERT OR UPDATE ON ocs_control.resource_attestation_key_state
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ocs_control.assert_resource_attestation_key_state_event();

REVOKE ALL ON ocs_control.resource_attestation_key_state, ocs_control.resource_attestation_key_events FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_control.guard_resource_attestation_key_state_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_control.reject_resource_attestation_key_state_delete() FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_control.assert_resource_attestation_key_state_event() FROM PUBLIC;

COMMIT;
