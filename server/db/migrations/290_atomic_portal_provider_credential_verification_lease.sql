BEGIN;

CREATE FUNCTION public.app_record_portal_provider_credential_verification_for_job(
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
    OR credential_row.version<>p_expected_row_version THEN
    RAISE EXCEPTION 'portal provider credential changed before verification was recorded' USING ERRCODE='40001';
  END IF;
  next_status:=CASE WHEN p_result='verified' THEN 'active' ELSE 'awaiting_verification' END;
  next_version:=credential_row.version+1;
  UPDATE public.portal_provider_credentials credential SET status=next_status,version=next_version,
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
REVOKE ALL ON FUNCTION public.app_record_portal_provider_credential_verification_for_job(uuid,uuid,uuid,uuid,text,text,integer,text,integer,text,timestamptz)
  FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_record_portal_provider_credential_verification_for_job(uuid,uuid,uuid,uuid,text,text,integer,text,integer,text,timestamptz)
  TO ocs_portal_delivery_worker;
REVOKE ALL ON FUNCTION public.app_record_portal_provider_credential_verification(uuid,text,text,integer,uuid,text,integer,text,timestamptz)
  FROM ocs_portal_delivery_worker;

COMMENT ON FUNCTION public.app_record_portal_provider_credential_verification_for_job(uuid,uuid,uuid,uuid,text,text,integer,text,integer,text,timestamptz) IS
  'Records minimized provider verification evidence only while holding the matching, unexpired tenant job lease in the same transaction.';

COMMIT;
