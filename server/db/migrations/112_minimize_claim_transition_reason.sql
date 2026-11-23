BEGIN;

CREATE OR REPLACE FUNCTION ocs_audit_claim_transition_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type<>'claim.transitioned' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);
  RETURN actual_keys=ARRAY['from','key','to']::text[]
    OR actual_keys=ARRAY['from','key','reasonPresent','to']::text[];
END
$$;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IS NOT NULL
    AND jsonb_typeof(p_changes)='object'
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
    AND ocs_audit_authorization_denied_shape_is_safe(p_event_type,p_changes)
$$;

REVOKE ALL ON FUNCTION ocs_audit_claim_transition_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

-- Remove free-text reopening rationales already stored by earlier versions.
-- Preserve only whether a non-empty reason had been supplied; this migration
-- runs with the migration owner's privileges, while the application role
-- remains append-only for audit history.
UPDATE audit_events
SET changes=(changes-'reason') || jsonb_build_object('reasonPresent',coalesce(changes->>'reason'<>'',false))
WHERE event_type='claim.transitioned' AND changes ? 'reason';

COMMIT;
