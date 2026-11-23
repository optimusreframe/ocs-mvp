BEGIN;

ALTER TABLE public.portal_provider_credentials
  ADD COLUMN verification_failure_streak integer NOT NULL DEFAULT 0
    CHECK(verification_failure_streak BETWEEN 0 AND 5);
ALTER TABLE public.portal_provider_credential_verification_jobs
  ADD COLUMN probe_failure_streak integer NOT NULL DEFAULT 0 CHECK(probe_failure_streak BETWEEN 0 AND 5);
ALTER TABLE public.portal_provider_credential_verification_jobs
  DROP CONSTRAINT portal_provider_credential_verification_jobs_failure_code_check,
  ADD CONSTRAINT portal_provider_credential_verification_jobs_failure_code_check
    CHECK(failure_code IS NULL OR failure_code IN ('attempts_exhausted','probe_failures_exhausted')),
  DROP CONSTRAINT portal_provider_credential_verification_jobs_state_check,
  ADD CONSTRAINT portal_provider_credential_verification_jobs_state_check CHECK(
    (status='queued' AND lease_token IS NULL AND verification_id IS NULL AND result IS NULL AND failure_code IS NULL)
    OR (status='leased' AND lease_token IS NOT NULL AND attempt_count BETWEEN 1 AND 5 AND verification_id IS NOT NULL AND result IS NULL AND failure_code IS NULL)
    OR (status='completed' AND lease_token IS NULL AND verification_id IS NOT NULL AND result IN ('verified','failed') AND failure_code IS NULL)
    OR (status='failed' AND lease_token IS NULL AND verification_id IS NULL AND result IS NULL AND failure_code IN ('attempts_exhausted','probe_failures_exhausted'))
    OR (status='stale' AND lease_token IS NULL AND verification_id IS NULL AND result IS NULL AND failure_code IS NULL));
ALTER TABLE public.portal_provider_credential_verification_job_events
  DROP CONSTRAINT portal_provider_credential_verification_job_events_check;
DO $$ DECLARE item record;
BEGIN
  FOR item IN SELECT constraint_row.conname FROM pg_catalog.pg_constraint constraint_row
    WHERE constraint_row.conrelid='public.portal_provider_credential_verification_job_events'::regclass
      AND constraint_row.contype='c' AND pg_catalog.pg_get_constraintdef(constraint_row.oid) LIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.portal_provider_credential_verification_job_events DROP CONSTRAINT %I',item.conname);
  END LOOP;
END $$;
ALTER TABLE public.portal_provider_credential_verification_job_events
  ADD CONSTRAINT portal_credential_job_event_kind_ck
    CHECK(event_type IN ('queued','leased','lease_reclaimed','completed','stale','attempts_exhausted','probe_failures_exhausted')),
  ADD CONSTRAINT portal_credential_job_event_shape_ck CHECK(
    (event_type='queued' AND resulting_status='queued' AND attempt_count=0)
    OR (event_type IN ('leased','lease_reclaimed') AND resulting_status='leased' AND attempt_count BETWEEN 1 AND 5)
    OR (event_type='completed' AND resulting_status='completed' AND attempt_count BETWEEN 1 AND 5)
    OR (event_type='stale' AND resulting_status='stale' AND attempt_count BETWEEN 0 AND 5)
    OR (event_type='attempts_exhausted' AND resulting_status='failed' AND attempt_count BETWEEN 1 AND 5)
    OR (event_type='probe_failures_exhausted' AND resulting_status='failed' AND attempt_count=0));

GRANT SELECT(agency_id,provider,credential_version,status,version,verification_failure_streak)
  ON public.portal_provider_credentials TO ocs_portal_delivery_transition;
GRANT UPDATE(verification_failure_streak) ON public.portal_provider_credentials TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,job_id,provider,credential_version,credential_row_version,status,attempt_count,available_at,
  lease_actor_id,lease_token,lease_expires_at,verification_id,result,failure_code,probe_failure_streak,created_at,updated_at)
  ON public.portal_provider_credential_verification_jobs TO ocs_portal_delivery_transition;
GRANT INSERT(agency_id,job_id,provider,credential_version,credential_row_version,probe_failure_streak,status,attempt_count,available_at,failure_code)
  ON public.portal_provider_credential_verification_jobs TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reset_portal_provider_credential_verification_failure_streak()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.credential_version IS DISTINCT FROM OLD.credential_version OR NEW.status='revoked' THEN
    NEW.verification_failure_streak:=0;
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.reset_portal_provider_credential_verification_failure_streak() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.reset_portal_provider_credential_verification_failure_streak() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_provider_credential_verification_failure_streak_reset
  BEFORE UPDATE OF credential_version,status ON public.portal_provider_credentials
  FOR EACH ROW EXECUTE FUNCTION public.reset_portal_provider_credential_verification_failure_streak();

