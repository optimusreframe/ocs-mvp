BEGIN;

ALTER FUNCTION ocs_audit_source_values_are_safe(text,jsonb)
  RENAME TO ocs_audit_source_values_are_safe_before_cancelled_approval;

CREATE FUNCTION ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT CASE
    WHEN p_event_type='approval.claim_link_removed' AND p_changes ? 'source'
      THEN jsonb_typeof(p_changes->'source')='string'
        AND p_changes->>'source'='import_reversal'
    ELSE public.ocs_audit_source_values_are_safe_before_cancelled_approval(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
