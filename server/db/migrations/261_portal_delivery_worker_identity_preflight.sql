BEGIN;

CREATE FUNCTION public.app_verify_portal_delivery_worker_identity(p_agency_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE active_identity boolean;
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000021'
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER') THEN
    RAISE EXCEPTION 'portal delivery worker identity check is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.status='active' AND agency.status='active'
  INTO active_identity
  FROM public.portal_delivery_worker_identities identity
  JOIN public.agencies agency ON agency.id=identity.agency_id
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
    AND identity.worker_actor_id='00000000-0000-4000-8000-000000000021';
  RETURN COALESCE(active_identity,false);
END $$;

ALTER FUNCTION public.app_verify_portal_delivery_worker_identity(uuid) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_verify_portal_delivery_worker_identity(uuid) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_verify_portal_delivery_worker_identity(uuid) TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_verify_portal_delivery_worker_identity(uuid) IS
  'Read-only tenant and database-login binding check for the portal delivery worker; it neither provisions identities nor leases work.';

COMMIT;
