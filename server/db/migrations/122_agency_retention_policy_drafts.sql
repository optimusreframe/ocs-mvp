BEGIN;

CREATE TABLE agency_retention_policy_drafts (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  data_class text NOT NULL CHECK (data_class IN (
    'idempotency_snapshot','claim_export','policy_extraction_job','policy_extraction_draft',
    'document_metadata','document_blob','document_template_provenance','import_staging',
    'import_source_map','approval_record','portal_request','claim_note','finance_annotation',
    'audit_event','staff_session','portal_session','stepup_challenge','rate_limit_window'
  )),
  retention_days integer CHECK (retention_days IS NULL OR retention_days BETWEEN 1 AND 36500),
  legal_basis text CHECK (legal_basis IS NULL OR (length(legal_basis)<=500 AND legal_basis !~ '[[:cntrl:]]')),
  status text NOT NULL DEFAULT 'draft' CHECK (status='draft'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,data_class),
  CHECK ((retention_days IS NULL)=(legal_basis IS NULL))
);

CREATE INDEX agency_retention_policy_drafts_agency_class_idx
  ON agency_retention_policy_drafts(agency_id,data_class,updated_at DESC,id DESC);

ALTER TABLE agency_retention_policy_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_retention_policy_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_retention_policy_drafts
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_retention_policy_drafts TO ocs_app;

COMMENT ON TABLE agency_retention_policy_drafts IS
  'Tenant-scoped retention policy proposals. Drafts never activate or authorize deletion; periods and legal basis have no defaults.';

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_legacy;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IN ('agency.retention_policy_draft.created','agency.retention_policy_draft.updated')
      OR public.ocs_audit_event_type_is_reviewed_legacy(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

CREATE FUNCTION ocs_audit_retention_policy_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('agency.retention_policy_draft.created','agency.retention_policy_draft.updated') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  IF p_event_type='agency.retention_policy_draft.created' THEN
    RETURN actual_keys=ARRAY['dataClass','version']::text[];
  END IF;
  RETURN actual_keys=ARRAY['changedFields','dataClass','version']::text[];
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
    AND ocs_audit_retention_policy_shape_is_safe(p_event_type,p_changes)
$$;

REVOKE ALL ON FUNCTION ocs_audit_retention_policy_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
