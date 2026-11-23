BEGIN;

ALTER TABLE agency_role_capabilities
  DROP CONSTRAINT agency_role_capabilities_capabilities_check;

ALTER TABLE agency_role_capabilities
  ADD CONSTRAINT agency_role_capabilities_capabilities_check
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign','claims.reopen',
    'tasks.read','tasks.write','tasks.reopen','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','documents.publish','documents.extract','documents.review_extraction',
    'portal_requests.read','portal_requests.write','mitigation_requests.read','mitigation_requests.write',
    'mitigation_shares.manage','approvals.read','approvals.write','approvals.decide','activity.read','automations.manage',
    'workflows.manage','workflows.publish','documents.templates.manage','finance.read','finance.reconcile',
    'support.tickets.read','support.tickets.write','support.tickets.assign'
  ]::text[]);

-- Preserve the current audit wrapper chain and its prior minimization rules.
ALTER FUNCTION ocs_audit_core_entity_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_core_entity_shape_is_safe_before_task_reopen;

CREATE FUNCTION ocs_audit_core_entity_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type='task.updated' AND p_changes ? 'reasonPresent' THEN
    IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
    SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
      INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
    RETURN actual_keys=ARRAY['changedFields','checklistRequired','previousStatus','reasonPresent','status']::text[]
      AND p_changes->'changedFields'='["status"]'::jsonb
      AND jsonb_typeof(p_changes->'checklistRequired')='boolean'
      AND p_changes->'previousStatus'='"done"'::jsonb
      AND p_changes->'status'='"open"'::jsonb
      AND p_changes->'reasonPresent'='true'::jsonb;
  END IF;
  RETURN public.ocs_audit_core_entity_shape_is_safe_before_task_reopen(p_event_type,p_changes);
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_core_entity_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
