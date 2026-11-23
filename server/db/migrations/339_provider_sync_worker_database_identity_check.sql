BEGIN;

CREATE FUNCTION public.app_provider_sync_worker_runtime_database_matches(
  p_agency_id uuid,p_database_resource_id text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_agency_id IS NOT NULL
    AND p_database_resource_id IS NOT NULL
    AND p_database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND position('..' IN p_database_resource_id)=0
    AND current_setting('ocs.agency_id',true)=p_agency_id::text
    AND pg_has_role(session_user,'ocs_provider_sync_worker','MEMBER')
    AND EXISTS (
      SELECT 1 FROM public.agencies AS agency
      JOIN public.ocs_runtime_identity AS runtime_identity
        ON runtime_identity.agency_id=agency.id AND runtime_identity.singleton=true
      WHERE agency.id=p_agency_id AND agency.status='active'
        AND runtime_identity.database_resource_id=p_database_resource_id
    );
$$;

ALTER FUNCTION public.app_provider_sync_worker_runtime_database_matches(uuid,text)
  OWNER TO ocs_runtime_identity_verifier;
REVOKE ALL ON FUNCTION public.app_provider_sync_worker_runtime_database_matches(uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_provider_sync_worker_runtime_database_matches(uuid,text)
  TO ocs_provider_sync_worker;

COMMENT ON FUNCTION public.app_provider_sync_worker_runtime_database_matches(uuid,text) IS
  'Returns only a boolean after a provider-sync worker-role session matches the signed agency-dedicated database marker.';

COMMIT;
