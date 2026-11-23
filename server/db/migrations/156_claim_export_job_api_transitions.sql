BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_claim_export_transition') THEN
    CREATE ROLE ocs_claim_export_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE ocs_claim_export_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_claim_export_transition;

REVOKE ALL ON claim_export_jobs FROM ocs_app;
GRANT SELECT ON claim_export_jobs TO ocs_app;
GRANT INSERT (id,agency_id,created_by,membership_id,filters) ON claim_export_jobs TO ocs_app;

GRANT SELECT (agency_id,id,membership_id,created_by,filters,status,attempts,available_at,
  failure_code,export_id,created_at,updated_at) ON claim_export_jobs TO ocs_claim_export_transition;
GRANT UPDATE (status,failure_code,updated_at) ON claim_export_jobs TO ocs_claim_export_transition;
GRANT SELECT (agency_id,id,user_id,status) ON memberships TO ocs_claim_export_transition;
GRANT INSERT (id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  ON audit_events TO ocs_claim_export_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_claim_export_transition;

CREATE FUNCTION app_cancel_claim_export_job(p_agency_id uuid,p_job_id uuid,p_actor_id uuid)
RETURNS TABLE(id uuid,filters jsonb,status text,attempts integer,available_at timestamptz,
  failure_code text,export_id uuid,created_at timestamptz,updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  current_job record;
  updated_job record;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_actor_id IS NULL OR current_setting('ocs.actor_id',true) IS DISTINCT FROM p_actor_id::text THEN
    RAISE EXCEPTION 'claim export cancellation is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT job.id,job.agency_id,job.membership_id,job.created_by,job.filters,job.status,job.attempts,
    job.available_at,job.failure_code,job.export_id,job.created_at,job.updated_at
  INTO current_job
  FROM public.claim_export_jobs job
  JOIN public.memberships membership ON membership.agency_id=job.agency_id
    AND membership.id=job.membership_id AND membership.user_id=p_actor_id AND membership.status='active'
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id AND job.created_by=p_actor_id;

  IF NOT FOUND THEN RETURN; END IF;
  IF current_job.status<>'queued' THEN RETURN; END IF;

  UPDATE public.claim_export_jobs job
  SET status='cancelled',failure_code='cancelled',updated_at=clock_timestamp()
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id AND job.status='queued'
  RETURNING job.id,job.filters,job.status,job.attempts,job.available_at,job.failure_code,
    job.export_id,job.created_at,job.updated_at INTO updated_job;
  IF NOT FOUND THEN RAISE EXCEPTION 'claim export job changed' USING ERRCODE='40001'; END IF;

  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency_id,p_actor_id,'claim_export_job.cancelled','claim_export_job',p_job_id,
    'success',jsonb_build_object('status','cancelled'),gen_random_uuid()::text);

  RETURN QUERY SELECT updated_job.id,updated_job.filters,updated_job.status,updated_job.attempts,
    updated_job.available_at,updated_job.failure_code,updated_job.export_id,updated_job.created_at,updated_job.updated_at;
END
$$;

ALTER FUNCTION app_cancel_claim_export_job(uuid,uuid,uuid) OWNER TO ocs_claim_export_transition;
REVOKE ALL ON FUNCTION app_cancel_claim_export_job(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_cancel_claim_export_job(uuid,uuid,uuid) TO ocs_app;
COMMENT ON FUNCTION app_cancel_claim_export_job(uuid,uuid,uuid) IS
  'Requester-only queued transition. The application role cannot directly update queue state; cancellation, active membership verification and audit insertion are atomic.';

COMMIT;
