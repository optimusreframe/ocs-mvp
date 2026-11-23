BEGIN;

-- Retention is not approved yet. Expired/revoked records are unusable already;
-- keep their hashed metadata until an explicit policy-backed purge is designed.
CREATE OR REPLACE FUNCTION app_create_policyholder_portal_session(
  p_token_hash bytea,p_agency_id uuid,p_policyholder_id uuid,p_expires_at timestamptz
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE v_identity_id uuid;
BEGIN
  IF p_token_hash IS NULL OR octet_length(p_token_hash)<>32
    OR p_agency_id IS NULL OR p_policyholder_id IS NULL
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '8 hours'
    OR NOT EXISTS (
      SELECT 1 FROM public.agencies a
      JOIN public.policyholders ph ON ph.agency_id=a.id AND ph.id=p_policyholder_id
      JOIN public.clients cl ON cl.agency_id=ph.agency_id AND cl.id=ph.client_id
      WHERE a.id=p_agency_id AND a.status='active' AND ph.status='active' AND cl.status='active'
    ) THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_policyholder_id::text,0));

  SELECT identity_id INTO v_identity_id
    FROM public.policyholder_portal_identities
    WHERE agency_id=p_agency_id AND policyholder_id=p_policyholder_id AND status='active'
    ORDER BY created_at,identity_id LIMIT 1;
  IF v_identity_id IS NULL THEN
    v_identity_id:=gen_random_uuid();
    INSERT INTO public.auth_principals(id,status) VALUES(v_identity_id,'active');
    INSERT INTO public.policyholder_portal_identities(agency_id,policyholder_id,identity_id,status)
      VALUES(p_agency_id,p_policyholder_id,v_identity_id,'active');
  END IF;

  INSERT INTO public.policyholder_portal_sessions(token_hash,agency_id,policyholder_id,identity_id,expires_at)
    VALUES(p_token_hash,p_agency_id,p_policyholder_id,v_identity_id,p_expires_at);
  RETURN v_identity_id;
END
$$;

CREATE OR REPLACE FUNCTION app_create_policyholder_portal_stepup_challenge(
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
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) TO ocs_app;
REVOKE ALL ON FUNCTION app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_policyholder_portal_stepup_challenge(bytea,bytea,uuid,uuid,timestamptz) TO ocs_app;

COMMIT;
