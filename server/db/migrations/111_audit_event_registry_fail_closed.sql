BEGIN;

CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type=ANY(ARRAY[
    'agency.access-policy.updated',
    'agency.ai_policy.updated',
    'agency.automation_rule.archived',
    'agency.automation_rule.created',
    'agency.automation_rule.updated',
    'agency.created',
    'agency.custom_field.archived',
    'agency.custom_field.backfill.applied',
    'agency.custom_field.backfill.cancelled',
    'agency.custom_field.backfill.created',
    'agency.custom_field.backfill.rejected',
    'agency.custom_field.backfill.submitted',
    'agency.custom_field.created',
    'agency.custom_field.updated',
    'agency.document_template_draft.archived',
    'agency.document_template_draft.created',
    'agency.document_template_draft.demo_pdf_generated',
    'agency.document_template_draft.previewed',
    'agency.document_template_draft.updated',
    'agency.email_attachment_policy.updated',
    'agency.membership.updated',
    'agency.role_capabilities.updated',
    'agency.time_zone.updated',
    'agency.welcome_template.updated',
    'agency.workflow_draft.archived',
    'agency.workflow_draft.created',
    'agency.workflow_draft.updated',
    'approval.approved',
    'approval.cancelled',
    'approval.draft.created',
    'approval.draft.updated',
    'approval.pending_ai_proposal.revised',
    'approval.rejected',
    'approval.submitted',
    'authorization.denied',
    'calendar_event.cancelled',
    'calendar_event.created',
    'calendar_event.updated',
    'claim.assigned',
    'claim.created',
    'claim.custom_fields.backfilled',
    'claim.custom_fields.updated',
    'claim.imported',
    'claim.transitioned',
    'claim.updated',
    'claim_note.archived',
    'claim_note.created',
    'claim_note.restored',
    'claim_note.updated',
    'client.created',
    'client.custom_fields.backfilled',
    'client.custom_fields.updated',
    'client.deleted',
    'client.imported',
    'client.restored',
    'client.updated',
    'document.claim_linked',
    'document.content_downloaded',
    'document.content_integrity_failed',
    'document.content_quarantined',
    'document.metadata_archived',
    'document.metadata_registered',
    'document.metadata_restored',
    'document.metadata_updated',
    'document.policy_linked',
    'document.property_linked',
    'document.publication_revoked',
    'document.published',
    'document.scan_clean',
    'document.scan_rejected',
    'document.scan_unavailable',
    'document.template_artifact.generated',
    'email_match.associated',
    'email_match.cleared',
    'finance.annotation.created',
    'finance.annotation.deleted',
    'finance.annotation.updated',
    'import_batch.applied',
    'import_batch.cancelled',
    'import_batch.created',
    'import_batch.rejected',
    'import_batch.reversed',
    'import_batch.submitted',
    'mitigation_request.created',
    'mitigation_request.updated',
    'mitigation_share.activated',
    'mitigation_share.created',
    'mitigation_share.revoked',
    'mitigation_share.updated',
    'phone_match.associated',
    'phone_match.cleared',
    'policy.archived',
    'policy.created',
    'policy.document.content_downloaded',
    'policy.document.content_quarantined',
    'policy.document.metadata_archived',
    'policy.document.metadata_registered',
    'policy.document.metadata_restored',
    'policy.document.metadata_updated',
    'policy.extraction_draft.applied',
    'policy.extraction_draft.approved',
    'policy.extraction_draft.created',
    'policy.extraction_draft.rejected',
    'policy.extraction_draft.submitted',
    'policy.extraction_draft.updated',
    'policy.extraction_job.cancelled',
    'policy.extraction_job.failed',
    'policy.extraction_job.lease_reclaimed',
    'policy.extraction_job.leased',
    'policy.extraction_job.queued',
    'policy.extraction_job.retry_scheduled',
    'policy.extraction_job.succeeded',
    'policy.updated',
    'policyholder.archived',
    'policyholder.created',
    'policyholder.deleted',
    'policyholder.restored',
    'policyholder.updated',
    'portal.document.content_integrity_failed',
    'portal.document.downloaded',
    'portal_request.created',
    'portal_request.updated',
    'property.archived',
    'property.created',
    'property.updated',
    'property_mortgage.archived',
    'property_mortgage.created',
    'property_mortgage.updated',
    'task.checklist_item_created',
    'task.checklist_item_updated',
    'task.created',
    'task.updated'
  ]::text[])
$$;

CREATE FUNCTION ocs_audit_authorization_denied_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type<>'authorization.denied' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);
  RETURN actual_keys=ARRAY['method','route','statusCode']::text[];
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
REVOKE ALL ON FUNCTION ocs_audit_authorization_denied_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
