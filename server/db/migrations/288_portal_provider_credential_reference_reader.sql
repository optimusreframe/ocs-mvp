BEGIN;

CREATE FUNCTION public.app_resolve_portal_provider_credential(
  p_agency_id uuid,p_provider text,p_expected_status text
) RETURNS TABLE(
  agency_id uuid,provider text,status text,credential_version text,credential_row_version integer,
  public_config jsonb,secret_references jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker_actor uuid:='00000000-0000-4000-8000-000000000021'::uuid;
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_provider IS NULL OR p_provider NOT IN ('gmail','vonage')
    OR p_expected_status IS NULL OR p_expected_status NOT IN ('active','awaiting_verification')
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'portal provider credential lookup is invalid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.portal_delivery_worker_identities identity
      JOIN public.agencies agency ON agency.id=identity.agency_id
      WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
        AND identity.worker_actor_id=worker_actor AND identity.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant portal delivery worker is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT credential.agency_id,credential.provider,credential.status,credential.credential_version,
    credential.version,credential.public_config,credential.secret_references
    FROM public.portal_provider_credentials credential
    WHERE credential.agency_id=p_agency_id AND credential.provider=p_provider
      AND credential.status=p_expected_status;
END $$;
ALTER FUNCTION public.app_resolve_portal_provider_credential(uuid,text,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_resolve_portal_provider_credential(uuid,text,text)
  FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_resolve_portal_provider_credential(uuid,text,text) TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_resolve_portal_provider_credential(uuid,text,text) IS
  'Worker-only tenant-bound lookup of allowlisted provider metadata and opaque pinned secret references. It returns no secret bytes and makes no provider call.';

COMMIT;
