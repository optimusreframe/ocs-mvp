BEGIN;

CREATE TABLE public.portal_provider_credential_verification_events (
  agency_id uuid NOT NULL REFERENCES public.agencies(id),
  verification_id uuid NOT NULL,
  provider text NOT NULL CHECK(provider IN ('gmail','vonage')),
  credential_version text NOT NULL CHECK(credential_version ~ '^[A-Za-z0-9._:-]{1,128}$'),
  prior_credential_row_version integer NOT NULL CHECK(prior_credential_row_version>0),
  result text NOT NULL CHECK(result IN ('verified','failed')),
  checked_secret_version_count integer NOT NULL CHECK(checked_secret_version_count BETWEEN 0 AND 2),
  contract_version text NOT NULL CHECK(contract_version='portal-provider-credential-v1'),
  checked_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  worker_actor_id uuid NOT NULL CHECK(worker_actor_id='00000000-0000-4000-8000-000000000021'),
  resulting_status text NOT NULL CHECK(resulting_status IN ('awaiting_verification','active')),
  resulting_credential_row_version integer NOT NULL CHECK(resulting_credential_row_version>prior_credential_row_version),
  PRIMARY KEY(agency_id,verification_id),
  CHECK((provider='gmail' AND checked_secret_version_count<=2) OR (provider='vonage' AND checked_secret_version_count<=1)),
  CHECK(result<>'verified' OR checked_secret_version_count=CASE WHEN provider='gmail' THEN 2 ELSE 1 END),
  CHECK((result='verified' AND resulting_status='active') OR (result='failed' AND resulting_status='awaiting_verification'))
);

ALTER TABLE public.portal_provider_credential_verification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_provider_credential_verification_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.portal_provider_credential_verification_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.portal_provider_credential_verification_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT SELECT(agency_id,verification_id,provider,credential_version,prior_credential_row_version,result,checked_secret_version_count,
  contract_version,checked_at,recorded_at,worker_actor_id,resulting_status,resulting_credential_row_version),
  INSERT(agency_id,verification_id,provider,credential_version,prior_credential_row_version,result,checked_secret_version_count,
    contract_version,checked_at,worker_actor_id,resulting_status,resulting_credential_row_version)
  ON public.portal_provider_credential_verification_events TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_provider_credential_verification_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'portal provider credential verification events are append-only' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_provider_credential_verification_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_provider_credential_verification_events_immutable
  BEFORE UPDATE OR DELETE ON public.portal_provider_credential_verification_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_provider_credential_verification_mutation();

CREATE FUNCTION public.app_record_portal_provider_credential_verification(
  p_agency_id uuid,p_provider text,p_credential_version text,p_expected_row_version integer,p_verification_id uuid,
  p_result text,p_checked_secret_version_count integer,p_contract_version text,p_checked_at timestamptz
) RETURNS TABLE(verification_id uuid,provider text,credential_version text,result text,resulting_status text,
  resulting_credential_row_version integer,recorded_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; item public.portal_provider_credentials%ROWTYPE; existing public.portal_provider_credential_verification_events%ROWTYPE;
  next_status text; next_version integer; expected_secret_count integer;
BEGIN
  expected_secret_count:=CASE WHEN p_provider='gmail' THEN 2 ELSE 1 END;
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_provider IS NULL OR p_provider NOT IN ('gmail','vonage')
    OR p_credential_version IS NULL OR p_credential_version !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_expected_row_version IS NULL OR p_expected_row_version<1 OR p_verification_id IS NULL
    OR p_result IS NULL OR p_result NOT IN ('verified','failed')
    OR p_checked_secret_version_count IS NULL OR p_checked_secret_version_count<0
    OR p_checked_secret_version_count>expected_secret_count
    OR (p_result='verified' AND p_checked_secret_version_count<>expected_secret_count)
    OR p_contract_version IS DISTINCT FROM 'portal-provider-credential-v1'
    OR p_checked_at IS NULL OR p_checked_at<clock_timestamp()-interval '2 minutes' OR p_checked_at>clock_timestamp()+interval '5 seconds'
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000021' THEN
    RAISE EXCEPTION 'portal provider credential verification is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:='00000000-0000-4000-8000-000000000021'::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.portal_delivery_worker_identities identity JOIN public.agencies agency ON agency.id=identity.agency_id
      WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
        AND identity.worker_actor_id=actor_id AND identity.status='active' AND agency.status='active') THEN
    RAISE EXCEPTION 'active tenant portal delivery worker is required' USING ERRCODE='42501';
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

  SELECT credential.* INTO item FROM public.portal_provider_credentials credential
    WHERE credential.agency_id=p_agency_id AND credential.provider=p_provider FOR UPDATE;
  IF NOT FOUND OR item.status<>'awaiting_verification' OR item.credential_version<>p_credential_version OR item.version<>p_expected_row_version THEN
    RAISE EXCEPTION 'portal provider credential changed before verification was recorded' USING ERRCODE='40001';
  END IF;
  next_status:=CASE WHEN p_result='verified' THEN 'active' ELSE 'awaiting_verification' END;
  next_version:=item.version+1;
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

ALTER FUNCTION public.app_record_portal_provider_credential_verification(uuid,text,text,integer,uuid,text,integer,text,timestamptz)
  OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_record_portal_provider_credential_verification(uuid,text,text,integer,uuid,text,integer,text,timestamptz)
  FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_record_portal_provider_credential_verification(uuid,text,text,integer,uuid,text,integer,text,timestamptz)
  TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_record_portal_provider_credential_verification(uuid,text,text,integer,uuid,text,integer,text,timestamptz) IS
  'Worker-only, version-fenced recording of minimized provider verification evidence. Only a fresh verified result activates delivery credentials; no secret or locator is returned or recorded.';
COMMENT ON TABLE public.portal_provider_credential_verification_events IS
  'Append-only tenant-scoped verification outcome ledger. Contains no secret values, secret references, tokens, or provider response bodies.';

CREATE FUNCTION public.app_list_portal_provider_credential_activation_states(p_agency_id uuid)
RETURNS TABLE(provider text,credential_status text)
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
  RETURN QUERY SELECT credential.provider,credential.status FROM public.portal_provider_credentials credential
    WHERE credential.agency_id=p_agency_id ORDER BY credential.provider;
END $$;
ALTER FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) TO ocs_app;
COMMENT ON FUNCTION public.app_list_portal_provider_credential_activation_states(uuid) IS
  'Admin-only tenant projection of provider credential lifecycle status. It never returns public config, secret references, or secret values.';

COMMIT;
