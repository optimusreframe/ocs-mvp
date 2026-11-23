BEGIN;

ALTER TABLE adjuster_licenses
  DROP CONSTRAINT adjuster_licenses_status_check,
  ADD CONSTRAINT adjuster_licenses_status_check
    CHECK (status IN ('active','suspended','expired','revoked')),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_by uuid;

CREATE INDEX adjuster_licenses_membership_region_idx
  ON adjuster_licenses(agency_id,membership_id,region,valid_from,expires_at);

COMMENT ON COLUMN adjuster_licenses.status IS
  'Revoked is terminal; license records are retained as tenant-scoped operational history.';

CREATE FUNCTION ocs_audit_adjuster_license_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('agency.adjuster_license.created','agency.adjuster_license.updated','agency.adjuster_license.revoked') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.adjuster_license.created' THEN
      RETURN actual_keys=ARRAY['expiresAt','membershipId','region','status','validFrom']::text[]
        AND p_changes->>'membershipId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND p_changes->>'region' ~ '^[A-Z]{2}$'
        AND p_changes->>'status' IN ('active','suspended')
        AND p_changes->>'validFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        AND p_changes->>'expiresAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    WHEN 'agency.adjuster_license.updated' THEN
      RETURN actual_keys=ARRAY['changedFields','fromStatus','toStatus']::text[]
        AND jsonb_typeof(p_changes->'changedFields')='array'
        AND (p_changes->'changedFields') <@ '["expiresAt","region","status","validFrom"]'::jsonb
        AND jsonb_array_length(p_changes->'changedFields') BETWEEN 1 AND 4
        AND p_changes->>'fromStatus' IN ('active','suspended','expired')
        AND p_changes->>'toStatus' IN ('active','suspended','expired');
    WHEN 'agency.adjuster_license.revoked' THEN
      RETURN actual_keys=ARRAY['previousStatus','region','status']::text[]
        AND p_changes->>'previousStatus' IN ('active','suspended','expired')
        AND p_changes->>'region' ~ '^[A-Z]{2}$'
        AND p_changes->>'status'='revoked';
    ELSE RETURN false;
  END CASE;
END $$;
REVOKE ALL ON FUNCTION ocs_audit_adjuster_license_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_adjuster_license;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IN ('agency.adjuster_license.created','agency.adjuster_license.updated','agency.adjuster_license.revoked')
    OR public.ocs_audit_event_type_is_reviewed_before_adjuster_license(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0) AND ocs_audit_event_type_is_reviewed(p_event_type)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes) AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes) AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes) AND ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes) AND ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes) AND ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes) AND ocs_audit_claim_export_job_shape_is_safe(p_event_type,p_changes)
    AND public.ocs_audit_adjuster_license_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
