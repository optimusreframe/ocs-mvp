BEGIN;

CREATE FUNCTION app_finish_policy_extraction_job_fenced(
  p_agency_id uuid,p_job_id uuid,p_lease_token uuid,p_failure_code text,p_candidates jsonb,
  p_provider text,p_model text,p_engine_version text,p_max_attempts integer,p_base_delay_seconds integer
) RETURNS TABLE(
  id uuid,agency_id uuid,client_id uuid,document_id uuid,status text,attempts integer,
  available_at timestamptz,draft_id uuid,source_provider text,source_model text,
  source_engine_version text,failure_code text,created_at timestamptz,updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  worker_actor uuid;
  current_job record;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_job_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'policy extraction completion is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker_actor
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;

  SELECT job.status,job.lease_token,job.lease_actor_id,job.lease_expires_at
  INTO current_job
  FROM public.policy_extraction_jobs job
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id
  FOR UPDATE;

  -- Check wall time after acquiring the row lock. A time captured before a
  -- lock wait can let an expired worker finish after its lease has elapsed.
  IF NOT FOUND OR current_job.status<>'processing' OR current_job.lease_token<>p_lease_token
    OR current_job.lease_actor_id<>worker_actor OR current_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'policy extraction lease is no longer valid' USING ERRCODE='42501';
  END IF;

  RETURN QUERY SELECT * FROM public.app_finish_policy_extraction_job(
    p_agency_id,p_job_id,p_lease_token,p_failure_code,p_candidates,p_provider,p_model,
    p_engine_version,p_max_attempts,p_base_delay_seconds
  );
END
$$;

ALTER FUNCTION app_finish_policy_extraction_job_fenced(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer)
  OWNER TO ocs_policy_job_transition;
REVOKE ALL ON FUNCTION app_finish_policy_extraction_job_fenced(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_finish_policy_extraction_job_fenced(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer)
  TO ocs_policy_worker;
REVOKE EXECUTE ON FUNCTION app_finish_policy_extraction_job(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer)
  FROM ocs_policy_worker;

COMMENT ON FUNCTION app_finish_policy_extraction_job_fenced(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer) IS
  'Locks and checks the active worker identity and lease against wall time before invoking the atomic audited completion transition.';

COMMIT;
