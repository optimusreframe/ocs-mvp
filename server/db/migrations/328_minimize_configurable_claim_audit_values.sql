BEGIN;

-- Configurable stage names and transition keys can contain customer data.
-- Keep lifecycle facts while removing those values from new events and history.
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

  IF actual_keys=ARRAY['fromPresent','keyPresent','toPresent']::text[] THEN
    RETURN jsonb_typeof(p_changes->'fromPresent')='boolean' AND p_changes->>'fromPresent'='true'
      AND jsonb_typeof(p_changes->'keyPresent')='boolean' AND p_changes->>'keyPresent'='true'
      AND jsonb_typeof(p_changes->'toPresent')='boolean' AND p_changes->>'toPresent'='true';
  END IF;
  IF actual_keys=ARRAY['fromPresent','keyPresent','reasonPresent','toPresent']::text[] THEN
    RETURN jsonb_typeof(p_changes->'fromPresent')='boolean' AND p_changes->>'fromPresent'='true'
      AND jsonb_typeof(p_changes->'keyPresent')='boolean' AND p_changes->>'keyPresent'='true'
      AND jsonb_typeof(p_changes->'reasonPresent')='boolean'
      AND jsonb_typeof(p_changes->'toPresent')='boolean' AND p_changes->>'toPresent'='true';
  END IF;
  RETURN false;
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_claim_transition_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_core_entity_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_core_entity_shape_is_safe_before_claim_stage_minimization;

CREATE FUNCTION ocs_audit_core_entity_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type<>'claim.created' THEN
    RETURN public.ocs_audit_core_entity_shape_is_safe_before_claim_stage_minimization(p_event_type,p_changes);
  END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  IF actual_keys=ARRAY['stagePresent','workflowVersion']::text[] THEN
    RETURN jsonb_typeof(p_changes->'stagePresent')='boolean' AND p_changes->>'stagePresent'='true'
      AND jsonb_typeof(p_changes->'workflowVersion')='number'
      AND (p_changes->>'workflowVersion') ~ '^[1-9][0-9]{0,8}$';
  END IF;
  IF actual_keys=ARRAY['draftId','source','stagePresent','workflowVersion']::text[] THEN
    RETURN jsonb_typeof(p_changes->'draftId')='string'
      AND (p_changes->>'draftId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND jsonb_typeof(p_changes->'stagePresent')='boolean' AND p_changes->>'stagePresent'='true'
      AND jsonb_typeof(p_changes->'workflowVersion')='number'
      AND (p_changes->>'workflowVersion') ~ '^[1-9][0-9]{0,8}$';
  END IF;
  RETURN false;
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_core_entity_shape_is_safe(text,jsonb) FROM PUBLIC;

UPDATE audit_events
SET changes=jsonb_build_object('fromPresent',true,'keyPresent',true,'toPresent',true)
  || CASE WHEN changes ? 'reasonPresent'
    THEN jsonb_build_object('reasonPresent',changes->'reasonPresent')
    ELSE '{}'::jsonb
  END
WHERE event_type='claim.transitioned' AND changes ? 'from';

UPDATE audit_events
SET changes=jsonb_build_object('stagePresent',true,'workflowVersion',changes->'workflowVersion')
  || CASE WHEN changes ? 'draftId' THEN jsonb_build_object('draftId',changes->'draftId') ELSE '{}'::jsonb END
  || CASE WHEN changes ? 'source' THEN jsonb_build_object('source',changes->'source') ELSE '{}'::jsonb END
WHERE event_type='claim.created' AND changes ? 'stage';

COMMIT;
