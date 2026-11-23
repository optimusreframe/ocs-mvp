CREATE SCHEMA IF NOT EXISTS ocs_control;
REVOKE ALL ON SCHEMA ocs_control FROM PUBLIC;

CREATE TABLE ocs_control.resource_owners (
  resource_id text PRIMARY KEY CHECK (resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  agency_id uuid NOT NULL,
  resource_kind text NOT NULL CHECK (resource_kind IN ('database','objectStorage','encryptionKeys','workerQueue','backups')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resource_id, agency_id, resource_kind)
);

CREATE TABLE ocs_control.tenant_deployments (
  deployment_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation > 0),
  status text NOT NULL CHECK (status IN ('draft','provisioning','provisioned','failed','active','draining','suspended','decommissioned')),
  runtime_id uuid NOT NULL UNIQUE,
  public_origin text NOT NULL CHECK (public_origin ~ '^https://[^/]+$'),
  release_id text NOT NULL CHECK (release_id ~ '^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$'),
  manifest_payload bytea NOT NULL CHECK (octet_length(manifest_payload) BETWEEN 2 AND 16384),
  manifest_signature bytea NOT NULL CHECK (octet_length(manifest_signature) = 64),
  manifest_key_id text NOT NULL CHECK (manifest_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  manifest_sha256 bytea NOT NULL CHECK (octet_length(manifest_sha256) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deployment_id, agency_id)
);

CREATE UNIQUE INDEX tenant_deployments_one_active_agency
  ON ocs_control.tenant_deployments (agency_id) WHERE status = 'active';
CREATE UNIQUE INDEX tenant_deployments_one_active_origin
  ON ocs_control.tenant_deployments (public_origin) WHERE status = 'active';

CREATE TABLE ocs_control.tenant_deployment_resources (
  deployment_id uuid NOT NULL,
  agency_id uuid NOT NULL,
  resource_kind text NOT NULL,
  resource_id text NOT NULL,
  PRIMARY KEY (deployment_id, resource_kind),
  FOREIGN KEY (deployment_id, agency_id) REFERENCES ocs_control.tenant_deployments(deployment_id, agency_id) ON DELETE RESTRICT,
  FOREIGN KEY (resource_id, agency_id, resource_kind) REFERENCES ocs_control.resource_owners(resource_id, agency_id, resource_kind) ON DELETE RESTRICT
);

CREATE TABLE ocs_control.tenant_deployment_workers (
  deployment_id uuid NOT NULL REFERENCES ocs_control.tenant_deployments(deployment_id) ON DELETE RESTRICT,
  worker_kind text NOT NULL CHECK (worker_kind IN (
    'documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup',
    'idempotencyRetention','rateLimitRetention','policyJobRetention',
    'oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry'
  )),
  runtime_id uuid NOT NULL UNIQUE,
  PRIMARY KEY (deployment_id, worker_kind)
);

CREATE TABLE ocs_control.tenant_deployment_events (
  event_id uuid PRIMARY KEY,
  operation_id uuid NOT NULL,
  deployment_id uuid NOT NULL REFERENCES ocs_control.tenant_deployments(deployment_id) ON DELETE RESTRICT,
  agency_id uuid NOT NULL,
  sequence bigint NOT NULL CHECK (sequence > 0),
  from_status text NOT NULL,
  to_status text NOT NULL,
  actor_id text NOT NULL CHECK (actor_id ~ '^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$'),
  occurred_at timestamptz NOT NULL,
  previous_manifest_sha256 bytea NOT NULL CHECK (octet_length(previous_manifest_sha256) = 32),
  next_manifest_sha256 bytea NOT NULL CHECK (octet_length(next_manifest_sha256) = 32),
  command_sha256 bytea NOT NULL CHECK (octet_length(command_sha256) = 32),
  event_payload jsonb NOT NULL CHECK (jsonb_typeof(event_payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deployment_id, sequence),
  FOREIGN KEY (deployment_id, agency_id) REFERENCES ocs_control.tenant_deployments(deployment_id, agency_id) ON DELETE RESTRICT
);

CREATE TABLE ocs_control.tenant_deployment_operations (
  operation_id uuid PRIMARY KEY,
  deployment_id uuid NOT NULL REFERENCES ocs_control.tenant_deployments(deployment_id) ON DELETE RESTRICT,
  agency_id uuid NOT NULL,
  command_sha256 bytea NOT NULL CHECK (octet_length(command_sha256) = 32),
  event_id uuid NOT NULL UNIQUE REFERENCES ocs_control.tenant_deployment_events(event_id) ON DELETE RESTRICT,
  result_payload bytea NOT NULL CHECK (octet_length(result_payload) BETWEEN 2 AND 16384),
  result_signature bytea NOT NULL CHECK (octet_length(result_signature) = 64),
  result_key_id text NOT NULL CHECK (result_key_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  result_sha256 bytea NOT NULL CHECK (octet_length(result_sha256) = 32),
  resulting_generation bigint NOT NULL CHECK (resulting_generation > 0),
  resulting_status text NOT NULL CHECK (resulting_status IN ('draft','provisioning','provisioned','failed','active','draining','suspended','decommissioned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (deployment_id, agency_id) REFERENCES ocs_control.tenant_deployments(deployment_id, agency_id) ON DELETE RESTRICT
);

CREATE FUNCTION ocs_control.reject_append_only_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'control-plane lifecycle records are append-only' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION ocs_control.guard_deployment_identity_update() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  prior_manifest jsonb;
  next_manifest jsonb;
BEGIN
  prior_manifest := convert_from(OLD.manifest_payload, 'UTF8')::jsonb;
  next_manifest := convert_from(NEW.manifest_payload, 'UTF8')::jsonb;
  IF OLD.status = 'decommissioned'
    OR NEW.generation <> OLD.generation + 1
    OR NEW.deployment_id <> OLD.deployment_id
    OR NEW.agency_id <> OLD.agency_id
    OR NEW.runtime_id <> OLD.runtime_id
    OR NEW.public_origin <> OLD.public_origin
    OR NEW.release_id <> OLD.release_id
    OR prior_manifest->'resourceBindings' <> next_manifest->'resourceBindings'
    OR prior_manifest->'workerRuntimeIds' <> next_manifest->'workerRuntimeIds' THEN
    RAISE EXCEPTION 'deployment identity and resources are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tenant_deployment_events_append_only
  BEFORE UPDATE OR DELETE ON ocs_control.tenant_deployment_events
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_append_only_mutation();
CREATE TRIGGER tenant_deployment_operations_append_only
  BEFORE UPDATE OR DELETE ON ocs_control.tenant_deployment_operations
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_append_only_mutation();
CREATE TRIGGER resource_owners_immutable
  BEFORE UPDATE OR DELETE ON ocs_control.resource_owners
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_append_only_mutation();
CREATE TRIGGER deployment_resources_immutable
  BEFORE UPDATE OR DELETE ON ocs_control.tenant_deployment_resources
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_append_only_mutation();
CREATE TRIGGER deployment_worker_ids_immutable
  BEFORE UPDATE OR DELETE ON ocs_control.tenant_deployment_workers
  FOR EACH ROW EXECUTE FUNCTION ocs_control.reject_append_only_mutation();
CREATE TRIGGER tenant_deployment_identity_update_guard
  BEFORE UPDATE ON ocs_control.tenant_deployments
  FOR EACH ROW EXECUTE FUNCTION ocs_control.guard_deployment_identity_update();

REVOKE ALL ON ALL TABLES IN SCHEMA ocs_control FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ocs_control FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ocs_control FROM PUBLIC;
