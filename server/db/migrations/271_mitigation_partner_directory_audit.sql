BEGIN;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_mitigation_partner_directory;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IN ('agency.mitigation_partner.created','agency.mitigation_partner.updated')
    OR public.ocs_audit_event_type_is_reviewed_before_mitigation_partner_directory(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_mitigation_partner_directory(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_event_shape_is_safe_before_mitigation_partner_directory;
CREATE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE p_event_type
    WHEN 'agency.mitigation_partner.created' THEN
      jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key) FROM jsonb_object_keys(p_changes) AS keys(object_key))=ARRAY['status']::text[]
      AND p_changes->>'status'='active'
    WHEN 'agency.mitigation_partner.updated' THEN
      jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key) FROM jsonb_object_keys(p_changes) AS keys(object_key))=ARRAY['changedFields','fromStatus','toStatus']::text[]
      AND jsonb_typeof(p_changes->'changedFields')='array'
      AND jsonb_array_length(p_changes->'changedFields') BETWEEN 1 AND 2
      AND p_changes->'changedFields' <@ '["displayName","status"]'::jsonb
      AND p_changes->>'fromStatus' IN ('active','suspended','archived')
      AND p_changes->>'toStatus' IN ('active','suspended','archived')
    ELSE public.ocs_audit_event_shape_is_safe_before_mitigation_partner_directory(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe_before_mitigation_partner_directory(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_mitigation_partner_directory;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type IN ('agency.mitigation_partner.created','agency.mitigation_partner.updated')
    THEN jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_mitigation_partner_directory(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_mitigation_partner_directory(text,jsonb) FROM PUBLIC;

COMMENT ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) IS
  'Preserves the fail-closed audit chain and allows only minimized tenant Mitigation partner directory lifecycle events.';

COMMIT;
