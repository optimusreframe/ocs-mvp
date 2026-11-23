BEGIN;
-- Newly routed tenant presentation setting. No generic table/id/status/lifecycle grant.
GRANT UPDATE(display_name) ON public.agencies TO ocs_app;

CREATE OR REPLACE FUNCTION ocs_audit_agency_company_profile_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type<>'agency.company_profile.updated' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  IF actual_keys<>ARRAY['changedFields']::text[] OR jsonb_typeof(p_changes->'changedFields')<>'array'
    OR jsonb_array_length(p_changes->'changedFields') NOT BETWEEN 1 AND 8
    OR NOT (p_changes->'changedFields' <@ '["displayName","legalName","contactEmail","contactPhone","city","website","licensedStates","brandColor"]'::jsonb)
    OR jsonb_array_length(p_changes->'changedFields')<>(SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_changes->'changedFields') AS fields(value)) THEN
    RETURN false;
  END IF;
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_agency_company_profile_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
