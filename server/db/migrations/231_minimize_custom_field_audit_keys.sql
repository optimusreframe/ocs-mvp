BEGIN;

-- Custom field keys are tenant-defined and may reveal the meaning of a
-- sensitive field. Keep only the number of fields changed in audit history.
CREATE OR REPLACE FUNCTION ocs_audit_core_entity_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'client.created','client.updated','client.deleted','client.restored','client.imported','client.custom_fields.updated',
    'claim.created','claim.assigned','claim.updated','claim.imported','claim.custom_fields.updated','claim_note.created',
    'policy.created','policy.updated','policy.archived','policy.extraction_draft.created','policy.extraction_draft.updated','policy.extraction_draft.submitted','policy.extraction_draft.approved','policy.extraction_draft.rejected','policy.extraction_draft.applied',
    'policyholder.created','policyholder.deleted','policyholder.updated','policyholder.archived','policyholder.restored',
    'property.created','property.updated','property.archived','property_mortgage.created','property_mortgage.updated','property_mortgage.archived',
    'task.created','task.updated','task.checklist_item_created','task.checklist_item_updated',
    'calendar_event.created','calendar_event.updated','calendar_event.cancelled'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'client.created' THEN RETURN actual_keys=ARRAY[]::text[];
    WHEN 'policy.created','property.created' THEN RETURN actual_keys IN (ARRAY[]::text[],ARRAY['changedFields','draftId','source']::text[]);
    WHEN 'client.updated' THEN RETURN actual_keys IN (ARRAY['changedFields']::text[],ARRAY['changedFields','draftId','source']::text[]);
    WHEN 'client.custom_fields.updated','claim.custom_fields.updated' THEN
      RETURN actual_keys=ARRAY['changedFieldCount']::text[]
        AND jsonb_typeof(p_changes->'changedFieldCount')='number'
        AND (p_changes->>'changedFieldCount') ~ '^(0|[1-9][0-9]?)$'
        AND (p_changes->>'changedFieldCount')::integer BETWEEN 0 AND 50;
    WHEN 'claim.updated' THEN RETURN actual_keys IN (ARRAY['changedFields']::text[],ARRAY['changedFields','draftId','source']::text[]);
    WHEN 'client.deleted' THEN RETURN actual_keys=ARRAY['mode']::text[];
    WHEN 'client.restored','policyholder.deleted' THEN RETURN actual_keys=ARRAY['previousStatus','status']::text[];
    WHEN 'client.imported' THEN RETURN actual_keys=ARRAY['importBatchId','source']::text[];
    WHEN 'claim.created' THEN RETURN actual_keys IN (ARRAY['stage','workflowVersion']::text[],ARRAY['draftId','source','stage','workflowVersion']::text[]);
    WHEN 'claim.assigned' THEN RETURN actual_keys IN (ARRAY['assigneeMembershipId']::text[],ARRAY['assigneeMembershipId','initialAssignment']::text[]);
    WHEN 'claim.imported' THEN RETURN actual_keys=ARRAY['importBatchId','matchedExistingClient','source']::text[];
    WHEN 'claim_note.created' THEN RETURN actual_keys=ARRAY['changedFields','visibility']::text[];
    WHEN 'policy.extraction_draft.created' THEN RETURN actual_keys IN (ARRAY['candidateFields','documentId','sourceMethod']::text[],ARRAY['sourceMethod','status']::text[]);
    WHEN 'policy.extraction_draft.updated' THEN RETURN actual_keys=ARRAY['candidateFields']::text[];
    WHEN 'policy.extraction_draft.submitted' THEN RETURN actual_keys=ARRAY['status','version']::text[];
    WHEN 'policy.extraction_draft.approved','policy.extraction_draft.rejected' THEN RETURN actual_keys=ARRAY['acceptedFields','reviewNotePresent','status','version']::text[];
    WHEN 'policy.extraction_draft.applied' THEN RETURN actual_keys=ARRAY['acceptedFields','status','version']::text[];
    WHEN 'policy.updated','property.updated','property_mortgage.updated' THEN
      RETURN actual_keys IN (ARRAY['changedFields','draftId','source']::text[],ARRAY['changedFields','previousStatus','status']::text[]);
    WHEN 'policy.archived','policyholder.updated','policyholder.archived','policyholder.restored','property.archived','property_mortgage.archived' THEN
      RETURN actual_keys=ARRAY['changedFields','previousStatus','status']::text[];
    WHEN 'policyholder.created' THEN RETURN actual_keys=ARRAY['changedFields','status']::text[];
    WHEN 'property_mortgage.created' THEN RETURN actual_keys IN (ARRAY['changedFields']::text[],ARRAY['changedFields','draftId','source']::text[]);
    WHEN 'task.created' THEN RETURN actual_keys=ARRAY['checklistRequired']::text[];
    WHEN 'task.updated' THEN RETURN actual_keys=ARRAY['changedFields','checklistRequired','previousStatus','status']::text[];
    WHEN 'task.checklist_item_created' THEN RETURN actual_keys=ARRAY['checklistItemId','isRequired']::text[];
    WHEN 'task.checklist_item_updated' THEN RETURN actual_keys=ARRAY['changedFields','checklistItemId','isCompleted','status']::text[];
    WHEN 'calendar_event.created' THEN RETURN actual_keys=ARRAY['claimId','eventType']::text[];
    WHEN 'calendar_event.updated' THEN RETURN actual_keys=ARRAY['changedFields','status']::text[];
    WHEN 'calendar_event.cancelled' THEN RETURN actual_keys IN (ARRAY['changedFields','status']::text[],ARRAY['previousStatus','status']::text[]);
    ELSE RETURN false;
  END CASE;
END
$$;

UPDATE audit_events
SET changes=jsonb_build_object('changedFieldCount',jsonb_array_length(changes->'changedFields'))
WHERE event_type IN ('client.custom_fields.updated','claim.custom_fields.updated')
  AND jsonb_typeof(changes->'changedFields')='array';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM audit_events
    WHERE event_type IN ('client.custom_fields.updated','claim.custom_fields.updated')
      AND changes ? 'changedFields'
  ) THEN
    RAISE EXCEPTION 'Could not minimize all custom-field audit keys.';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_core_entity_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
