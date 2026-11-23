BEGIN;

CREATE FUNCTION app_verify_policy_extraction_worker_identity(p_agency_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR current_setting('ocs.actor_id',true) IS NULL THEN
    RAISE EXCEPTION 'policy worker identity check is not authorized' USING ERRCODE='42501';
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.policy_extraction_worker_identities identity
    WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
      AND identity.worker_actor_id=current_setting('ocs.actor_id',true)::uuid
      AND identity.status='active'
  );
END
$$;

ALTER FUNCTION app_verify_policy_extraction_worker_identity(uuid) OWNER TO ocs_policy_job_transition;
REVOKE ALL ON FUNCTION app_verify_policy_extraction_worker_identity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_verify_policy_extraction_worker_identity(uuid) TO ocs_policy_worker;

COMMENT ON FUNCTION app_verify_policy_extraction_worker_identity(uuid) IS
  'Read-only check that the current policy extraction login is actively mapped to the requested tenant and actor; does not lease work or read documents.';

COMMIT;
