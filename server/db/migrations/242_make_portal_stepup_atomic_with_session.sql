BEGIN;

GRANT SELECT (challenge_hash,agency_id,policyholder_id,consumed_at)
  ON public.policyholder_portal_stepup_challenges TO ocs_client_contact_transition;
GRANT UPDATE (consumed_at)
  ON public.policyholder_portal_stepup_challenges TO ocs_client_contact_transition;

CREATE FUNCTION public.app_consume_portal_stepup_on_policyholder_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF OLD.status='active' AND NEW.status<>'active' THEN
    UPDATE public.policyholder_portal_stepup_challenges AS challenge
      SET consumed_at=clock_timestamp()
      WHERE challenge.agency_id=OLD.agency_id
        AND challenge.policyholder_id=OLD.id
        AND challenge.consumed_at IS NULL;
  END IF;
  RETURN NEW;
END
$$;

ALTER FUNCTION public.app_consume_portal_stepup_on_policyholder_deactivation()
  OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION public.app_consume_portal_stepup_on_policyholder_deactivation()
  FROM PUBLIC,ocs_app,ocs_client_contact_transition;

CREATE TRIGGER policyholders_consume_stepup_on_deactivation
  AFTER UPDATE OF status ON public.policyholders
  FOR EACH ROW EXECUTE FUNCTION public.app_consume_portal_stepup_on_policyholder_deactivation();

CREATE OR REPLACE FUNCTION public.app_create_policyholder_portal_stepup_challenge(
  p_challenge_hash bytea,p_verification_hash bytea,p_agency_id uuid,p_policyholder_id uuid,p_expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE v_client_id uuid;
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32
    OR p_agency_id IS NULL OR p_policyholder_id IS NULL
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '5 minutes' THEN
    RETURN false;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_policyholder_id::text,0));

  PERFORM 1 FROM public.agencies a WHERE a.id=p_agency_id AND a.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT ph.client_id INTO v_client_id FROM public.policyholders ph
    WHERE ph.agency_id=p_agency_id AND ph.id=p_policyholder_id AND ph.status='active';
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM 1 FROM public.clients cl WHERE cl.agency_id=p_agency_id AND cl.id=v_client_id AND cl.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.policyholders ph
    WHERE ph.agency_id=p_agency_id AND ph.id=p_policyholder_id AND ph.client_id=v_client_id AND ph.status='active'
    FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.policyholder_portal_stepup_challenges(
    challenge_hash,agency_id,policyholder_id,verification_hash,expires_at
  ) VALUES(p_challenge_hash,p_agency_id,p_policyholder_id,p_verification_hash,p_expires_at);

  RETURN true;
END
$$;

