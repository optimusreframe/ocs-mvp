BEGIN;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_event_shape_is_safe_before_import_page_review_decisions;

CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE
    WHEN p_event_type='import_sync_page_review.updated' AND p_changes->>'action'='resolve' THEN
      jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key) FROM jsonb_object_keys(p_changes) AS keys(object_key))
        = ARRAY['action','decision','externalServices','fieldKey','pendingFieldCount','resolvedFieldCount','source','status','version']::text[]
      AND p_changes->>'fieldKey' IN ('loss_type','assignment_status')
      AND p_changes->>'decision' IN ('accept_source','keep_ocs')
      AND jsonb_typeof(p_changes->'externalServices')='boolean' AND p_changes->>'externalServices'='false'
      AND jsonb_typeof(p_changes->'pendingFieldCount')='number' AND (p_changes->>'pendingFieldCount') ~ '^(0|[1-9][0-9]{0,2})$'
      AND jsonb_typeof(p_changes->'resolvedFieldCount')='number' AND (p_changes->>'resolvedFieldCount') ~ '^(0|[1-9][0-9]{0,2})$'
      AND p_changes->>'source' IN ('ClaimWizard','Airtable','Google Sheets')
      AND p_changes->>'status' IN ('pending_review','ready_to_advance')
      AND jsonb_typeof(p_changes->'version')='number' AND (p_changes->>'version') ~ '^[1-9][0-9]{0,8}$'
    ELSE public.ocs_audit_event_shape_is_safe_before_import_page_review_decisions(p_event_type,p_changes)
  END
$$;

REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe_before_import_page_review_decisions(text,jsonb) FROM PUBLIC;

COMMIT;
