BEGIN;

CREATE FUNCTION ocs_audit_contact_challenge_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('client.contact_challenge.created','client.contact_challenge.completed') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  IF p_event_type='client.contact_challenge.created' THEN
    RETURN actual_keys=ARRAY['channel','externalServices','mode']::text[]
      AND p_changes->>'channel' IN ('email','sms') AND p_changes->>'mode'='simulated'
      AND p_changes->>'externalServices'='false';
  END IF;
  RETURN actual_keys=ARRAY['channel','externalServices','status']::text[]
    AND p_changes->>'channel' IN ('email','sms') AND p_changes->>'status'='simulated'
    AND p_changes->>'externalServices'='false';
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_contact_challenge_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_contact_challenge;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IN ('client.contact_challenge.created','client.contact_challenge.completed')
    OR public.ocs_audit_event_type_is_reviewed_before_contact_challenge(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_contact_challenge(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_contact_challenge;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT public.ocs_audit_changes_are_safe_before_contact_challenge(p_event_type,p_changes)
    AND public.ocs_audit_contact_challenge_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_contact_challenge(text,jsonb) FROM PUBLIC;

COMMIT;
