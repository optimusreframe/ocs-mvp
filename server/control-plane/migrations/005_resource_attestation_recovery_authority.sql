BEGIN;

ALTER TABLE ocs_control.resource_attestation_key_events
  ADD COLUMN authorization_key_id text;

UPDATE ocs_control.resource_attestation_key_events
SET authorization_key_id=prior_key_id
WHERE generation > 1;

ALTER TABLE ocs_control.resource_attestation_key_events
  ADD CONSTRAINT resource_attestation_authorization_key_id_format
    CHECK (authorization_key_id IS NULL OR authorization_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  DROP CONSTRAINT resource_attestation_key_events_check,
  ADD CONSTRAINT resource_attestation_key_events_authorization_contract
    CHECK ((generation = 1 AND prior_key_id IS NULL AND authorization_signature IS NULL AND authorization_key_id IS NULL)
        OR (generation > 1 AND prior_key_id IS NOT NULL AND authorization_signature IS NOT NULL AND authorization_key_id IS NOT NULL));

CREATE UNIQUE INDEX resource_attestation_key_events_agency_generation
  ON ocs_control.resource_attestation_key_events(agency_id,generation);

COMMIT;
