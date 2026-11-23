BEGIN;

CREATE FUNCTION ocs_audit_configuration_custom_field_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'agency.time_zone.updated','agency.welcome_template.updated','agency.email_attachment_policy.updated','agency.ai_policy.updated',
    'agency.custom_field.created','agency.custom_field.updated','agency.custom_field.archived',
    'agency.custom_field.backfill.created','agency.custom_field.backfill.submitted','agency.custom_field.backfill.rejected',
    'agency.custom_field.backfill.applied','agency.custom_field.backfill.cancelled',
    'client.custom_fields.backfilled','claim.custom_fields.backfilled'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'agency.time_zone.updated' THEN RETURN actual_keys=ARRAY['from','to']::text[];
    WHEN 'agency.welcome_template.updated' THEN RETURN actual_keys=ARRAY['version']::text[];
    WHEN 'agency.email_attachment_policy.updated' THEN RETURN actual_keys=ARRAY['allowedMediaTypes','enabled','maxAttachmentBytes']::text[];
    WHEN 'agency.ai_policy.updated' THEN RETURN actual_keys=ARRAY['changedFields','executionEnabled','providerConnected']::text[];
    WHEN 'agency.custom_field.created' THEN RETURN actual_keys=ARRAY['entityType','fieldType']::text[];
    WHEN 'agency.custom_field.updated','agency.custom_field.archived' THEN
      RETURN actual_keys IN (ARRAY['changedFields','entityType']::text[],ARRAY['backfillId','changedFields']::text[],ARRAY['backfillId','changedFields','entityType']::text[]);
    WHEN 'agency.custom_field.backfill.created' THEN RETURN actual_keys=ARRAY['entityType','fieldId','itemCount','setRequired']::text[];
    WHEN 'agency.custom_field.backfill.submitted' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'agency.custom_field.backfill.rejected' THEN RETURN actual_keys=ARRAY['itemCount']::text[];
    WHEN 'agency.custom_field.backfill.applied' THEN RETURN actual_keys=ARRAY['itemCount','setRequired']::text[];
    WHEN 'agency.custom_field.backfill.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus']::text[];
    WHEN 'client.custom_fields.backfilled','claim.custom_fields.backfilled' THEN RETURN actual_keys=ARRAY['backfillId','fieldId']::text[];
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
    AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
$$;

REVOKE ALL ON FUNCTION ocs_audit_configuration_custom_field_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
