BEGIN;

CREATE FUNCTION ocs_audit_agency_company_profile_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type<>'agency.company_profile.updated' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  IF actual_keys<>ARRAY['changedFields']::text[] OR jsonb_typeof(p_changes->'changedFields')<>'array'
    OR jsonb_array_length(p_changes->'changedFields') NOT BETWEEN 1 AND 7
    OR NOT (p_changes->'changedFields' <@ '["legalName","contactEmail","contactPhone","city","website","licensedStates","brandColor"]'::jsonb)
    OR jsonb_array_length(p_changes->'changedFields')<>(SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_changes->'changedFields') AS fields(value)) THEN
    RETURN false;
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_agency_company_profile_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_agency_company_profile;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type='agency.company_profile.updated'
    OR public.ocs_audit_event_type_is_reviewed_before_agency_company_profile(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0) AND ocs_audit_event_type_is_reviewed(p_event_type)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes) AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes) AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes) AND ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes) AND ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes) AND ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes) AND ocs_audit_claim_export_job_shape_is_safe(p_event_type,p_changes)
    AND public.ocs_audit_adjuster_license_shape_is_safe(p_event_type,p_changes)
    AND public.ocs_audit_agency_company_profile_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
