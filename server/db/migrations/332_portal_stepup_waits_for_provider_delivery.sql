BEGIN;

CREATE OR REPLACE FUNCTION public.app_complete_policyholder_portal_stepup(
  p_challenge_hash bytea,p_verification_hash bytea,p_token_hash bytea,p_expires_at timestamptz
) RETURNS TABLE(agency_id uuid,policyholder_id uuid,accepted boolean,terminal boolean,identity_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_agency_id uuid; v_policyholder_id uuid; v_client_id uuid;
  v_challenge public.policyholder_portal_stepup_challenges%ROWTYPE; v_identity_id uuid;
  v_delivery_mode text; v_delivery_status text;
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32
    OR p_token_hash IS NULL OR octet_length(p_token_hash)<>32
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '8 hours' THEN
    RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true,NULL::uuid; RETURN;
  END IF;
  SELECT c.agency_id,c.policyholder_id INTO v_agency_id,v_policyholder_id
    FROM public.policyholder_portal_stepup_challenges c WHERE c.challenge_hash=p_challenge_hash;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true,NULL::uuid; RETURN; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_agency_id::text||':'||v_policyholder_id::text,0));
  PERFORM 1 FROM public.agencies a WHERE a.id=v_agency_id AND a.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true,NULL::uuid; RETURN; END IF;
  SELECT ph.client_id INTO v_client_id FROM public.policyholders ph
    WHERE ph.agency_id=v_agency_id AND ph.id=v_policyholder_id AND ph.status='active';
  IF NOT FOUND THEN RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN; END IF;
  PERFORM 1 FROM public.clients cl WHERE cl.agency_id=v_agency_id AND cl.id=v_client_id AND cl.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN; END IF;
  PERFORM 1 FROM public.policyholders ph WHERE ph.agency_id=v_agency_id AND ph.id=v_policyholder_id
    AND ph.client_id=v_client_id AND ph.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN; END IF;

  SELECT * INTO v_challenge FROM public.policyholder_portal_stepup_challenges c
    WHERE c.challenge_hash=p_challenge_hash FOR UPDATE;
  IF NOT FOUND OR v_challenge.agency_id<>v_agency_id OR v_challenge.policyholder_id<>v_policyholder_id
    OR v_challenge.delivery_intent_id IS NULL OR v_challenge.expires_at<=clock_timestamp()
    OR v_challenge.consumed_at IS NOT NULL OR v_challenge.attempts>=5 THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN;
  END IF;

  SELECT outbox.delivery_mode,outbox.status INTO v_delivery_mode,v_delivery_status
    FROM public.portal_delivery_outbox outbox WHERE outbox.agency_id=v_challenge.agency_id
      AND outbox.id=v_challenge.delivery_intent_id AND outbox.policyholder_id=v_challenge.policyholder_id
      AND outbox.kind='portal_step_up' FOR SHARE;
  IF NOT FOUND THEN RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN; END IF;
  IF v_delivery_mode='provider' AND v_delivery_status IN ('queued','processing','retry') THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,false,NULL::uuid; RETURN;
  END IF;
  IF NOT ((v_delivery_mode='local_capture' AND v_delivery_status='simulated')
    OR (v_delivery_mode='provider' AND v_delivery_status='delivered')) THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN;
  END IF;

  IF v_challenge.verification_hash<>p_verification_hash THEN
    UPDATE public.policyholder_portal_stepup_challenges c SET attempts=attempts+1
      WHERE c.challenge_hash=p_challenge_hash RETURNING c.attempts INTO v_challenge.attempts;
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,v_challenge.attempts>=5,NULL::uuid; RETURN;
  END IF;
  UPDATE public.policyholder_portal_stepup_challenges c SET consumed_at=clock_timestamp()
    WHERE c.challenge_hash=p_challenge_hash AND c.consumed_at IS NULL;
  SELECT link.identity_id INTO v_identity_id FROM public.policyholder_portal_identities link
    JOIN public.auth_principals principal ON principal.id=link.identity_id AND principal.status='active'
    WHERE link.agency_id=v_agency_id AND link.policyholder_id=v_policyholder_id AND link.status='active'
    ORDER BY link.created_at,link.identity_id LIMIT 1 FOR SHARE OF link,principal;
  IF v_identity_id IS NULL THEN
    v_identity_id:=gen_random_uuid();
    INSERT INTO public.auth_principals(id,status) VALUES(v_identity_id,'active');
    INSERT INTO public.policyholder_portal_identities(agency_id,policyholder_id,identity_id,status)
      VALUES(v_agency_id,v_policyholder_id,v_identity_id,'active');
  END IF;
  INSERT INTO public.policyholder_portal_sessions(token_hash,agency_id,policyholder_id,identity_id,expires_at)
    VALUES(p_token_hash,v_agency_id,v_policyholder_id,v_identity_id,p_expires_at);
  RETURN QUERY SELECT v_agency_id,v_policyholder_id,true,true,v_identity_id;
END $$;

COMMENT ON FUNCTION public.app_complete_policyholder_portal_stepup(bytea,bytea,bytea,timestamptz) IS
  'Consumes one live challenge and creates its portal session atomically; queued, processing, and retrying provider intents keep the challenge retryable without consuming code attempts, while only locally simulated or provider-delivered intents can verify a code.';

COMMIT;
