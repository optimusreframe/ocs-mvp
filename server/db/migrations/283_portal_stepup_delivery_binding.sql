BEGIN;

-- A step-up challenge is tied to an opaque outbox intent. The local flow uses
-- a payload-free simulated intent; provider delivery remains separately gated.
ALTER TABLE public.policyholder_portal_stepup_challenges
  ADD COLUMN delivery_intent_id uuid;
ALTER TABLE public.policyholder_portal_stepup_challenges
  ADD CONSTRAINT policyholder_portal_stepup_delivery_fk
  FOREIGN KEY (agency_id,delivery_intent_id)
  REFERENCES public.portal_delivery_outbox(agency_id,id) ON DELETE RESTRICT;
ALTER TABLE public.policyholder_portal_stepup_challenges
  ADD CONSTRAINT policyholder_portal_stepup_delivery_unique UNIQUE (agency_id,delivery_intent_id);

DROP FUNCTION public.app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz);

CREATE FUNCTION public.app_create_policyholder_portal_stepup_challenge(
  p_challenge_hash bytea,p_verification_hash bytea,p_agency_id uuid,p_policyholder_id uuid,p_expires_at timestamptz,
  p_delivery_intent_id uuid,p_idempotency_digest bytea,p_actor_id uuid,p_channel text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_client_id uuid;
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32
    OR p_idempotency_digest IS NULL OR octet_length(p_idempotency_digest)<>32
    OR p_agency_id IS NULL OR p_policyholder_id IS NULL OR p_delivery_intent_id IS NULL OR p_actor_id IS NULL
    OR p_channel IS NULL OR p_channel NOT IN ('email','sms')
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '5 minutes' THEN RETURN false; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_policyholder_id::text,0));
  PERFORM 1 FROM public.agencies a WHERE a.id=p_agency_id AND a.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT ph.client_id INTO v_client_id FROM public.policyholders ph
    WHERE ph.agency_id=p_agency_id AND ph.id=p_policyholder_id AND ph.status='active';
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.clients cl WHERE cl.agency_id=p_agency_id AND cl.id=v_client_id AND cl.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.policyholders ph WHERE ph.agency_id=p_agency_id AND ph.id=p_policyholder_id
    AND ph.client_id=v_client_id AND ph.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.portal_delivery_outbox
    (id,agency_id,policyholder_id,kind,channel,delivery_mode,status,idempotency_digest,created_by)
  VALUES (p_delivery_intent_id,p_agency_id,p_policyholder_id,'portal_step_up',p_channel,
    'local_capture','simulated',p_idempotency_digest,p_actor_id);
  INSERT INTO public.policyholder_portal_stepup_challenges
    (challenge_hash,agency_id,policyholder_id,verification_hash,expires_at,delivery_intent_id)
  VALUES (p_challenge_hash,p_agency_id,p_policyholder_id,p_verification_hash,p_expires_at,p_delivery_intent_id);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz,uuid,bytea,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz,uuid,bytea,uuid,text) TO ocs_app;

CREATE OR REPLACE FUNCTION public.app_complete_policyholder_portal_stepup(
  p_challenge_hash bytea,p_verification_hash bytea,p_token_hash bytea,p_expires_at timestamptz
) RETURNS TABLE(agency_id uuid,policyholder_id uuid,accepted boolean,terminal boolean,identity_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_agency_id uuid; v_policyholder_id uuid; v_client_id uuid;
  v_challenge public.policyholder_portal_stepup_challenges%ROWTYPE; v_identity_id uuid;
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
  IF NOT EXISTS (
    SELECT 1 FROM public.portal_delivery_outbox outbox WHERE outbox.agency_id=v_challenge.agency_id
      AND outbox.id=v_challenge.delivery_intent_id AND outbox.policyholder_id=v_challenge.policyholder_id
      AND outbox.kind='portal_step_up'
      AND ((outbox.delivery_mode='local_capture' AND outbox.status='simulated')
        OR (outbox.delivery_mode='provider' AND outbox.status='delivered'))
  ) THEN RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid; RETURN; END IF;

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

COMMENT ON COLUMN public.policyholder_portal_stepup_challenges.delivery_intent_id IS
  'Opaque tenant-scoped outbox intent required before a step-up challenge can create a portal session.';
COMMENT ON FUNCTION public.app_complete_policyholder_portal_stepup(bytea,bytea,bytea,timestamptz) IS
  'Consumes one live challenge and creates its portal session atomically; its bound intent must be simulated locally or delivered by an enabled provider runtime.';

COMMIT;
