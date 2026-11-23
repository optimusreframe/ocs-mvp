BEGIN;

CREATE TABLE public.portal_provider_credential_verification_jobs (
  agency_id uuid NOT NULL,
  job_id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK(provider IN ('gmail','vonage')),
  credential_version text NOT NULL CHECK(credential_version ~ '^[A-Za-z0-9._:-]{1,128}$'),
  credential_row_version integer NOT NULL CHECK(credential_row_version>0),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','completed','failed','stale')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_actor_id uuid,
  lease_token uuid,
  lease_expires_at timestamptz,
  verification_id uuid,
  result text CHECK(result IS NULL OR result IN ('verified','failed')),
  failure_code text CHECK(failure_code IS NULL OR failure_code IN ('attempts_exhausted')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,job_id),
  FOREIGN KEY(agency_id,provider) REFERENCES public.portal_provider_credentials(agency_id,provider) ON DELETE RESTRICT,
  UNIQUE(agency_id,provider,credential_version,credential_row_version),
  CHECK((lease_token IS NULL)=(lease_actor_id IS NULL) AND (lease_token IS NULL)=(lease_expires_at IS NULL)),
  CONSTRAINT portal_provider_credential_verification_jobs_state_check CHECK(
    (status='queued' AND lease_token IS NULL AND verification_id IS NULL AND result IS NULL AND failure_code IS NULL)
    OR (status='leased' AND lease_token IS NOT NULL AND attempt_count BETWEEN 1 AND 5 AND verification_id IS NOT NULL AND result IS NULL AND failure_code IS NULL)
    OR (status='completed' AND lease_token IS NULL AND verification_id IS NOT NULL AND result IN ('verified','failed') AND failure_code IS NULL)
    OR (status='failed' AND lease_token IS NULL AND verification_id IS NULL AND result IS NULL AND failure_code='attempts_exhausted')
    OR (status='stale' AND lease_token IS NULL AND verification_id IS NULL AND result IS NULL AND failure_code IS NULL))
);
CREATE INDEX portal_provider_credential_verification_queue_idx
  ON public.portal_provider_credential_verification_jobs(agency_id,available_at,created_at,job_id)
  WHERE status IN ('queued','leased');

CREATE TABLE public.portal_provider_credential_verification_job_events (
  agency_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('queued','leased','lease_reclaimed','completed','stale','attempts_exhausted')),
  attempt_count integer NOT NULL CHECK(attempt_count BETWEEN 0 AND 5),
  resulting_status text NOT NULL CHECK(resulting_status IN ('queued','leased','completed','failed','stale')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,event_id),
  FOREIGN KEY(agency_id,job_id) REFERENCES public.portal_provider_credential_verification_jobs(agency_id,job_id) ON DELETE RESTRICT,
  CHECK((event_type='queued' AND resulting_status='queued' AND attempt_count=0)
    OR (event_type IN ('leased','lease_reclaimed') AND resulting_status='leased' AND attempt_count BETWEEN 1 AND 5)
    OR (event_type='completed' AND resulting_status='completed' AND attempt_count BETWEEN 1 AND 5)
    OR (event_type='stale' AND resulting_status='stale' AND attempt_count BETWEEN 0 AND 5)
    OR (event_type='attempts_exhausted' AND resulting_status='failed' AND attempt_count BETWEEN 1 AND 5))
);

ALTER TABLE public.portal_provider_credential_verification_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_provider_credential_verification_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_provider_credential_verification_jobs
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
ALTER TABLE public.portal_provider_credential_verification_job_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_provider_credential_verification_job_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_provider_credential_verification_job_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_provider_credential_verification_jobs,public.portal_provider_credential_verification_job_events
  FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,job_id,provider,credential_version,credential_row_version,status,attempt_count,available_at,
  lease_actor_id,lease_token,lease_expires_at,verification_id,result,failure_code,created_at,updated_at),
  INSERT(agency_id,job_id,provider,credential_version,credential_row_version,status,attempt_count,available_at),
  UPDATE(status,attempt_count,available_at,lease_actor_id,lease_token,lease_expires_at,verification_id,result,failure_code,updated_at)
  ON public.portal_provider_credential_verification_jobs TO ocs_portal_delivery_transition;
