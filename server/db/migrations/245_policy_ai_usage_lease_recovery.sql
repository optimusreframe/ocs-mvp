BEGIN;

ALTER TABLE agency_ai_usage_reservations
  ADD COLUMN policy_extraction_job_id uuid,
  ADD COLUMN policy_extraction_attempt integer,
  ADD COLUMN provider_started_at timestamptz,
  ADD CONSTRAINT agency_ai_usage_policy_job_attempt_pair CHECK ((policy_extraction_job_id IS NULL)=(policy_extraction_attempt IS NULL)),
  ADD CONSTRAINT agency_ai_usage_policy_attempt_bounds CHECK (policy_extraction_attempt IS NULL OR policy_extraction_attempt BETWEEN 1 AND 10),
  ADD CONSTRAINT agency_ai_usage_provider_start_has_job CHECK (provider_started_at IS NULL OR policy_extraction_job_id IS NOT NULL),
  ADD CONSTRAINT agency_ai_usage_policy_job_fk FOREIGN KEY (agency_id,policy_extraction_job_id)
    REFERENCES policy_extraction_jobs(agency_id,id);

CREATE INDEX agency_ai_usage_unstarted_job_idx
  ON agency_ai_usage_reservations(agency_id,created_at,policy_extraction_job_id,policy_extraction_attempt)
  WHERE status='reserved' AND policy_extraction_job_id IS NOT NULL AND provider_started_at IS NULL;

ALTER TABLE agency_ai_usage_events DROP CONSTRAINT agency_ai_usage_events_event_type_check;
ALTER TABLE agency_ai_usage_events ADD CONSTRAINT agency_ai_usage_events_event_type_check
  CHECK (event_type IN ('reserved','provider_started','settled','released'));

GRANT SELECT (agency_id,id,attempts,status,lease_actor_id,lease_token,lease_expires_at)
  ON policy_extraction_jobs TO ocs_ai_usage_transition;
-- PostgreSQL requires UPDATE privilege on at least one column for SELECT FOR UPDATE.
-- The NOLOGIN transition owner receives only this column privilege so it can fence
-- provider-start against concurrent lease takeover; no application/worker role does.
GRANT UPDATE (updated_at) ON policy_extraction_jobs TO ocs_ai_usage_transition;
GRANT UPDATE (policy_extraction_job_id,policy_extraction_attempt,provider_started_at)
  ON agency_ai_usage_reservations TO ocs_ai_usage_transition;
GRANT EXECUTE ON FUNCTION app_reserve_ai_usage(uuid,bytea,text,text,text,jsonb,bigint) TO ocs_ai_usage_transition;

CREATE FUNCTION app_detach_resolved_policy_ai_usage_before_job_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.agency_ai_usage_reservations usage
    WHERE usage.agency_id=OLD.agency_id AND usage.policy_extraction_job_id=OLD.id AND usage.status='reserved') THEN
    RAISE EXCEPTION 'policy extraction job has unresolved AI usage and cannot be purged' USING ERRCODE='23503';
  END IF;
  UPDATE public.agency_ai_usage_reservations usage
  SET policy_extraction_job_id=NULL,policy_extraction_attempt=NULL,provider_started_at=NULL
  WHERE usage.agency_id=OLD.agency_id AND usage.policy_extraction_job_id=OLD.id;
  RETURN OLD;
END
$$;
ALTER FUNCTION app_detach_resolved_policy_ai_usage_before_job_delete() OWNER TO ocs_ai_usage_transition;
REVOKE ALL ON FUNCTION app_detach_resolved_policy_ai_usage_before_job_delete() FROM PUBLIC,ocs_app;
CREATE TRIGGER policy_job_ai_usage_retention_guard BEFORE DELETE ON policy_extraction_jobs
  FOR EACH ROW EXECUTE FUNCTION app_detach_resolved_policy_ai_usage_before_job_delete();

CREATE FUNCTION app_reserve_policy_extraction_ai_usage(p_agency_id uuid,p_job_id uuid,p_attempt integer,p_lease_token uuid,
  p_request_digest bytea,p_provider text,p_model text,p_rate_card_version text,p_pricing_snapshot jsonb,p_reserved_cost_micros bigint)
