BEGIN;

-- The API may learn whether a channel can be queued, but never reads worker
-- identities, credential metadata, secret references, or secret values.
GRANT SELECT ON public.portal_delivery_worker_identities,public.portal_provider_credentials
  TO ocs_runtime_identity_verifier;
GRANT EXECUTE ON FUNCTION public.portal_provider_credential_config_is_valid(uuid,text,jsonb,jsonb)
  TO ocs_runtime_identity_verifier;

CREATE FUNCTION public.app_portal_delivery_worker_runtime_database_matches(
  p_agency_id uuid,p_database_resource_id text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_agency_id IS NOT NULL
    AND p_database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND position('..' IN p_database_resource_id)=0
    AND current_setting('ocs.agency_id',true)=p_agency_id::text
    AND pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    AND EXISTS (
      SELECT 1 FROM public.agencies agency
      JOIN public.ocs_runtime_identity runtime_identity
        ON runtime_identity.agency_id=agency.id AND runtime_identity.singleton=true
      WHERE agency.id=p_agency_id AND agency.status='active'
        AND runtime_identity.database_resource_id=p_database_resource_id
    );
$$;
ALTER FUNCTION public.app_portal_delivery_worker_runtime_database_matches(uuid,text) OWNER TO ocs_runtime_identity_verifier;
REVOKE ALL ON FUNCTION public.app_portal_delivery_worker_runtime_database_matches(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_portal_delivery_worker_runtime_database_matches(uuid,text) TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_portal_delivery_worker_runtime_database_matches(uuid,text) IS
  'Returns only a boolean after a portal-delivery worker-role session matches the signed tenant database marker.';

CREATE FUNCTION public.app_portal_delivery_channel_readiness(
  p_agency_id uuid,p_provider text,p_database_resource_id text
) RETURNS TABLE(channel_ready boolean,observed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker_ready boolean; credential_ready boolean;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR NOT pg_has_role(session_user,'ocs_app','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_provider IS NULL OR p_provider NOT IN ('gmail','vonage')
    OR p_database_resource_id IS NULL
    OR p_database_resource_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    OR position('..' IN p_database_resource_id)>0 THEN
    RAISE EXCEPTION 'portal delivery channel readiness is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.agencies agency
    JOIN public.ocs_runtime_identity runtime_identity
      ON runtime_identity.agency_id=agency.id AND runtime_identity.singleton=true
    JOIN public.portal_delivery_worker_identities worker_identity
      ON worker_identity.agency_id=agency.id AND worker_identity.status='active'
      AND worker_identity.worker_actor_id='00000000-0000-4000-8000-000000000021'
    JOIN pg_catalog.pg_roles worker_login ON worker_login.rolname=worker_identity.db_role AND worker_login.rolcanlogin
    WHERE agency.id=p_agency_id AND agency.status='active'
      AND runtime_identity.database_resource_id=p_database_resource_id
      AND worker_identity.db_role<>'ocs_app'
      AND pg_has_role(worker_identity.db_role,'ocs_portal_delivery_worker','MEMBER')
  ) INTO worker_ready;

  SELECT EXISTS (
    SELECT 1 FROM public.portal_provider_credentials credential
    WHERE credential.agency_id=p_agency_id AND credential.provider=p_provider AND credential.status='active'
      AND public.portal_provider_credential_config_is_valid(
        credential.agency_id,credential.provider,credential.public_config,credential.secret_references)
  ) INTO credential_ready;

  RETURN QUERY SELECT COALESCE(worker_ready AND credential_ready,false),clock_timestamp();
END $$;

ALTER FUNCTION public.app_portal_delivery_channel_readiness(uuid,text,text) OWNER TO ocs_runtime_identity_verifier;
REVOKE ALL ON FUNCTION public.app_portal_delivery_channel_readiness(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_portal_delivery_channel_readiness(uuid,text,text) TO ocs_app;
COMMENT ON FUNCTION public.app_portal_delivery_channel_readiness(uuid,text,text) IS
  'Returns only channel_ready and observation time to the tenant API; verifies the signed DB marker, active dedicated worker login membership, and active credential metadata without exposing references or secrets.';

COMMIT;