GRANT INSERT(agency_id,event_id,job_id,actor_id,event_type,attempt_count,resulting_status)
  ON public.portal_provider_credential_verification_job_events TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,db_role,worker_actor_id,status) ON public.portal_delivery_worker_identities TO ocs_portal_delivery_transition;
GRANT SELECT(id,status) ON public.agencies TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,provider,credential_version,status,version) ON public.portal_provider_credentials TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_provider_credential_verification_job_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  RAISE EXCEPTION 'portal provider credential job history is immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_provider_credential_verification_job_event_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_provider_credential_verification_job_events_immutable
  BEFORE UPDATE OR DELETE ON public.portal_provider_credential_verification_job_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_provider_credential_verification_job_event_mutation();

CREATE FUNCTION public.enqueue_portal_provider_credential_verification_job()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE new_job_id uuid;
BEGIN
  IF NEW.status<>'awaiting_verification' OR (TG_OP='UPDATE' AND OLD.status='awaiting_verification' AND OLD.version=NEW.version) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.portal_provider_credential_verification_jobs(
    agency_id,provider,credential_version,credential_row_version,status,attempt_count,available_at)
  VALUES(NEW.agency_id,NEW.provider,NEW.credential_version,NEW.version,'queued',0,clock_timestamp())
  ON CONFLICT(agency_id,provider,credential_version,credential_row_version) DO NOTHING
  RETURNING job_id INTO new_job_id;
  IF new_job_id IS NOT NULL THEN
    INSERT INTO public.portal_provider_credential_verification_job_events(
      agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
    VALUES(NEW.agency_id,new_job_id,NEW.updated_by,'queued',0,'queued');
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_portal_provider_credential_verification_job() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.enqueue_portal_provider_credential_verification_job() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_provider_credential_verification_job_enqueue
  AFTER INSERT OR UPDATE OF status,version ON public.portal_provider_credentials
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_portal_provider_credential_verification_job();

CREATE FUNCTION public.app_lease_portal_provider_credential_verification_job(
  p_agency_id uuid,p_lease_seconds integer,p_max_attempts integer
) RETURNS TABLE(job_id uuid,provider text,credential_version text,credential_row_version integer,
  attempt_count integer,lease_actor_id uuid,lease_token uuid,lease_expires_at timestamptz,verification_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid:='00000000-0000-4000-8000-000000000021'::uuid;
  candidate public.portal_provider_credential_verification_jobs%ROWTYPE;
  leased public.portal_provider_credential_verification_jobs%ROWTYPE;
  now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 300
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 5
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM actor_id::text THEN
    RAISE EXCEPTION 'portal provider verification lease is invalid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.portal_delivery_worker_identities identity JOIN public.agencies agency ON agency.id=identity.agency_id
      WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.worker_actor_id=actor_id
        AND identity.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant portal delivery worker is required' USING ERRCODE='42501';
  END IF;

  WITH recorded AS (
    UPDATE public.portal_provider_credential_verification_jobs job SET status='completed',result=evidence.result,
      lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
    FROM public.portal_provider_credential_verification_events evidence
    WHERE job.agency_id=p_agency_id AND job.status='leased' AND job.verification_id=evidence.verification_id
      AND evidence.agency_id=job.agency_id AND evidence.provider=job.provider
      AND evidence.credential_version=job.credential_version
      AND evidence.prior_credential_row_version=job.credential_row_version
      AND evidence.resulting_credential_row_version=job.credential_row_version+1
    RETURNING job.agency_id,job.job_id,job.attempt_count
  )
  INSERT INTO public.portal_provider_credential_verification_job_events(agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
  SELECT recorded.agency_id,recorded.job_id,actor_id,'completed',recorded.attempt_count,'completed' FROM recorded;

  WITH changed AS (
    UPDATE public.portal_provider_credential_verification_jobs job SET status='stale',lease_actor_id=NULL,lease_token=NULL,
      lease_expires_at=NULL,verification_id=NULL,updated_at=now_at
    WHERE job.agency_id=p_agency_id AND job.status IN ('queued','leased') AND EXISTS(
      SELECT 1 FROM public.portal_provider_credentials credential WHERE credential.agency_id=job.agency_id
        AND credential.provider=job.provider AND (credential.status<>'awaiting_verification'
          OR credential.credential_version<>job.credential_version OR credential.version<>job.credential_row_version))
    RETURNING job.agency_id,job.job_id,job.attempt_count
  )
  INSERT INTO public.portal_provider_credential_verification_job_events(agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
  SELECT changed.agency_id,changed.job_id,actor_id,'stale',changed.attempt_count,'stale' FROM changed;

  WITH exhausted AS (
    UPDATE public.portal_provider_credential_verification_jobs job SET status='failed',failure_code='attempts_exhausted',
      lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,verification_id=NULL,updated_at=now_at
    WHERE job.agency_id=p_agency_id AND job.status='leased' AND job.lease_expires_at<=now_at
      AND job.attempt_count>=p_max_attempts
    RETURNING job.agency_id,job.job_id,job.attempt_count
  )
  INSERT INTO public.portal_provider_credential_verification_job_events(agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
  SELECT exhausted.agency_id,exhausted.job_id,actor_id,'attempts_exhausted',exhausted.attempt_count,'failed' FROM exhausted;

  SELECT job.* INTO candidate FROM public.portal_provider_credential_verification_jobs job
  JOIN public.portal_provider_credentials credential ON credential.agency_id=job.agency_id AND credential.provider=job.provider
    AND credential.status='awaiting_verification' AND credential.credential_version=job.credential_version
    AND credential.version=job.credential_row_version
  WHERE job.agency_id=p_agency_id AND job.attempt_count<p_max_attempts
    AND ((job.status='queued' AND job.available_at<=now_at)
      OR (job.status='leased' AND job.lease_expires_at<=now_at))
  ORDER BY CASE WHEN job.status='leased' THEN job.lease_expires_at ELSE job.available_at END,job.created_at,job.job_id
  FOR UPDATE OF job SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.portal_provider_credential_verification_jobs job SET status='leased',attempt_count=job.attempt_count+1,
    lease_actor_id=actor_id,lease_token=gen_random_uuid(),lease_expires_at=now_at+(p_lease_seconds*interval '1 second'),
    verification_id=COALESCE(job.verification_id,gen_random_uuid()),updated_at=now_at
  WHERE job.agency_id=candidate.agency_id AND job.job_id=candidate.job_id
  RETURNING job.* INTO leased;
  INSERT INTO public.portal_provider_credential_verification_job_events(agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
  VALUES(leased.agency_id,leased.job_id,actor_id,CASE WHEN candidate.status='leased' THEN 'lease_reclaimed' ELSE 'leased' END,
    leased.attempt_count,'leased');
  RETURN QUERY SELECT leased.job_id,leased.provider,leased.credential_version,leased.credential_row_version,
    leased.attempt_count,leased.lease_actor_id,leased.lease_token,leased.lease_expires_at,leased.verification_id;
END $$;
ALTER FUNCTION public.app_lease_portal_provider_credential_verification_job(uuid,integer,integer) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_lease_portal_provider_credential_verification_job(uuid,integer,integer) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_lease_portal_provider_credential_verification_job(uuid,integer,integer) TO ocs_portal_delivery_worker;

CREATE FUNCTION public.app_complete_portal_provider_credential_verification_job(
  p_agency_id uuid,p_job_id uuid,p_lease_token uuid,p_verification_id uuid
) RETURNS TABLE(job_id uuid,status text,provider text,result text,credential_row_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid:='00000000-0000-4000-8000-000000000021'::uuid;
  job public.portal_provider_credential_verification_jobs%ROWTYPE;
  verification public.portal_provider_credential_verification_events%ROWTYPE;
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_job_id IS NULL OR p_lease_token IS NULL OR p_verification_id IS NULL
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM actor_id::text THEN
    RAISE EXCEPTION 'portal provider verification completion is invalid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.portal_delivery_worker_identities identity JOIN public.agencies agency ON agency.id=identity.agency_id
      WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.worker_actor_id=actor_id
        AND identity.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant portal delivery worker is required' USING ERRCODE='42501';
  END IF;
  SELECT item.* INTO job FROM public.portal_provider_credential_verification_jobs item
    WHERE item.agency_id=p_agency_id AND item.job_id=p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'verification job not found' USING ERRCODE='P0002'; END IF;
  IF job.status='completed' AND job.verification_id=p_verification_id THEN
    SELECT event.* INTO verification FROM public.portal_provider_credential_verification_events event
      WHERE event.agency_id=p_agency_id AND event.verification_id=p_verification_id;
    IF NOT FOUND OR verification.provider<>job.provider OR verification.credential_version<>job.credential_version
      OR verification.prior_credential_row_version<>job.credential_row_version THEN
      RAISE EXCEPTION 'completed job verification evidence is inconsistent' USING ERRCODE='40001';
    END IF;
    RETURN QUERY SELECT job.job_id,job.status,job.provider,job.result,verification.resulting_credential_row_version;
    RETURN;
  END IF;
  IF job.status<>'leased' OR job.lease_token<>p_lease_token OR job.verification_id<>p_verification_id
    OR job.lease_actor_id<>actor_id OR job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'verification lease changed or expired' USING ERRCODE='40001';
  END IF;
  SELECT event.* INTO verification FROM public.portal_provider_credential_verification_events event
    WHERE event.agency_id=p_agency_id AND event.verification_id=p_verification_id;
  IF NOT FOUND OR verification.provider<>job.provider OR verification.credential_version<>job.credential_version
    OR verification.prior_credential_row_version<>job.credential_row_version
    OR verification.resulting_credential_row_version<>job.credential_row_version+1 THEN
    RAISE EXCEPTION 'verification evidence does not match the leased job' USING ERRCODE='40001';
  END IF;
  UPDATE public.portal_provider_credential_verification_jobs item SET status='completed',verification_id=p_verification_id,
    result=verification.result,lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
    WHERE item.agency_id=p_agency_id AND item.job_id=p_job_id AND item.status='leased' AND item.lease_token=p_lease_token
    RETURNING item.* INTO job;
  IF NOT FOUND THEN RAISE EXCEPTION 'verification job lease changed' USING ERRCODE='40001'; END IF;
  INSERT INTO public.portal_provider_credential_verification_job_events(agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
    VALUES(p_agency_id,p_job_id,actor_id,'completed',job.attempt_count,'completed');
  RETURN QUERY SELECT job.job_id,job.status,job.provider,job.result,verification.resulting_credential_row_version;
END $$;
ALTER FUNCTION public.app_complete_portal_provider_credential_verification_job(uuid,uuid,uuid,uuid) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_complete_portal_provider_credential_verification_job(uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_complete_portal_provider_credential_verification_job(uuid,uuid,uuid,uuid) TO ocs_portal_delivery_worker;

COMMENT ON TABLE public.portal_provider_credential_verification_jobs IS
  'Tenant-scoped provider verification work queue. Stores only provider/version, lease and minimized result metadata; no configuration, secret reference, secret bytes, or provider response.';
COMMENT ON TABLE public.portal_provider_credential_verification_job_events IS
  'Append-only minimized operational history for provider verification queue transitions.';
COMMENT ON FUNCTION public.app_lease_portal_provider_credential_verification_job(uuid,integer,integer) IS
  'Worker-only tenant queue lease with SKIP LOCKED, attempt bound, active identity and credential row-version fencing.';
COMMENT ON FUNCTION public.app_complete_portal_provider_credential_verification_job(uuid,uuid,uuid,uuid) IS
  'Worker-only completion bound to a live lease and matching append-only verification evidence.';

COMMIT;
