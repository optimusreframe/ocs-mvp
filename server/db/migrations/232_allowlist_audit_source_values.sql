BEGIN;

CREATE FUNCTION ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  source_value text;
  source_method text;
BEGIN
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  IF p_changes ? 'source' THEN
    IF jsonb_typeof(p_changes->'source')<>'string' THEN RETURN false; END IF;
    source_value:=p_changes->>'source';
    CASE p_event_type
      WHEN 'agency.created' THEN IF source_value<>'verified_staff_onboarding' THEN RETURN false; END IF;
      WHEN 'approval.draft.created' THEN IF source_value<>'claim_created' THEN RETURN false; END IF;
      WHEN 'client.updated','claim.created','claim.updated','policy.created','policy.updated','property.created','property.updated',
        'property_mortgage.created','property_mortgage.updated','document.claim_linked','document.policy_linked','document.property_linked'
        THEN IF source_value<>'approved_policy_extraction' THEN RETURN false; END IF;
      WHEN 'client.imported','claim.imported','import_batch.created','import_batch.applied','import_batch.rejected','import_batch.reversed'
        THEN IF source_value NOT IN ('ClaimWizard','Airtable','Google Sheets') THEN RETURN false; END IF;
      WHEN 'email_match.associated' THEN IF source_value<>'approved_classification' THEN RETURN false; END IF;
      ELSE RETURN false;
    END CASE;
  END IF;
  IF p_changes ? 'sourceMethod' THEN
    IF jsonb_typeof(p_changes->'sourceMethod')<>'string' THEN RETURN false; END IF;
    source_method:=p_changes->>'sourceMethod';
    IF source_method NOT IN ('manual_entry','automated') THEN RETURN false; END IF;
  END IF;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND ocs_audit_event_type_is_reviewed(p_event_type)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_export_job_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_adjuster_license_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_source_values_are_safe(p_event_type,p_changes)
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE NOT ocs_audit_source_values_are_safe(event_type,changes)) THEN
    RAISE EXCEPTION 'Existing audit source values require manual review before migration.';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