CREATE OR REPLACE FUNCTION public.enqueue_portal_provider_credential_verification_job()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE new_job_id uuid;
  next_status text;
  next_failure_code text;
  next_event text;
BEGIN
  IF NEW.status<>'awaiting_verification' OR (TG_OP='UPDATE' AND OLD.status='awaiting_verification' AND OLD.version=NEW.version) THEN
    RETURN NEW;
  END IF;
  IF NEW.verification_failure_streak>=5 THEN
    next_status:='failed';
    next_failure_code:='probe_failures_exhausted';
    next_event:='probe_failures_exhausted';
  ELSE
    next_status:='queued';
    next_failure_code:=NULL;
    next_event:='queued';
  END IF;
  INSERT INTO public.portal_provider_credential_verification_jobs(
    agency_id,provider,credential_version,credential_row_version,probe_failure_streak,status,attempt_count,available_at,failure_code)
  VALUES(NEW.agency_id,NEW.provider,NEW.credential_version,NEW.version,NEW.verification_failure_streak,next_status,0,clock_timestamp(),next_failure_code)
  ON CONFLICT(agency_id,provider,credential_version,credential_row_version) DO NOTHING
  RETURNING job_id INTO new_job_id;
  IF new_job_id IS NOT NULL THEN
    INSERT INTO public.portal_provider_credential_verification_job_events(
      agency_id,job_id,actor_id,event_type,attempt_count,resulting_status)
    VALUES(NEW.agency_id,new_job_id,NEW.updated_by,next_event,0,next_status);
  END IF;
  RETURN NEW;
END $$;
ALTER FUNCTION public.enqueue_portal_provider_credential_verification_job() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.enqueue_portal_provider_credential_verification_job() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;

