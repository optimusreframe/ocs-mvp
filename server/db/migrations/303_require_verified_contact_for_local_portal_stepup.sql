BEGIN;

-- Recheck the chosen destination while holding the client row lock that
-- serializes contact edits. A first-factor read alone is not sufficient:
-- verification may be revoked before the local challenge/outbox is created.
CREATE OR REPLACE FUNCTION public.app_create_policyholder_portal_stepup_challenge(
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

  -- Keep the verified-state predicate on the same locking read. PostgreSQL
  -- rechecks it after waiting for a concurrent contact update to commit.
  PERFORM 1 FROM public.clients cl
    WHERE cl.agency_id=p_agency_id AND cl.id=v_client_id AND cl.status='active'
      AND ((p_channel='email' AND cl.email_verification_status='verified')
        OR (p_channel='sms' AND cl.phone_verification_status='verified'))
    FOR SHARE;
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

COMMIT;
