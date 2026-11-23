BEGIN;

CREATE FUNCTION ocs_audit_integration_inbox_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'agency.integration_connection.proposed','integration_inbox.received','integration_inbox.triaged',
    'integration_inbox.associated','integration_inbox.drafted','integration_inbox.ignored'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.integration_connection.proposed' THEN
      RETURN actual_keys=ARRAY['accessMode','provider','status','version']::text[]
        AND p_changes->>'provider' IN ('gmail','google_sheets','vonage','whatsapp')
        AND ((p_changes->>'provider'='whatsapp' AND p_changes->>'accessMode'='inbound_review_only')
          OR (p_changes->>'provider'<>'whatsapp' AND p_changes->>'accessMode'='read_only'))
        AND p_changes->>'status'='disconnected' AND (p_changes->>'version') ~ '^[1-9][0-9]{0,8}$';
    WHEN 'integration_inbox.received' THEN
      RETURN actual_keys=ARRAY['eventType','provider','status','synthetic']::text[]
        AND ((p_changes->>'provider'='gmail' AND p_changes->>'eventType'='gmail.message.received')
          OR (p_changes->>'provider'='google_sheets' AND p_changes->>'eventType'='google_sheets.snapshot.available')
          OR (p_changes->>'provider'='vonage' AND p_changes->>'eventType' IN ('vonage.call.recorded','vonage.message.received'))
          OR (p_changes->>'provider'='whatsapp' AND p_changes->>'eventType'='whatsapp.message.received'))
        AND p_changes->>'status'='received' AND p_changes->>'synthetic'='true';
    WHEN 'integration_inbox.triaged' THEN
      RETURN actual_keys=ARRAY['candidateCount','status','version']::text[]
        AND (p_changes->>'candidateCount') ~ '^(0|[1-9]|1[0-9]|20)$'
        AND p_changes->>'status'='needs_review' AND (p_changes->>'version') ~ '^[2-9][0-9]{0,8}$';
    WHEN 'integration_inbox.associated','integration_inbox.drafted','integration_inbox.ignored' THEN
      RETURN actual_keys=ARRAY['source','status','version']::text[]
        AND p_changes->>'source'='human_review'
        AND ((p_event_type='integration_inbox.associated' AND p_changes->>'status'='associated')
          OR (p_event_type='integration_inbox.drafted' AND p_changes->>'status'='drafted')
          OR (p_event_type='integration_inbox.ignored' AND p_changes->>'status'='ignored'))
        AND (p_changes->>'version') ~ '^[3-9][0-9]{0,8}$';
    ELSE RETURN false;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_integration_inbox_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_integration_inbox;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IN (
    'agency.integration_connection.proposed','integration_inbox.received','integration_inbox.triaged',
    'integration_inbox.associated','integration_inbox.drafted','integration_inbox.ignored'
  ) OR public.ocs_audit_event_type_is_reviewed_before_integration_inbox(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed_before_integration_inbox(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb)
  RENAME TO ocs_audit_source_values_safe_before_integration_inbox;
CREATE FUNCTION public.ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_event_type IN ('integration_inbox.associated','integration_inbox.drafted','integration_inbox.ignored')
    AND p_changes ? 'source' THEN
    RETURN jsonb_typeof(p_changes->'source')='string' AND p_changes->>'source'='human_review'
      AND public.ocs_audit_source_values_safe_before_integration_inbox(p_event_type,p_changes-'source');
  END IF;
  RETURN public.ocs_audit_source_values_safe_before_integration_inbox(p_event_type,p_changes);
END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_safe_before_integration_inbox(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_safe_before_integration_inbox;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type IN (
      'agency.integration_connection.proposed','integration_inbox.received','integration_inbox.triaged',
      'integration_inbox.associated','integration_inbox.drafted','integration_inbox.ignored'
    ) THEN
      p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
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
      AND public.ocs_audit_agency_company_profile_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_authorization_denied_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_claim_document_extraction_shape_is_safe(p_event_type,p_changes)
      AND public.ocs_audit_source_values_are_safe(p_event_type,p_changes)
      AND public.ocs_audit_integration_inbox_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_safe_before_integration_inbox(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_safe_before_integration_inbox(text,jsonb) FROM PUBLIC;

COMMENT ON FUNCTION public.ocs_audit_integration_inbox_shape_is_safe(text,jsonb) IS
  'Constrains synthetic integration inbox audit records to fixed providers, states, reviewer markers, and bounded counts; event and content digests are excluded.';

COMMIT;
