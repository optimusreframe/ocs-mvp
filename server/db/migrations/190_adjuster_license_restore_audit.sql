BEGIN;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_adjuster_license_restore;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='agency.adjuster_license.restored'
    OR public.ocs_audit_event_type_is_reviewed_before_adjuster_license_restore(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_adjuster_license_restore(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_adjuster_license_shape_is_safe(text,jsonb) RENAME TO ocs_audit_adjuster_license_shape_is_safe_before_restore;
CREATE FUNCTION ocs_audit_adjuster_license_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type<>'agency.adjuster_license.restored' THEN
    RETURN public.ocs_audit_adjuster_license_shape_is_safe_before_restore(p_event_type,p_changes);
  END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  RETURN actual_keys=ARRAY['region','restoredFromVersion']::text[]
    AND p_changes->>'region' ~ '^[A-Z]{2}$'
    AND jsonb_typeof(p_changes->'restoredFromVersion')='number'
    AND (p_changes->>'restoredFromVersion')::integer>0;
END $$;
REVOKE ALL ON FUNCTION ocs_audit_adjuster_license_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_adjuster_license_shape_is_safe_before_restore(text,jsonb) FROM PUBLIC;

UPDATE idempotency_records
SET response_body=jsonb_build_object('restoredFromVersion',response_body->'restoredFromVersion')
WHERE operation='agency.adjuster-license.restore'
  AND jsonb_typeof(response_body)='object'
  AND response_body ? 'restoredFromVersion';

COMMIT;
