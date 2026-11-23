BEGIN;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_support_access_policy;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='agency.support_access_policy.updated'
    OR public.ocs_audit_event_type_is_reviewed_before_support_access_policy(p_event_type)
$$;

CREATE OR REPLACE FUNCTION ocs_audit_access_policy_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('agency.access-policy.updated','agency.membership.updated','agency.role_capabilities.updated','agency.support_access_policy.updated') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[]) INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.access-policy.updated' THEN RETURN actual_keys=ARRAY['changedScopes','role']::text[];
    WHEN 'agency.membership.updated' THEN
      IF actual_keys=ARRAY['fromRole','fromStatus','toRole','toStatus']::text[] THEN RETURN true; END IF;
      RETURN actual_keys=ARRAY['displayLabelChanged','fromRole','fromStatus','toRole','toStatus']::text[] AND jsonb_typeof(p_changes->'displayLabelChanged')='boolean' AND p_changes->'displayLabelChanged'='true'::jsonb;
    WHEN 'agency.role_capabilities.updated' THEN RETURN actual_keys=ARRAY['addedCapabilities','removedCapabilities','role']::text[];
    WHEN 'agency.support_access_policy.updated' THEN
      RETURN actual_keys=ARRAY['enabled','maxDurationMs','restoredFromVersion']::text[]
        AND jsonb_typeof(p_changes->'enabled')='boolean'
        AND jsonb_typeof(p_changes->'maxDurationMs')='number'
        AND jsonb_typeof(p_changes->'restoredFromVersion')='number';
    ELSE RETURN false;
  END CASE;
END $$;

REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_support_access_policy(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_access_policy_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
