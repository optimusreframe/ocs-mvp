BEGIN;

CREATE TABLE public.provider_import_field_mappings (
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  mappings jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(mappings)='array'
    AND jsonb_array_length(mappings)<=50
    AND octet_length(mappings::text)<=16384
  ),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,source)
);

ALTER TABLE public.provider_import_field_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_field_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_field_mappings
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.provider_import_field_mappings FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT,INSERT,UPDATE ON public.provider_import_field_mappings TO ocs_app;
GRANT SELECT ON public.provider_import_field_mappings TO ocs_provider_sync_worker;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_provider_sync_worker;

COMMENT ON TABLE public.provider_import_field_mappings IS
  'Versioned agency/provider mapping metadata only. Values are not stored here. The API validates current custom-field classification and the provider worker receives read-only access under tenant RLS.';

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_provider_import_mappings;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='agency.provider_import_mappings.updated'
    OR public.ocs_audit_event_type_is_reviewed_before_provider_import_mappings(p_event_type)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed_before_provider_import_mappings(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)
  RENAME TO ocs_audit_event_shape_is_safe_before_provider_import_mappings;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='agency.provider_import_mappings.updated'
    THEN jsonb_typeof(p_changes)='object'
      AND (SELECT array_agg(object_key ORDER BY object_key)
        FROM jsonb_object_keys(p_changes) AS keys(object_key))=ARRAY['mappingCount','source','version']::text[]
      AND p_changes->>'source'=ANY(ARRAY['ClaimWizard','Airtable','Google Sheets']::text[])
      AND jsonb_typeof(p_changes->'mappingCount')='number'
      AND (p_changes->>'mappingCount') ~ '^(0|[1-9][0-9]?)$'
      AND jsonb_typeof(p_changes->'version')='number'
      AND (p_changes->>'version') ~ '^[1-9][0-9]{0,8}$'
    ELSE public.ocs_audit_event_shape_is_safe_before_provider_import_mappings(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe_before_provider_import_mappings(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_provider_import_mappings;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='agency.provider_import_mappings.updated'
    THEN jsonb_typeof(p_changes)='object'
      AND public.ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
      AND public.ocs_audit_event_type_is_reviewed(p_event_type)
      AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_changes_are_safe_before_provider_import_mappings(p_event_type,p_changes)
  END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe_before_provider_import_mappings(text,jsonb) FROM PUBLIC;

COMMIT;