CREATE OR REPLACE FUNCTION public.app_record_portal_provider_credential_verification_for_job(
  p_agency_id uuid,p_job_id uuid,p_lease_token uuid,p_verification_id uuid,
  p_provider text,p_credential_version text,p_expected_row_version integer,
  p_result text,p_checked_secret_version_count integer,p_contract_version text,p_checked_at timestamptz
) RETURNS TABLE(verification_id uuid,provider text,credential_version text,result text,resulting_status text,
  resulting_credential_row_version integer,recorded_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid:='00000000-0000-4000-8000-000000000021'::uuid;
  lease_job public.portal_provider_credential_verification_jobs%ROWTYPE;
  credential_row public.portal_provider_credentials%ROWTYPE;
  existing public.portal_provider_credential_verification_events%ROWTYPE;
  next_status text;
  next_version integer;
  expected_secret_count integer;
BEGIN
  expected_secret_count:=CASE WHEN p_provider='gmail' THEN 2 ELSE 1 END;
  IF NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_job_id IS NULL OR p_lease_token IS NULL OR p_verification_id IS NULL
    OR p_provider IS NULL OR p_provider NOT IN ('gmail','vonage')
    OR p_credential_version IS NULL OR p_credential_version !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_expected_row_version IS NULL OR p_expected_row_version<1
    OR p_result IS NULL OR p_result NOT IN ('verified','failed')
    OR p_checked_secret_version_count IS NULL OR p_checked_secret_version_count<0
    OR p_checked_secret_version_count>expected_secret_count
    OR (p_result='verified' AND p_checked_secret_version_count<>expected_secret_count)
    OR p_contract_version IS DISTINCT FROM 'portal-provider-credential-v1'
    OR p_checked_at IS NULL OR p_checked_at<clock_timestamp()-interval '2 minutes'
    OR p_checked_at>clock_timestamp()+interval '5 seconds'
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM actor_id::text THEN
    RAISE EXCEPTION 'portal provider verification job record is invalid' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.portal_delivery_worker_identities identity JOIN public.agencies agency ON agency.id=identity.agency_id
      WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.worker_actor_id=actor_id
        AND identity.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant portal delivery worker is required' USING ERRCODE='42501';
  END IF;
  SELECT jobrow.* INTO lease_job FROM public.portal_provider_credential_verification_jobs jobrow
    WHERE jobrow.agency_id=p_agency_id AND jobrow.job_id=p_job_id FOR UPDATE;
  IF NOT FOUND OR lease_job.status<>'leased' OR lease_job.lease_token<>p_lease_token OR lease_job.verification_id<>p_verification_id
    OR lease_job.lease_actor_id<>actor_id OR lease_job.lease_expires_at<=clock_timestamp()
    OR lease_job.provider<>p_provider OR lease_job.credential_version<>p_credential_version
    OR lease_job.credential_row_version<>p_expected_row_version THEN
    RAISE EXCEPTION 'verification lease changed or expired' USING ERRCODE='40001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':portal-provider-verification:'||p_provider,0));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':portal-provider-verification-id:'||p_verification_id::text,0));
  SELECT event.* INTO existing FROM public.portal_provider_credential_verification_events event
    WHERE event.agency_id=p_agency_id AND event.verification_id=p_verification_id;
  IF FOUND THEN
    IF existing.provider<>p_provider OR existing.credential_version<>p_credential_version
      OR existing.prior_credential_row_version<>p_expected_row_version OR existing.result<>p_result
      OR existing.checked_secret_version_count<>p_checked_secret_version_count
      OR existing.contract_version<>p_contract_version OR existing.checked_at<>p_checked_at THEN
      RAISE EXCEPTION 'portal provider credential verification replay conflicts' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT existing.verification_id,existing.provider,existing.credential_version,existing.result,
      existing.resulting_status,existing.resulting_credential_row_version,existing.recorded_at;
    RETURN;
  END IF;
  SELECT credential.* INTO credential_row FROM public.portal_provider_credentials credential
    WHERE credential.agency_id=p_agency_id AND credential.provider=p_provider FOR UPDATE;
  IF NOT FOUND OR credential_row.status<>'awaiting_verification' OR credential_row.credential_version<>p_credential_version
    OR credential_row.version<>p_expected_row_version OR credential_row.verification_failure_streak>=5 THEN
    RAISE EXCEPTION 'portal provider credential changed before verification was recorded' USING ERRCODE='40001';
  END IF;
  next_status:=CASE WHEN p_result='verified' THEN 'active' ELSE 'awaiting_verification' END;
  next_version:=credential_row.version+1;
  UPDATE public.portal_provider_credentials credential SET status=next_status,version=next_version,
    verification_failure_streak=CASE WHEN p_result='failed' THEN credential_row.verification_failure_streak+1 ELSE 0 END,
    updated_by=actor_id,updated_at=clock_timestamp()
    WHERE credential.agency_id=p_agency_id AND credential.provider=p_provider AND credential.version=p_expected_row_version;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal provider credential changed before verification was recorded' USING ERRCODE='40001'; END IF;
  RETURN QUERY INSERT INTO public.portal_provider_credential_verification_events(
    agency_id,verification_id,provider,credential_version,prior_credential_row_version,result,checked_secret_version_count,
    contract_version,checked_at,worker_actor_id,resulting_status,resulting_credential_row_version)
    VALUES(p_agency_id,p_verification_id,p_provider,p_credential_version,p_expected_row_version,p_result,p_checked_secret_version_count,
      p_contract_version,p_checked_at,actor_id,next_status,next_version)
    RETURNING public.portal_provider_credential_verification_events.verification_id,
      public.portal_provider_credential_verification_events.provider,
      public.portal_provider_credential_verification_events.credential_version,
      public.portal_provider_credential_verification_events.result,
      public.portal_provider_credential_verification_events.resulting_status,
      public.portal_provider_credential_verification_events.resulting_credential_row_version,
      public.portal_provider_credential_verification_events.recorded_at;
END $$;
ALTER FUNCTION public.app_record_portal_provider_credential_verification_for_job(uuid,uuid,uuid,uuid,text,text,integer,text,integer,text,timestamptz)
  OWNER TO ocs_portal_delivery_transition;

DROP FUNCTION public.app_list_portal_provider_credential_activation_states(uuid);
CREATE FUNCTION public.app_list_portal_provider_credential_activation_states(p_agency_id uuid)
RETURNS TABLE(provider text,credential_status text,verification_failure_streak integer,verification_retry_exhausted boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() THEN
    RAISE EXCEPTION 'portal provider activation state lookup is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT credential.provider,credential.status,credential.verification_failure_streak,
      credential.verification_failure_streak>=5
    FROM public.portal_provider_credentials credential WHERE credential.agency_id=p_agency_id ORDER BY credential.provider;
END $$;
ALTER FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) TO ocs_app;

COMMENT ON COLUMN public.portal_provider_credentials.verification_failure_streak IS
  'Bounded count of consecutive failed tenant-approved provider preflights; reset only when the credential version rotates or a verification succeeds.';
COMMENT ON COLUMN public.portal_provider_credential_verification_jobs.probe_failure_streak IS
  'Minimized retry lineage snapshot; at five failures the current version receives a terminal exhausted job and cannot be leased.';

COMMIT;
