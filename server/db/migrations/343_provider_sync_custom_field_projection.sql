BEGIN;

-- Provider sync needs current field schemas to project explicitly mapped values.
-- It never needs custom-field values already stored on clients or claims.
REVOKE ALL ON public.agency_custom_fields FROM PUBLIC,ocs_provider_sync_worker;
GRANT SELECT (agency_id,id,entity_type,field_key,field_type,options,required,classification,status,version)
  ON public.agency_custom_fields TO ocs_provider_sync_worker;
CREATE POLICY provider_sync_worker_active_custom_fields
  ON public.agency_custom_fields AS RESTRICTIVE FOR SELECT TO ocs_provider_sync_worker
  USING (status='active' AND classification IN ('internal','sensitive'));

COMMENT ON POLICY provider_sync_worker_active_custom_fields ON public.agency_custom_fields IS
  'Provider sync can read only active, non-restricted field definitions inside the current agency RLS boundary.';

COMMIT;
