BEGIN;

CREATE OR REPLACE FUNCTION app_finish_claim_export_job(p_agency_id uuid,p_job_id uuid,p_lease_token uuid,
  p_export_id uuid,p_claim_ids uuid[],p_storage_key text,p_content_sha256 text,p_byte_size integer,
  p_failure_code text,p_max_attempts integer,p_base_delay_seconds integer)
RETURNS TABLE(id uuid,filters jsonb,status text,attempts integer,available_at timestamptz,
  failure_code text,export_id uuid,created_at timestamptz,updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker record; job record; requester record; verified_ids uuid[]; expected_ids uuid[];
  result_status text; result_failure text; retry_seconds integer; expires_at timestamptz;
  now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_claim_export_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_claim_export_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_job_id IS NULL OR p_lease_token IS NULL
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 10
    OR p_base_delay_seconds IS NULL OR p_base_delay_seconds NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'claim export completion is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.claim_export_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'claim export worker identity is not active' USING ERRCODE='42501';
  END IF;
  SELECT candidate.id,candidate.created_by,candidate.membership_id,candidate.filters,candidate.status,candidate.attempts,
    candidate.lease_actor_id,candidate.lease_token,candidate.lease_expires_at
  INTO job FROM public.claim_export_jobs candidate
  WHERE candidate.agency_id=p_agency_id AND candidate.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'processing' OR job.lease_token<>p_lease_token
    OR job.lease_actor_id<>worker.worker_actor_id OR job.lease_expires_at<=now_at THEN
    RAISE EXCEPTION 'claim export lease is no longer valid' USING ERRCODE='42501';
  END IF;

  IF p_failure_code IS NULL THEN
    IF p_export_id IS NULL OR p_claim_ids IS NULL OR cardinality(p_claim_ids) NOT BETWEEN 1 AND 1000
      OR cardinality(ARRAY(SELECT DISTINCT unnest(p_claim_ids)))<>cardinality(p_claim_ids)
      OR p_storage_key IS DISTINCT FROM p_agency_id::text||'/exports/'||p_export_id::text||'.csv'
      OR p_content_sha256 IS NULL OR p_content_sha256 !~ '^[a-f0-9]{64}$'
      OR p_byte_size IS NULL OR p_byte_size NOT BETWEEN 1 AND 1048576 THEN
      p_failure_code:='source_changed';
    ELSE
      SELECT membership.id,membership.user_id,membership.role,membership.status,agency.status AS agency_status,
        COALESCE(capability.capabilities,'{}'::text[]) AS capabilities
      INTO requester
      FROM public.memberships membership
      JOIN public.agencies agency ON agency.id=membership.agency_id
      LEFT JOIN public.agency_role_capabilities capability ON capability.agency_id=membership.agency_id AND capability.role=membership.role
      WHERE membership.agency_id=p_agency_id AND membership.id=job.membership_id
        AND membership.user_id=job.created_by
      FOR SHARE OF membership,agency;
      IF NOT FOUND OR requester.status<>'active' OR requester.agency_status<>'active'
        OR (requester.role<>'agency_admin' AND NOT requester.capabilities @> ARRAY['claims.read']::text[]) THEN
        p_failure_code:='permission_changed';
      ELSE
        PERFORM 1 FROM public.agency_role_capabilities capability
        WHERE capability.agency_id=p_agency_id AND capability.role=requester.role FOR SHARE;
        PERFORM 1 FROM public.agency_access_policies policy
        WHERE policy.agency_id=p_agency_id AND policy.role=requester.role FOR SHARE;
        SELECT array_agg(rows.claim_id ORDER BY rows.claim_id)
        INTO verified_ids FROM public.app_read_leased_claim_export_rows(p_agency_id,p_job_id,p_lease_token) rows;
        SELECT array_agg(expected_id ORDER BY expected_id) INTO expected_ids
        FROM unnest(p_claim_ids) AS supplied(expected_id);
        IF verified_ids IS NULL OR cardinality(verified_ids)=0 THEN
          p_failure_code:='no_rows';
        ELSIF cardinality(verified_ids)>1000 THEN
          p_failure_code:='limit_exceeded';
        ELSIF verified_ids IS DISTINCT FROM expected_ids THEN
          p_failure_code:='permission_changed';
        END IF;
      END IF;
    END IF;
  ELSIF p_failure_code NOT IN ('storage_unavailable','worker_interrupted','permission_changed','source_changed','limit_exceeded','no_rows')
    OR p_export_id IS NOT NULL OR p_claim_ids IS NOT NULL OR p_storage_key IS NOT NULL
    OR p_content_sha256 IS NOT NULL OR p_byte_size IS NOT NULL THEN
    RAISE EXCEPTION 'claim export failure is invalid' USING ERRCODE='22023';
  END IF;

  IF p_failure_code IS NULL THEN
    expires_at:=now_at+interval '1 hour';
    INSERT INTO public.claim_exports(id,agency_id,created_by,claim_ids,storage_key,content_sha256,byte_size,row_count,status,expires_at)
    VALUES(p_export_id,p_agency_id,job.created_by,p_claim_ids,p_storage_key,p_content_sha256,p_byte_size,cardinality(p_claim_ids),'ready',expires_at);
    UPDATE public.claim_export_jobs current_job SET status='ready',export_id=p_export_id,
      failure_code=NULL,lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
    WHERE current_job.agency_id=p_agency_id AND current_job.id=p_job_id
    RETURNING current_job.id,current_job.filters,current_job.status,current_job.attempts,current_job.available_at,
      current_job.failure_code,current_job.export_id,current_job.created_at,current_job.updated_at INTO job;
    INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
    VALUES(gen_random_uuid(),p_agency_id,worker.worker_actor_id,'claim_export.created','claim_export',p_export_id,'success',
      jsonb_build_object('byteSize',p_byte_size,'claimCount',cardinality(p_claim_ids),'expiresAt',expires_at),gen_random_uuid()::text),
      (gen_random_uuid(),p_agency_id,worker.worker_actor_id,'claim_export_job.succeeded','claim_export_job',p_job_id,'success',
      jsonb_build_object('attempt',job.attempts,'status','ready'),gen_random_uuid()::text);
    RETURN QUERY SELECT job.id,job.filters,job.status,job.attempts,job.available_at,job.failure_code,job.export_id,job.created_at,job.updated_at;
    RETURN;
  END IF;

  IF p_failure_code IN ('storage_unavailable','worker_interrupted') AND job.attempts<p_max_attempts THEN
    retry_seconds:=LEAST(3600,p_base_delay_seconds*(2^LEAST(job.attempts-1,8))::integer);
    result_status:='queued';result_failure:=p_failure_code;
  ELSE
    retry_seconds:=NULL;result_status:='failed';result_failure:=CASE WHEN p_failure_code IN ('storage_unavailable','worker_interrupted') THEN 'worker_interrupted' ELSE p_failure_code END;
  END IF;
  UPDATE public.claim_export_jobs current_job SET status=result_status,failure_code=result_failure,
    available_at=CASE WHEN result_status='queued' THEN now_at+(retry_seconds*interval '1 second') ELSE current_job.available_at END,
    lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
  WHERE current_job.agency_id=p_agency_id AND current_job.id=p_job_id
  RETURNING current_job.id,current_job.filters,current_job.status,current_job.attempts,current_job.available_at,
    current_job.failure_code,current_job.export_id,current_job.created_at,current_job.updated_at INTO job;
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency_id,worker.worker_actor_id,
    CASE WHEN result_status='queued' THEN 'claim_export_job.retry_scheduled' ELSE 'claim_export_job.failed' END,
    'claim_export_job',p_job_id,CASE WHEN result_status='queued' THEN 'failure' ELSE 'failure' END,
    CASE WHEN result_status='queued' THEN jsonb_build_object('attempt',job.attempts,'failureCode',result_failure,
      'retryAfterSeconds',retry_seconds,'status','queued')
      ELSE jsonb_build_object('attempt',job.attempts,'failureCode',result_failure,'status','failed') END,gen_random_uuid()::text);
  RETURN QUERY SELECT job.id,job.filters,job.status,job.attempts,job.available_at,job.failure_code,job.export_id,job.created_at,job.updated_at;
END
$$;
ALTER FUNCTION app_finish_claim_export_job(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer) OWNER TO ocs_claim_export_transition;
REVOKE ALL ON FUNCTION app_finish_claim_export_job(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app_finish_claim_export_job(uuid,uuid,uuid,uuid,uuid[],text,text,integer,text,integer,integer) FROM ocs_claim_export_worker;

COMMIT;
