BEGIN;

GRANT INSERT (id,agency_id,client_id,document_id,source_content_sha256,source_method,source_provider,
  source_model,source_engine_version,candidates,accepted_fields,status,version,created_by)
  ON policy_extraction_drafts TO ocs_policy_job_transition;
GRANT UPDATE (status,attempts,available_at,draft_id,source_provider,source_model,source_engine_version,
  failure_code,lease_actor_id,lease_token,lease_expires_at,updated_at)
  ON policy_extraction_jobs TO ocs_policy_job_transition;

CREATE FUNCTION app_finish_policy_extraction_job(p_agency_id uuid,p_job_id uuid,p_lease_token uuid,
  p_failure_code text,p_candidates jsonb,p_provider text,p_model text,p_engine_version text,
  p_max_attempts integer,p_base_delay_seconds integer)
RETURNS TABLE(id uuid,agency_id uuid,client_id uuid,document_id uuid,status text,attempts integer,
  available_at timestamptz,draft_id uuid,source_provider text,source_model text,source_engine_version text,
  failure_code text,created_at timestamptz,updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  worker record;
  job record;
  verified_source record;
  draft_key uuid;
  final_status text;
  final_failure text;
  retry_delay integer;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_job_id IS NULL OR p_lease_token IS NULL
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 10
    OR p_base_delay_seconds IS NULL OR p_base_delay_seconds NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'policy extraction completion is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;

  SELECT candidate.id,candidate.agency_id,candidate.client_id,candidate.document_id,candidate.status,
    candidate.attempts,candidate.source_content_sha256,candidate.lease_token,candidate.lease_actor_id,candidate.lease_expires_at
  INTO job
  FROM public.policy_extraction_jobs candidate
  WHERE candidate.agency_id=p_agency_id AND candidate.id=p_job_id
  FOR UPDATE;
  IF NOT FOUND OR job.status<>'processing' OR job.lease_token<>p_lease_token
    OR job.lease_actor_id<>worker.worker_actor_id OR job.lease_expires_at<=now_at THEN
    RAISE EXCEPTION 'policy extraction lease is no longer valid' USING ERRCODE='42501';
  END IF;

  IF p_failure_code IS NULL THEN
    IF p_candidates IS NULL OR jsonb_typeof(p_candidates)<>'object' OR p_candidates='{}'::jsonb
      OR octet_length(p_candidates::text)>32768
      OR p_provider IS NULL OR p_provider NOT IN ('openai','anthropic')
      OR p_model IS NULL OR p_model !~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$'
      OR p_engine_version IS NULL OR p_engine_version !~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$' THEN
      p_failure_code := 'invalid_result';
    ELSE
      SELECT * INTO verified_source
      FROM public.app_read_leased_policy_extraction_source(p_agency_id,p_job_id,p_lease_token);
      IF NOT FOUND THEN
        IF EXISTS(SELECT 1 FROM public.documents document WHERE document.agency_id=p_agency_id
          AND document.id=job.document_id AND document.content_sha256<>job.source_content_sha256) THEN
          p_failure_code := 'source_changed';
        ELSE
          p_failure_code := 'permission_changed';
        END IF;
      END IF;
    END IF;
  ELSIF p_failure_code NOT IN ('provider_unavailable','timeout','rate_limited','worker_interrupted',
    'provider_rejected','invalid_result','source_changed','permission_changed')
    OR p_candidates IS NOT NULL OR p_provider IS NOT NULL OR p_model IS NOT NULL OR p_engine_version IS NOT NULL THEN
    RAISE EXCEPTION 'policy extraction failure is invalid' USING ERRCODE='22023';
  END IF;

  IF p_failure_code IS NULL THEN
    draft_key := gen_random_uuid();
    INSERT INTO public.policy_extraction_drafts(id,agency_id,client_id,document_id,source_content_sha256,
      source_method,source_provider,source_model,source_engine_version,candidates,accepted_fields,status,version,created_by)
    VALUES(draft_key,p_agency_id,job.client_id,job.document_id,job.source_content_sha256,'automated',
      p_provider,p_model,p_engine_version,p_candidates,'[]'::jsonb,'pending_review',1,worker.worker_actor_id);

    UPDATE public.policy_extraction_jobs AS current_job
    SET status='succeeded',draft_id=draft_key,source_provider=p_provider,source_model=p_model,
      source_engine_version=p_engine_version,failure_code=NULL,lease_actor_id=NULL,lease_token=NULL,
      lease_expires_at=NULL,updated_at=now_at
    WHERE current_job.agency_id=p_agency_id AND current_job.id=p_job_id
    RETURNING current_job.id,current_job.agency_id,current_job.client_id,current_job.document_id,current_job.status,
      current_job.attempts,current_job.available_at,current_job.draft_id,current_job.source_provider,
      current_job.source_model,current_job.source_engine_version,current_job.failure_code,current_job.created_at,current_job.updated_at
    INTO job;

    INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
    VALUES(gen_random_uuid(),p_agency_id,worker.worker_actor_id,'policy.extraction_draft.created',
      'policy_extraction_draft',draft_key,'success',jsonb_build_object('sourceMethod','automated','status','pending_review'),gen_random_uuid()::text),
      (gen_random_uuid(),p_agency_id,worker.worker_actor_id,'policy.extraction_job.succeeded',
      'policy_extraction_job',p_job_id,'success',jsonb_build_object('status','succeeded','attempt',job.attempts,'draftId',draft_key,
        'provider',p_provider,'model',p_model,'version',p_engine_version),gen_random_uuid()::text);
  ELSE
    final_failure := p_failure_code;
    IF p_failure_code IN ('provider_unavailable','timeout','rate_limited','worker_interrupted') AND job.attempts<p_max_attempts THEN
      retry_delay := LEAST(3600,p_base_delay_seconds*(2^LEAST(job.attempts-1,8))::integer);
      final_status := 'queued';
    ELSE
      final_status := 'failed';
    END IF;

    UPDATE public.policy_extraction_jobs AS current_job
    SET status=final_status,failure_code=final_failure,
      available_at=CASE WHEN final_status='queued' THEN now_at+(retry_delay*interval '1 second') ELSE current_job.available_at END,
      lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
    WHERE current_job.agency_id=p_agency_id AND current_job.id=p_job_id
    RETURNING current_job.id,current_job.agency_id,current_job.client_id,current_job.document_id,current_job.status,
      current_job.attempts,current_job.available_at,current_job.draft_id,current_job.source_provider,
      current_job.source_model,current_job.source_engine_version,current_job.failure_code,current_job.created_at,current_job.updated_at
    INTO job;

    INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
    VALUES(gen_random_uuid(),p_agency_id,worker.worker_actor_id,
      CASE WHEN final_status='queued' THEN 'policy.extraction_job.retry_scheduled' ELSE 'policy.extraction_job.failed' END,
      'policy_extraction_job',p_job_id,CASE WHEN final_status='queued' THEN 'success' ELSE 'failure' END,
      jsonb_build_object('status',final_status,'attempt',job.attempts,'failureCode',final_failure,
        'retryAfterSeconds',retry_delay),gen_random_uuid()::text);
  END IF;

  RETURN QUERY SELECT job.id,job.agency_id,job.client_id,job.document_id,job.status,job.attempts,
    job.available_at,job.draft_id,job.source_provider,job.source_model,job.source_engine_version,
    job.failure_code,job.created_at,job.updated_at;
END
$$;

ALTER FUNCTION app_finish_policy_extraction_job(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer)
  OWNER TO ocs_policy_job_transition;
REVOKE ALL ON FUNCTION app_finish_policy_extraction_job(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_finish_policy_extraction_job(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer)
  TO ocs_policy_worker;

COMMENT ON FUNCTION app_finish_policy_extraction_job(uuid,uuid,uuid,text,jsonb,text,text,text,integer,integer) IS
  'Validates the active lease, rechecks source authorization before success, and atomically creates a pending human-review draft with job completion; failure retries use a closed code set and bounded backoff.';

COMMIT;
