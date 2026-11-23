BEGIN;

-- A terminal job is operational metadata; retain its minimized purge event as
-- the system-of-record trace after the queue row itself is removed.
ALTER FUNCTION ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_policy_job_retention;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='policy.extraction_job.purged'
    OR public.ocs_audit_event_type_is_reviewed_before_policy_job_retention(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_policy_job_retention(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_event_shape_is_safe_before_policy_job_retention;
CREATE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='policy.extraction_job.purged'
    THEN jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key)
        FROM jsonb_object_keys(p_changes) AS keys(object_key))=ARRAY['status']::text[]
      AND p_changes->>'status'='purged'
    ELSE public.ocs_audit_event_shape_is_safe_before_policy_job_retention(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe_before_policy_job_retention(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_policy_job_retention;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='policy.extraction_job.purged'
    THEN jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_policy_job_retention(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_policy_job_retention(text,jsonb) FROM PUBLIC;

COMMENT ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) IS
  'Keeps the existing fail-closed audit chain and admits only the exact minimized policy extraction retention purge event.';

COMMIT;