RETURNS TABLE(reservation_id uuid,status text,allowed boolean,reason text,duplicate boolean,
  reserved_cost_micros bigint,committed_micros bigint,remaining_micros bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  job record;
  prior public.agency_ai_usage_reservations%ROWTYPE;
  reserved record;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_job_id IS NULL
    OR p_attempt IS NULL OR p_attempt NOT BETWEEN 1 AND 10 OR p_lease_token IS NULL
    OR p_request_digest IS NULL OR octet_length(p_request_digest)<>32 THEN
    RAISE EXCEPTION 'policy extraction usage reservation is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  SELECT extraction.status,extraction.attempts,extraction.lease_actor_id,extraction.lease_token,extraction.lease_expires_at INTO job FROM public.policy_extraction_jobs extraction
  WHERE extraction.agency_id=p_agency_id AND extraction.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'processing' OR job.attempts<>p_attempt OR job.lease_actor_id<>worker.worker_actor_id
    OR job.lease_token<>p_lease_token OR job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'policy extraction lease is no longer current' USING ERRCODE='42501';
  END IF;
  SELECT usage.* INTO prior FROM public.agency_ai_usage_reservations usage
  WHERE usage.agency_id=p_agency_id AND usage.request_digest=p_request_digest FOR UPDATE;
  IF FOUND AND (prior.policy_extraction_job_id IS DISTINCT FROM p_job_id
    OR prior.policy_extraction_attempt IS DISTINCT FROM p_attempt) THEN
    RAISE EXCEPTION 'AI usage idempotency key is bound to another extraction lease' USING ERRCODE='22023';
  END IF;

  SELECT * INTO reserved FROM public.app_reserve_ai_usage(p_agency_id,p_request_digest,p_provider,p_model,
    p_rate_card_version,p_pricing_snapshot,p_reserved_cost_micros);
  IF reserved.allowed THEN
    UPDATE public.agency_ai_usage_reservations usage
    SET policy_extraction_job_id=p_job_id,policy_extraction_attempt=p_attempt
    WHERE usage.agency_id=p_agency_id AND usage.id=reserved.reservation_id;
  END IF;
  RETURN QUERY SELECT reserved.reservation_id,reserved.status,reserved.allowed,reserved.reason,reserved.duplicate,
    reserved.reserved_cost_micros,reserved.committed_micros,reserved.remaining_micros;
END
$$;

CREATE FUNCTION app_mark_policy_extraction_ai_usage_started(p_agency_id uuid,p_job_id uuid,p_attempt integer,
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
  SELECT extraction.status,extraction.attempts,extraction.lease_actor_id,extraction.lease_token,extraction.lease_expires_at INTO job FROM public.policy_extraction_jobs extraction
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
  SELECT policy.settings INTO policy_settings FROM public.agency_ai_policies policy
  WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND OR policy_settings->>'provider' IS DISTINCT FROM reservation.provider
    OR policy_settings->>'model' IS DISTINCT FROM reservation.model THEN
    RAISE EXCEPTION 'AI usage policy no longer authorizes the reserved provider and model' USING ERRCODE='42501';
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

CREATE FUNCTION app_reap_unstarted_policy_ai_usage(p_agency_id uuid,p_older_than_seconds integer,p_limit integer)
RETURNS TABLE(released_count integer,started_reconciliation_count integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  released integer:=0;
  started_pending integer:=0;
  now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_older_than_seconds IS NULL OR p_older_than_seconds NOT BETWEEN 60 AND 86400
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'policy AI usage recovery request is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));

  WITH candidates AS (
    SELECT usage.agency_id,usage.id
    FROM public.agency_ai_usage_reservations usage
    JOIN public.policy_extraction_jobs extraction
      ON extraction.agency_id=usage.agency_id AND extraction.id=usage.policy_extraction_job_id
    WHERE usage.agency_id=p_agency_id AND usage.status='reserved' AND usage.provider_started_at IS NULL
      AND usage.created_at<=now_at-make_interval(secs=>p_older_than_seconds)
      AND (extraction.status<>'processing' OR extraction.attempts<>usage.policy_extraction_attempt
        OR extraction.lease_actor_id<>usage.worker_actor_id OR extraction.lease_expires_at<=now_at)
    ORDER BY usage.created_at,usage.id
    FOR UPDATE OF usage SKIP LOCKED
    LIMIT p_limit
  ), transitioned AS (
    UPDATE public.agency_ai_usage_reservations usage
    SET status='released',release_reason='worker_interrupted',released_at=now_at
    FROM candidates
    WHERE usage.agency_id=candidates.agency_id AND usage.id=candidates.id AND usage.status='reserved'
      AND usage.provider_started_at IS NULL
    RETURNING usage.agency_id,usage.id,usage.reserved_cost_micros
  ), events AS (
    INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
    SELECT transitioned.agency_id,transitioned.id,'released',0 FROM transitioned
    RETURNING reservation_id
  )
  SELECT count(*)::integer INTO released FROM events;

  SELECT count(*)::integer INTO started_pending
  FROM public.agency_ai_usage_reservations usage
  JOIN public.policy_extraction_jobs extraction
    ON extraction.agency_id=usage.agency_id AND extraction.id=usage.policy_extraction_job_id
  WHERE usage.agency_id=p_agency_id AND usage.status='reserved' AND usage.provider_started_at IS NOT NULL
    AND usage.created_at<=now_at-make_interval(secs=>p_older_than_seconds)
    AND (extraction.status<>'processing' OR extraction.attempts<>usage.policy_extraction_attempt
      OR extraction.lease_actor_id<>usage.worker_actor_id OR extraction.lease_expires_at<=now_at);
  RETURN QUERY SELECT released,started_pending;
END
$$;

CREATE OR REPLACE FUNCTION app_release_ai_usage(p_agency_id uuid,p_reservation_id uuid,p_reason text)
RETURNS TABLE(reservation_id uuid,status text,duplicate boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  worker record;
  reservation public.agency_ai_usage_reservations%ROWTYPE;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_reservation_id IS NULL
    OR p_reason NOT IN ('worker_interrupted','provider_unavailable','source_changed','permission_changed','policy_disabled') THEN
    RAISE EXCEPTION 'AI usage release input is invalid or unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'AI usage worker identity is not active' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text,243));
  PERFORM 1 FROM public.agency_ai_policies policy WHERE policy.agency_id=p_agency_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI usage policy no longer exists' USING ERRCODE='42501'; END IF;
  SELECT usage.* INTO reservation FROM public.agency_ai_usage_reservations usage
  WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.worker_actor_id<>worker.worker_actor_id THEN
    RAISE EXCEPTION 'AI usage reservation is unavailable' USING ERRCODE='42501';
  END IF;
  IF reservation.status='released' AND reservation.release_reason=p_reason THEN
    RETURN QUERY SELECT reservation.id,reservation.status,true; RETURN;
  END IF;
  IF reservation.status<>'reserved' THEN RAISE EXCEPTION 'AI usage reservation cannot be released' USING ERRCODE='22023'; END IF;
  IF reservation.provider_started_at IS NOT NULL THEN RAISE EXCEPTION 'AI usage may have reached a provider and cannot be released automatically' USING ERRCODE='22023'; END IF;
  UPDATE public.agency_ai_usage_reservations usage SET status='released',release_reason=p_reason,released_at=clock_timestamp()
  WHERE usage.agency_id=p_agency_id AND usage.id=p_reservation_id;
  INSERT INTO public.agency_ai_usage_events(agency_id,reservation_id,event_type,cost_micros)
  VALUES(p_agency_id,p_reservation_id,'released',0);
  RETURN QUERY SELECT p_reservation_id,'released'::text,false;
END
$$;

ALTER FUNCTION app_reserve_policy_extraction_ai_usage(uuid,uuid,integer,uuid,bytea,text,text,text,jsonb,bigint) OWNER TO ocs_ai_usage_transition;
ALTER FUNCTION app_mark_policy_extraction_ai_usage_started(uuid,uuid,integer,uuid,uuid) OWNER TO ocs_ai_usage_transition;
ALTER FUNCTION app_reap_unstarted_policy_ai_usage(uuid,integer,integer) OWNER TO ocs_ai_usage_transition;
REVOKE ALL ON FUNCTION app_reserve_policy_extraction_ai_usage(uuid,uuid,integer,uuid,bytea,text,text,text,jsonb,bigint) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION app_mark_policy_extraction_ai_usage_started(uuid,uuid,integer,uuid,uuid) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION app_reap_unstarted_policy_ai_usage(uuid,integer,integer) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION app_release_ai_usage(uuid,uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION app_reserve_policy_extraction_ai_usage(uuid,uuid,integer,uuid,bytea,text,text,text,jsonb,bigint) TO ocs_policy_worker;
GRANT EXECUTE ON FUNCTION app_mark_policy_extraction_ai_usage_started(uuid,uuid,integer,uuid,uuid) TO ocs_policy_worker;
GRANT EXECUTE ON FUNCTION app_reap_unstarted_policy_ai_usage(uuid,integer,integer) TO ocs_policy_worker;
GRANT EXECUTE ON FUNCTION app_release_ai_usage(uuid,uuid,text) TO ocs_policy_worker;

COMMENT ON COLUMN agency_ai_usage_reservations.policy_extraction_job_id IS
  'Policy job link used to recover only unstarted reservations after its current attempt is fenced or terminal.';
COMMENT ON COLUMN agency_ai_usage_reservations.provider_started_at IS
  'Set immediately before adapter invocation. Started reservations are never automatically released because provider billing may be uncertain.';

COMMIT;
