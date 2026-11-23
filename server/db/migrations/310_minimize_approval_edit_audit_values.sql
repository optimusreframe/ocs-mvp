BEGIN;

CREATE OR REPLACE FUNCTION ocs_audit_approval_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
  changed_fields jsonb;
  distinct_field_count integer;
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

  IF p_event_type IN ('approval.draft.updated','approval.pending_ai_proposal.revised') THEN
    IF actual_keys<>ARRAY['changedFields','status']::text[] THEN RETURN false; END IF;
    IF jsonb_typeof(p_changes->'status') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF (p_event_type='approval.draft.updated' AND p_changes->>'status'<>'draft')
      OR (p_event_type='approval.pending_ai_proposal.revised' AND p_changes->>'status'<>'pending') THEN RETURN false; END IF;
    changed_fields:=p_changes->'changedFields';
    IF jsonb_typeof(changed_fields)<>'array' OR jsonb_array_length(changed_fields) NOT BETWEEN 1 AND 4 THEN RETURN false; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(changed_fields) AS fields(value)
      WHERE jsonb_typeof(fields.value)<>'string'
        OR fields.value #>> '{}' NOT IN ('title','summary','preview','claimId')
    ) THEN RETURN false; END IF;
    SELECT count(DISTINCT fields.value #>> '{}') INTO distinct_field_count
    FROM jsonb_array_elements(changed_fields) AS fields(value);
    RETURN distinct_field_count=jsonb_array_length(changed_fields);
  END IF;

  CASE p_event_type
    WHEN 'approval.claim_link_removed' THEN
      RETURN actual_keys=ARRAY['claimId','source','status']::text[]
        AND (p_changes->>'claimId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND p_changes->>'source'='import_reversal'
        AND p_changes->>'status'='cancelled';
    WHEN 'approval.draft.created' THEN RETURN actual_keys=ARRAY['actionType','claimId']::text[]
      OR actual_keys=ARRAY['actionType','claimId','externalDelivery','source']::text[];
    WHEN 'approval.submitted' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'approval.approved' THEN RETURN actual_keys=ARRAY['classificationApplied','decisionNotePresent','status']::text[];
    WHEN 'approval.rejected' THEN RETURN actual_keys=ARRAY['classificationApplied','decisionNotePresent','status']::text[];
    WHEN 'approval.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus','status']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_approval_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
