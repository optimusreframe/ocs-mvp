BEGIN;

CREATE FUNCTION app_finish_claim_export_job_fenced(
  p_agency_id uuid,p_job_id uuid,p_lease_token uuid,p_export_id uuid,p_claim_ids uuid[],
  p_storage_key text,p_content_sha256 text,p_byte_size integer,p_failure_code text,
  p_max_attempts integer,p_base_delay_seconds integer
) RETURNS TABLE(
  id uuid,filters jsonb,status text,attempts integer,available_at timestamptz,
  failure_code text,export_id uuid,created_at timestamptz,updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  worker_actor uuid;
  current_job record;
BEGIN
  IF (session_user<>'ocs_claim_export_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_claim_export_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_job_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'claim export completion is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker_actor
  FROM public.claim_export_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'claim export worker identity is not active' USING ERRCODE='42501';
  END IF;

  SELECT job.status,job.lease_token,job.lease_actor_id,job.lease_expires_at
  INTO current_job
  FROM public.claim_export_jobs job
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id
  FOR UPDATE;

  -- Compare against wall time after the lock wait so an expired lease cannot finish late.
  IF NOT FOUND OR current_job.status<>'processing' OR current_job.lease_token<>p_lease_token
    OR current_job.lease_actor_id<>worker_actor OR current_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'claim export lease is no longer valid' USING ERRCODE='42501';
  END IF;

  RETURN QUERY SELECT * FROM public.app_finish_claim_export_job(
    p_agency_id,p_job_id,p_lease_token,p_export_id,p_claim_ids,p_storage_key,
    p_content_sha256,p_byte_size,p_failure_code,p_max_attempts,p_base_delay_seconds
  );
END
$$;

ALTER FUNCTION app_finish_claim_export_job_fenced(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer)
  OWNER TO ocs_claim_export_transition;
REVOKE ALL ON FUNCTION app_finish_claim_export_job_fenced(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_finish_claim_export_job_fenced(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer)
  TO ocs_claim_export_worker;
REVOKE EXECUTE ON FUNCTION app_finish_claim_export_job(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer)
  FROM ocs_claim_export_worker;

COMMENT ON FUNCTION app_finish_claim_export_job_fenced(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer) IS
  'Checks the active export worker identity and lease against wall time after acquiring the job lock before invoking the atomic authorization-rechecking finish transition.';

COMMIT;