CREATE FUNCTION public.app_complete_policyholder_portal_stepup(
  p_challenge_hash bytea,p_verification_hash bytea,p_token_hash bytea,p_expires_at timestamptz
) RETURNS TABLE(agency_id uuid,policyholder_id uuid,accepted boolean,terminal boolean,identity_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_agency_id uuid;
  v_policyholder_id uuid;
  v_client_id uuid;
  v_challenge public.policyholder_portal_stepup_challenges%ROWTYPE;
  v_identity_id uuid;
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32
    OR p_token_hash IS NULL OR octet_length(p_token_hash)<>32
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '8 hours' THEN
    RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true,NULL::uuid;
    RETURN;
  END IF;

  -- Read the parent IDs first, then acquire locks in the same agency/client/
  -- policyholder order as deactivation. The challenge row is locked last,
  -- after the parent is stable, to avoid crossing the deactivation trigger.
  SELECT c.agency_id,c.policyholder_id INTO v_agency_id,v_policyholder_id
    FROM public.policyholder_portal_stepup_challenges c
    WHERE c.challenge_hash=p_challenge_hash;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true,NULL::uuid;
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_agency_id::text||':'||v_policyholder_id::text,0));

  PERFORM 1 FROM public.agencies a WHERE a.id=v_agency_id AND a.status='active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true,NULL::uuid;
    RETURN;
  END IF;

  SELECT ph.client_id INTO v_client_id FROM public.policyholders ph
    WHERE ph.agency_id=v_agency_id AND ph.id=v_policyholder_id AND ph.status='active';
  IF NOT FOUND THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid;
    RETURN;
  END IF;

  PERFORM 1 FROM public.clients cl WHERE cl.agency_id=v_agency_id AND cl.id=v_client_id AND cl.status='active' FOR SHARE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid;
    RETURN;
  END IF;
  PERFORM 1 FROM public.policyholders ph
    WHERE ph.agency_id=v_agency_id AND ph.id=v_policyholder_id AND ph.client_id=v_client_id AND ph.status='active'
    FOR SHARE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid;
    RETURN;
  END IF;

  SELECT * INTO v_challenge
    FROM public.policyholder_portal_stepup_challenges c
    WHERE c.challenge_hash=p_challenge_hash
    FOR UPDATE;
  IF NOT FOUND OR v_challenge.agency_id<>v_agency_id OR v_challenge.policyholder_id<>v_policyholder_id
    OR v_challenge.expires_at<=clock_timestamp() OR v_challenge.consumed_at IS NOT NULL OR v_challenge.attempts>=5 THEN
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,true,NULL::uuid;
    RETURN;
  END IF;

  IF v_challenge.verification_hash<>p_verification_hash THEN
    UPDATE public.policyholder_portal_stepup_challenges c
      SET attempts=attempts+1
      WHERE c.challenge_hash=p_challenge_hash
      RETURNING c.attempts INTO v_challenge.attempts;
    RETURN QUERY SELECT v_agency_id,v_policyholder_id,false,v_challenge.attempts>=5,NULL::uuid;
    RETURN;
  END IF;

  UPDATE public.policyholder_portal_stepup_challenges c
    SET consumed_at=clock_timestamp()
    WHERE c.challenge_hash=p_challenge_hash AND c.consumed_at IS NULL;

  SELECT link.identity_id INTO v_identity_id
    FROM public.policyholder_portal_identities link
    JOIN public.auth_principals principal ON principal.id=link.identity_id AND principal.status='active'
    WHERE link.agency_id=v_agency_id AND link.policyholder_id=v_policyholder_id AND link.status='active'
    ORDER BY link.created_at,link.identity_id LIMIT 1
    FOR SHARE OF link,principal;
  IF v_identity_id IS NULL THEN
    v_identity_id:=gen_random_uuid();
    INSERT INTO public.auth_principals(id,status) VALUES(v_identity_id,'active');
    INSERT INTO public.policyholder_portal_identities(agency_id,policyholder_id,identity_id,status)
      VALUES(v_agency_id,v_policyholder_id,v_identity_id,'active');
  END IF;

  INSERT INTO public.policyholder_portal_sessions(token_hash,agency_id,policyholder_id,identity_id,expires_at)
    VALUES(p_token_hash,v_agency_id,v_policyholder_id,v_identity_id,p_expires_at);
  RETURN QUERY SELECT v_agency_id,v_policyholder_id,true,true,v_identity_id;
END
$$;

REVOKE ALL ON FUNCTION public.app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz) TO ocs_app;
REVOKE ALL ON FUNCTION public.app_verify_policyholder_portal_stepup_challenge(bytea,bytea) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION public.app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) FROM PUBLIC,ocs_app;
REVOKE ALL ON FUNCTION public.app_complete_policyholder_portal_stepup(bytea,bytea,bytea,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_complete_policyholder_portal_stepup(bytea,bytea,bytea,timestamptz) TO ocs_app;

COMMENT ON FUNCTION public.app_complete_policyholder_portal_stepup(bytea,bytea,bytea,timestamptz) IS
  'Consumes one live step-up challenge and creates its portal session atomically while agency, client, and policyholder are locked; deactivation cannot leave a verified challenge that later revives after restore.';

COMMIT;
