BEGIN;

ALTER FUNCTION public.ocs_audit_integration_inbox_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_integration_inbox_shape_before_classification_approval;
CREATE FUNCTION public.ocs_audit_integration_inbox_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[]; minimum_version integer;
BEGIN
  IF p_event_type NOT IN ('integration_inbox.draft.submitted','integration_inbox.draft.applied') THEN
    RETURN public.ocs_audit_integration_inbox_shape_before_classification_approval(p_event_type,p_changes);
  END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  minimum_version:=CASE WHEN p_event_type='integration_inbox.draft.submitted' THEN 2 ELSE 3 END;
  RETURN actual_keys=ARRAY['source','status','version']::text[]
    AND p_changes->>'source'='human_review'
    AND p_changes->>'status'=CASE WHEN p_event_type='integration_inbox.draft.submitted' THEN 'submitted_for_review' ELSE 'applied' END
    AND (p_changes->>'version') ~ '^[0-9]{1,9}$'
    AND (p_changes->>'version')::integer>=minimum_version;
END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_integration_inbox_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_integration_inbox_shape_before_classification_approval(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_classification_approval;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IN ('integration_inbox.draft.submitted','integration_inbox.draft.applied')
    OR public.ocs_audit_event_type_is_reviewed_before_classification_approval(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed_before_classification_approval(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb)
  RENAME TO ocs_audit_source_values_safe_before_classification_approval;
CREATE FUNCTION public.ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_event_type IN ('integration_inbox.draft.submitted','integration_inbox.draft.applied') AND p_changes ? 'source' THEN
    RETURN jsonb_typeof(p_changes->'source')='string' AND p_changes->>'source'='human_review'
      AND public.ocs_audit_source_values_safe_before_classification_approval(p_event_type,p_changes-'source');
  END IF;
  RETURN public.ocs_audit_source_values_safe_before_classification_approval(p_event_type,p_changes);
END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_safe_before_classification_approval(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_safe_before_classification_approval;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type IN ('integration_inbox.draft.submitted','integration_inbox.draft.applied') THEN
      p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_document_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_export_job_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_adjuster_license_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_agency_company_profile_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_authorization_denied_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_document_extraction_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_source_values_are_safe(p_event_type,p_changes)
      AND public.ocs_audit_integration_inbox_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_safe_before_classification_approval(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_safe_before_classification_approval(text,jsonb) FROM PUBLIC;

COMMENT ON FUNCTION public.ocs_audit_integration_inbox_shape_is_safe(text,jsonb) IS
  'Constrains integration inbox classification submit/apply audit events to minimal human-reviewed states and bounded versions.';

COMMIT;
