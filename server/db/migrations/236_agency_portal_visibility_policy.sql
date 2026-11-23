BEGIN;

CREATE TABLE agency_portal_visibility_policies (
  agency_id uuid PRIMARY KEY REFERENCES agencies(id),
  show_progress boolean NOT NULL DEFAULT true,
  show_documents boolean NOT NULL DEFAULT true,
  allow_requests boolean NOT NULL DEFAULT true,
  allow_appointments boolean NOT NULL DEFAULT true,
  allow_support boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE agency_portal_visibility_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_portal_visibility_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_portal_visibility_policies
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON agency_portal_visibility_policies TO ocs_app;

CREATE FUNCTION ocs_audit_portal_visibility_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type<>'agency.portal_visibility.updated' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  IF actual_keys<>ARRAY['changedFields']::text[] OR jsonb_typeof(p_changes->'changedFields')<>'array'
    OR jsonb_array_length(p_changes->'changedFields') NOT BETWEEN 1 AND 5
    OR NOT (p_changes->'changedFields' <@ '["progress","documents","requests","appointments","support"]'::jsonb)
    OR jsonb_array_length(p_changes->'changedFields')<>(SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_changes->'changedFields') AS fields(value)) THEN
    RETURN false;
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_portal_visibility_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_portal_visibility;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='agency.portal_visibility.updated'
    OR public.ocs_audit_event_type_is_reviewed_before_portal_visibility(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_portal_visibility(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_event_shape_is_safe_before_portal_visibility;
CREATE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='agency.portal_visibility.updated'
    THEN public.ocs_audit_portal_visibility_shape_is_safe(p_event_type,p_changes)
    ELSE public.ocs_audit_event_shape_is_safe_before_portal_visibility(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe_before_portal_visibility(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_are_safe_before_portal_visibility;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.ocs_audit_changes_are_safe_before_portal_visibility(p_event_type,p_changes)
    AND public.ocs_audit_portal_visibility_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_portal_visibility(text,jsonb) FROM PUBLIC;

COMMIT;
