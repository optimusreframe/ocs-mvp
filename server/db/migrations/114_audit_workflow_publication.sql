BEGIN;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_workflow_publication;

CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type='agency.workflow_draft.published'
    OR ocs_audit_event_type_is_reviewed_before_workflow_publication(p_event_type)
$$;

CREATE OR REPLACE FUNCTION ocs_audit_workflow_automation_template_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'agency.workflow_draft.created','agency.workflow_draft.updated','agency.workflow_draft.archived','agency.workflow_draft.published',
    'agency.document_template_draft.created','agency.document_template_draft.updated','agency.document_template_draft.archived',
    'agency.document_template_draft.previewed','agency.document_template_draft.demo_pdf_generated',
    'agency.automation_rule.created','agency.automation_rule.updated','agency.automation_rule.archived'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'agency.workflow_draft.created' THEN RETURN actual_keys=ARRAY['stageCount','transitionCount']::text[];
    WHEN 'agency.workflow_draft.updated','agency.workflow_draft.archived' THEN RETURN actual_keys=ARRAY['changedFields']::text[];
    WHEN 'agency.workflow_draft.published' THEN RETURN actual_keys=ARRAY['stageCount','transitionCount','workflowVersion']::text[];
    WHEN 'agency.document_template_draft.created' THEN RETURN actual_keys=ARRAY['contentLength','documentType','mappingCount']::text[];
    WHEN 'agency.document_template_draft.updated','agency.document_template_draft.archived' THEN RETURN actual_keys=ARRAY['changedFields','contentLength','mappingCount']::text[];
    WHEN 'agency.document_template_draft.previewed' THEN RETURN actual_keys=ARRAY['mappingCount','missingValueCount','status','version']::text[];
    WHEN 'agency.document_template_draft.demo_pdf_generated' THEN RETURN actual_keys=ARRAY['mappingCount','missingValueCount','pageCount','syntheticOnly','version']::text[];
    WHEN 'agency.automation_rule.created' THEN RETURN actual_keys=ARRAY['actionCount','trigger']::text[];
    WHEN 'agency.automation_rule.updated','agency.automation_rule.archived' THEN RETURN actual_keys=ARRAY['changedFields']::text[];
    ELSE RETURN false;
  END CASE;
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

REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_workflow_publication(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_workflow_automation_template_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
