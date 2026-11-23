BEGIN;

CREATE TABLE ocs_control.tenant_backup_restore_sessions (
  session_id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  deployment_id uuid NOT NULL,
  database_resource_id text NOT NULL CHECK (database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  artifact_id uuid NOT NULL,
  session_handle text CHECK (session_handle IS NULL OR session_handle ~ '^[A-Za-z0-9._:-]{1,128}$'),
  status text NOT NULL CHECK (status IN ('intent','prepared','removed')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  removed_at timestamptz,
  FOREIGN KEY (deployment_id, agency_id)
    REFERENCES ocs_control.tenant_deployments(deployment_id, agency_id) ON DELETE RESTRICT,
  CHECK ((status = 'removed' AND removed_at IS NOT NULL)
      OR (status <> 'removed' AND removed_at IS NULL)),
  CHECK (status <> 'prepared' OR session_handle IS NOT NULL)
);

CREATE INDEX tenant_backup_restore_sessions_expiry
  ON ocs_control.tenant_backup_restore_sessions(agency_id,deployment_id,database_resource_id,expires_at,session_id)
  WHERE status <> 'removed';

CREATE FUNCTION ocs_control.guard_backup_restore_session_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ocs_control.tenant_deployment_resources r
    WHERE r.deployment_id=NEW.deployment_id AND r.agency_id=NEW.agency_id
      AND r.resource_kind='database' AND r.resource_id=NEW.database_resource_id
  ) THEN
    RAISE EXCEPTION 'backup restore session database binding does not match deployment' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF OLD.session_id <> NEW.session_id OR OLD.agency_id <> NEW.agency_id
    OR OLD.deployment_id <> NEW.deployment_id OR OLD.database_resource_id <> NEW.database_resource_id
    OR OLD.artifact_id <> NEW.artifact_id OR OLD.expires_at <> NEW.expires_at
    OR OLD.created_at <> NEW.created_at THEN
    RAISE EXCEPTION 'backup restore session identity is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'removed' AND NEW.status <> 'removed' THEN
    RAISE EXCEPTION 'removed backup restore sessions are terminal' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'removed' AND NEW.removed_at IS DISTINCT FROM OLD.removed_at THEN
    RAISE EXCEPTION 'backup restore removal timestamp is immutable' USING ERRCODE = '55000';
  END IF;
  IF OLD.status = 'prepared' AND NEW.status = 'intent' THEN
    RAISE EXCEPTION 'backup restore session state cannot move backwards' USING ERRCODE = '55000';
  END IF;
  IF OLD.session_handle IS NOT NULL AND NEW.session_handle IS DISTINCT FROM OLD.session_handle THEN
    RAISE EXCEPTION 'backup restore session handle is immutable once prepared' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tenant_backup_restore_sessions_transition_guard
  BEFORE INSERT OR UPDATE ON ocs_control.tenant_backup_restore_sessions
  FOR EACH ROW EXECUTE FUNCTION ocs_control.guard_backup_restore_session_transition();

REVOKE ALL ON ocs_control.tenant_backup_restore_sessions FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_control.guard_backup_restore_session_transition() FROM PUBLIC;

COMMIT;
