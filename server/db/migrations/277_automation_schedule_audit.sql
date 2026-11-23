BEGIN;

CREATE OR REPLACE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='agency.automation_scheduled_action.created'
    OR p_event_type IN ('agency.mitigation_partner.created','agency.mitigation_partner.updated')
    OR public.ocs_audit_event_type_is_reviewed_before_mitigation_partner_directory(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE p_event_type
    WHEN 'agency.automation_scheduled_action.created' THEN
      jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key) FROM jsonb_object_keys(p_changes) AS keys(object_key))
        =ARRAY['actionIndex','delayMinutes','eventType','ruleId','ruleVersion']::text[]
      AND p_changes->>'actionIndex' ~ '^[0-4]$'
      AND p_changes->>'delayMinutes' ~ '^(?:[1-9][0-9]{0,3}|100[0-7][0-9]|10080)$'
      AND p_changes->>'eventType' IN ('claim.created','claim.stage_changed','task.created','task.status_changed')
      AND (p_changes->>'ruleId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND (p_changes->>'ruleVersion') ~ '^[1-9][0-9]{0,8}$'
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

CREATE OR REPLACE FUNCTION ocs_audit_workflow_automation_template_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'agency.workflow_draft.created','agency.workflow_draft.updated','agency.workflow_draft.archived',
    'agency.document_template_draft.created','agency.document_template_draft.updated','agency.document_template_draft.archived',
    'agency.document_template_draft.previewed','agency.document_template_draft.demo_pdf_generated',
    'agency.automation_rule.created','agency.automation_rule.updated','agency.automation_rule.archived',
    'agency.automation_scheduled_action.created'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.workflow_draft.created' THEN RETURN actual_keys=ARRAY['stageCount','transitionCount']::text[];
    WHEN 'agency.workflow_draft.updated','agency.workflow_draft.archived' THEN RETURN actual_keys=ARRAY['changedFields']::text[];
    WHEN 'agency.document_template_draft.created' THEN RETURN actual_keys=ARRAY['contentLength','documentType','mappingCount']::text[];
    WHEN 'agency.document_template_draft.updated','agency.document_template_draft.archived' THEN RETURN actual_keys=ARRAY['changedFields','contentLength','mappingCount']::text[];
    WHEN 'agency.document_template_draft.previewed' THEN RETURN actual_keys=ARRAY['mappingCount','missingValueCount','status','version']::text[];
    WHEN 'agency.document_template_draft.demo_pdf_generated' THEN RETURN actual_keys=ARRAY['mappingCount','missingValueCount','pageCount','syntheticOnly','version']::text[];
    WHEN 'agency.automation_rule.created' THEN RETURN actual_keys=ARRAY['actionCount','trigger']::text[];
    WHEN 'agency.automation_rule.updated','agency.automation_rule.archived' THEN RETURN actual_keys=ARRAY['changedFields']::text[];
    WHEN 'agency.automation_scheduled_action.created' THEN
      RETURN actual_keys=ARRAY['actionIndex','delayMinutes','eventType','ruleId','ruleVersion']::text[]
        AND (p_changes->>'actionIndex') ~ '^[0-4]$'
        AND (p_changes->>'delayMinutes') ~ '^(?:[1-9][0-9]{0,3}|100[0-7][0-9]|10080)$'
        AND p_changes->>'eventType' IN ('claim.created','claim.stage_changed','task.created','task.status_changed')
        AND (p_changes->>'ruleId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (p_changes->>'ruleVersion') ~ '^[1-9][0-9]{0,8}$';
    ELSE RETURN false;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_workflow_automation_template_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_automation_scheduled_action;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='agency.automation_scheduled_action.created' THEN
      jsonb_typeof(p_changes)='object'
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
      AND public.ocs_audit_source_values_are_safe(p_event_type,p_changes)
    WHEN p_event_type IN ('agency.mitigation_partner.created','agency.mitigation_partner.updated') THEN
      jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_automation_scheduled_action(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_automation_scheduled_action(text,jsonb) FROM PUBLIC;

COMMENT ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) IS
  'Preserves the fail-closed audit validation chain and permits only minimized scheduled automation creation metadata.';

COMMIT;
