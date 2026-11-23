BEGIN;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_claim_link_removal;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type='approval.claim_link_removed'
      OR public.ocs_audit_event_type_is_reviewed_before_claim_link_removal(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_approval_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type='automation.approval_draft.created' THEN
    IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
    SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
      INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
    RETURN actual_keys=ARRAY['actionType','eventType','ruleId','ruleVersion']::text[]
      AND p_changes->>'actionType' IN ('email_draft','sms_draft','call_draft','document_draft','call_note','document_generation','portal_update','payment_proposal','signature_packet','workflow_change','ai_proposal')
      AND p_changes->>'eventType' IN ('claim.created','claim.updated','claim.stage_changed','task.created','task.status_changed','task.overdue','document.uploaded','communication.received')
      AND (p_changes->>'ruleId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND (p_changes->>'ruleVersion') ~ '^[1-9][0-9]{0,8}$';
  END IF;
  IF p_event_type NOT LIKE 'approval.%' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'approval.claim_link_removed' THEN
      RETURN actual_keys=ARRAY['claimId','source','status']::text[]
        AND (p_changes->>'claimId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND p_changes->>'source'='import_reversal'
        AND p_changes->>'status'='cancelled';
    WHEN 'approval.draft.created' THEN RETURN actual_keys=ARRAY['actionType','claimId']::text[] OR actual_keys=ARRAY['actionType','claimId','externalDelivery','source']::text[];
    WHEN 'approval.draft.updated' THEN RETURN actual_keys=ARRAY['changedFields','status']::text[];
    WHEN 'approval.pending_ai_proposal.revised' THEN RETURN actual_keys=ARRAY['changedFields','status']::text[];
    WHEN 'approval.submitted' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'approval.approved' THEN RETURN actual_keys=ARRAY['classificationApplied','decisionNotePresent','status']::text[];
    WHEN 'approval.rejected' THEN RETURN actual_keys=ARRAY['classificationApplied','decisionNotePresent','status']::text[];
    WHEN 'approval.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus','status']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;

COMMIT;
