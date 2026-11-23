BEGIN;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_import_sync_page_review;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IN ('import_sync_page_review.created','import_sync_page_review.updated')
    OR public.ocs_audit_event_type_is_reviewed_before_import_sync_page_review(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed_before_import_sync_page_review(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_event_shape_is_safe_before_import_sync_page_review;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type IN ('import_sync_page_review.created','import_sync_page_review.updated') THEN
    jsonb_typeof(p_changes)='object'
    AND (SELECT array_agg(object_key ORDER BY object_key) FROM jsonb_object_keys(p_changes) AS keys(object_key))
      = ARRAY['action','externalServices','pendingFieldCount','resolvedFieldCount','source','status','version']::text[]
    AND jsonb_typeof(p_changes->'action')='string'
    AND ((p_event_type='import_sync_page_review.created' AND p_changes->>'action'='classify')
      OR (p_event_type='import_sync_page_review.updated' AND p_changes->>'action' IN ('resolve','advance','abandon')))
    AND jsonb_typeof(p_changes->'externalServices')='boolean'
    AND p_changes->>'externalServices'='false'
    AND jsonb_typeof(p_changes->'pendingFieldCount')='number'
    AND (p_changes->>'pendingFieldCount') ~ '^(0|[1-9][0-9]{0,2})$'
    AND jsonb_typeof(p_changes->'resolvedFieldCount')='number'
    AND (p_changes->>'resolvedFieldCount') ~ '^(0|[1-9][0-9]{0,2})$'
    AND jsonb_typeof(p_changes->'source')='string'
    AND p_changes->>'source' IN ('ClaimWizard','Airtable','Google Sheets')
    AND jsonb_typeof(p_changes->'status')='string'
    AND p_changes->>'status' IN ('pending_review','ready_to_advance','advanced','abandoned')
    AND jsonb_typeof(p_changes->'version')='number'
    AND (p_changes->>'version') ~ '^[1-9][0-9]{0,8}$'
    ELSE public.ocs_audit_event_shape_is_safe_before_import_sync_page_review(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe_before_import_sync_page_review(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb)
  RENAME TO ocs_audit_source_values_are_safe_before_import_sync_page_review;
CREATE FUNCTION public.ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type IN ('import_sync_page_review.created','import_sync_page_review.updated') THEN
    jsonb_typeof(p_changes)='object'
    AND jsonb_typeof(p_changes->'source')='string'
    AND p_changes->>'source' IN ('ClaimWizard','Airtable','Google Sheets')
    ELSE public.ocs_audit_source_values_are_safe_before_import_sync_page_review(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_are_safe_before_import_sync_page_review(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_import_sync_page_review;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type IN ('import_sync_page_review.created','import_sync_page_review.updated') THEN
    jsonb_typeof(p_changes)='object'
    AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND public.ocs_audit_event_type_is_reviewed(p_event_type)
    AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    AND public.ocs_audit_source_values_are_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_import_sync_page_review(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe_before_import_sync_page_review(text,jsonb) FROM PUBLIC;

COMMENT ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) IS
  'Preserves the fail-closed audit chain and permits only minimized synthetic import page review lifecycle metadata.';

COMMIT;
