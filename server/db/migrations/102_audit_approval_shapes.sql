BEGIN;

CREATE FUNCTION ocs_audit_approval_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT LIKE 'approval.%' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'approval.draft.created' THEN RETURN actual_keys=ARRAY['actionType','claimId']::text[]
      OR actual_keys=ARRAY['actionType','claimId','externalDelivery','source']::text[];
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

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IS NOT NULL
    AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
$$;

REVOKE ALL ON FUNCTION ocs_audit_approval_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
