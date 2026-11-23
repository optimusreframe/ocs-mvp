BEGIN;

-- The lease may expire while the transition waits for the reservation row.
-- Recheck the wall clock after both job and reservation locks are held and
-- immediately before recording provider_started.
CREATE OR REPLACE FUNCTION app_mark_policy_extraction_ai_usage_started(p_agency_id uuid,p_job_id uuid,p_attempt integer,
  p_lease_token uuid,p_reservation_id uuid)
RETURNS TABLE(reservation_id uuid,provider_started_at timestamptz,duplicate boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  job record;
  reservation public.agency_ai_usage_reservations%ROWTYPE;
  policy_settings jsonb;
  started timestamptz;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_job_id IS NULL
    OR p_attempt IS NULL OR p_attempt NOT BETWEEN 1 AND 10 OR p_lease_token IS NULL OR p_reservation_id IS NULL THEN
    RAISE EXCEPTION 'policy extraction usage start is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  SELECT extraction.status,extraction.attempts,extraction.lease_actor_id,extraction.lease_token,extraction.lease_expires_at
    INTO job FROM public.policy_extraction_jobs extraction
    WHERE extraction.agency_id=p_agency_id AND extraction.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'processing' OR job.attempts<>p_attempt OR job.lease_actor_id<>worker.worker_actor_id
    OR job.lease_token<>p_lease_token OR job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'policy extraction lease is no longer current' USING ERRCODE='42501';
  END IF;
  SELECT usage.* INTO reservation FROM public.agency_ai_usage_reservations usage
    WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.worker_actor_id<>worker.worker_actor_id OR reservation.status<>'reserved'
    OR reservation.policy_extraction_job_id<>p_job_id OR reservation.policy_extraction_attempt<>p_attempt THEN
    RAISE EXCEPTION 'AI usage reservation does not match the active extraction lease' USING ERRCODE='42501';
  END IF;
  -- FOR UPDATE can wait beyond the lease deadline. The check before this lock
  -- is not sufficient authorization to start billable provider work.
  IF job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'policy extraction lease expired before provider start' USING ERRCODE='42501';
  END IF;
  SELECT policy.settings INTO policy_settings FROM public.agency_ai_policies policy
    WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND OR policy_settings->>'provider' IS DISTINCT FROM reservation.provider
    OR policy_settings->>'model' IS DISTINCT FROM reservation.model THEN
    RAISE EXCEPTION 'policy extraction AI policy no longer authorizes this provider and model' USING ERRCODE='42501';
  END IF;
  IF reservation.provider_started_at IS NOT NULL THEN
    RETURN QUERY SELECT reservation.id,reservation.provider_started_at,true; RETURN;
  END IF;
  UPDATE public.agency_ai_usage_reservations usage SET provider_started_at=clock_timestamp()
    WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id RETURNING usage.provider_started_at INTO started;
  INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
    VALUES(p_agency_id,p_reservation_id,'provider_started',reservation.reserved_cost_micros);
  RETURN QUERY SELECT p_reservation_id,started,false;
END
$$;

COMMIT;
