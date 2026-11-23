BEGIN;

CREATE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'agency.created' THEN RETURN actual_keys=ARRAY['source']::text[];
    WHEN 'document.scan_clean' THEN RETURN actual_keys=ARRAY['attempt']::text[];
    WHEN 'document.scan_rejected' THEN RETURN actual_keys=ARRAY['attempt','reason']::text[];
    WHEN 'document.scan_unavailable' THEN RETURN actual_keys=ARRAY['attempt','reason','retryAfterSeconds']::text[];
    WHEN 'policy.extraction_job.leased' THEN RETURN actual_keys=ARRAY['attempt','status']::text[];
    WHEN 'policy.extraction_job.lease_reclaimed' THEN RETURN actual_keys=ARRAY['attempt','status']::text[];
    WHEN 'policy.extraction_draft.created' THEN RETURN actual_keys=ARRAY['sourceMethod','status']::text[]
      OR actual_keys=ARRAY['candidateFields','documentId','sourceMethod']::text[];
    WHEN 'policy.extraction_job.succeeded' THEN RETURN actual_keys=ARRAY['attempt','draftId','model','provider','status','version']::text[];
    WHEN 'policy.extraction_job.retry_scheduled' THEN RETURN actual_keys=ARRAY['attempt','failureCode','retryAfterSeconds','status']::text[];
    WHEN 'policy.extraction_job.failed' THEN RETURN actual_keys=ARRAY['attempt','failureCode','status']::text[]
      OR actual_keys=ARRAY['attempt','failureCode','retryAfterSeconds','status']::text[];
    ELSE RETURN true;
  END CASE;
END
$$;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IS NOT NULL
    AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes)
$$;

REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
