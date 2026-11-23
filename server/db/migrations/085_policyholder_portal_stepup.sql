BEGIN;

-- Short-lived, one-use portal verification challenges. Persist only the
-- opaque challenge digest and a token-bound verification digest.
CREATE TABLE policyholder_portal_stepup_challenges (
  challenge_hash bytea PRIMARY KEY CHECK (octet_length(challenge_hash)=32),
  agency_id uuid NOT NULL,
  policyholder_id uuid NOT NULL,
  verification_hash bytea NOT NULL CHECK (octet_length(verification_hash)=32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  consumed_at timestamptz,
  FOREIGN KEY (agency_id,policyholder_id)
    REFERENCES policyholders(agency_id,id) ON DELETE CASCADE,
  CHECK (expires_at>created_at AND expires_at<=created_at+interval '5 minutes'),
  CHECK (consumed_at IS NULL OR consumed_at>=created_at)
);

CREATE INDEX policyholder_portal_stepup_expiry_idx
  ON policyholder_portal_stepup_challenges(expires_at)
  WHERE consumed_at IS NULL;

REVOKE ALL ON policyholder_portal_stepup_challenges FROM PUBLIC,ocs_app;

CREATE FUNCTION app_create_policyholder_portal_stepup_challenge(
  p_challenge_hash bytea,p_verification_hash bytea,p_agency_id uuid,p_policyholder_id uuid,p_expires_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32
    OR p_agency_id IS NULL OR p_policyholder_id IS NULL
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '5 minutes'
    OR NOT EXISTS (
      SELECT 1 FROM public.agencies a
      JOIN public.policyholders ph ON ph.agency_id=a.id
      JOIN public.clients cl ON cl.agency_id=ph.agency_id AND cl.id=ph.client_id
      WHERE a.id=p_agency_id AND ph.id=p_policyholder_id
        AND a.status='active' AND ph.status='active' AND cl.status='active'
    ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.policyholder_portal_stepup_challenges(
    challenge_hash,agency_id,policyholder_id,verification_hash,expires_at
  ) VALUES(p_challenge_hash,p_agency_id,p_policyholder_id,p_verification_hash,p_expires_at);

  DELETE FROM public.policyholder_portal_stepup_challenges
    WHERE challenge_hash IN (
      SELECT challenge_hash FROM public.policyholder_portal_stepup_challenges
      WHERE expires_at<clock_timestamp()-interval '1 day'
        OR consumed_at<clock_timestamp()-interval '1 day'
      ORDER BY expires_at LIMIT 100
    );
  RETURN true;
END
$$;

CREATE FUNCTION app_verify_policyholder_portal_stepup_challenge(p_challenge_hash bytea,p_verification_hash bytea)
RETURNS TABLE(agency_id uuid,policyholder_id uuid,accepted boolean,terminal boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE v_challenge public.policyholder_portal_stepup_challenges%ROWTYPE;
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32 THEN
    RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true;
    RETURN;
  END IF;

  SELECT * INTO v_challenge
    FROM public.policyholder_portal_stepup_challenges c
    WHERE c.challenge_hash=p_challenge_hash
    FOR UPDATE;
  IF NOT FOUND OR v_challenge.expires_at<=clock_timestamp()
    OR v_challenge.consumed_at IS NOT NULL OR v_challenge.attempts>=5 THEN
    RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,true;
    RETURN;
  END IF;

  IF v_challenge.verification_hash=p_verification_hash THEN
    UPDATE public.policyholder_portal_stepup_challenges c
      SET consumed_at=clock_timestamp()
      WHERE c.challenge_hash=p_challenge_hash AND c.consumed_at IS NULL;
    RETURN QUERY SELECT v_challenge.agency_id,v_challenge.policyholder_id,true,true;
    RETURN;
  END IF;

  UPDATE public.policyholder_portal_stepup_challenges c
    SET attempts=attempts+1
    WHERE c.challenge_hash=p_challenge_hash
    RETURNING c.attempts INTO v_challenge.attempts;
  RETURN QUERY SELECT NULL::uuid,NULL::uuid,false,(v_challenge.attempts>=5);
END
$$;

REVOKE ALL ON FUNCTION app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_verify_policyholder_portal_stepup_challenge(bytea,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_verify_policyholder_portal_stepup_challenge(bytea,bytea) TO ocs_app;

COMMIT;
