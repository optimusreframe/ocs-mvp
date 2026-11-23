BEGIN;

GRANT SELECT (challenge_hash,consumed_at)
  ON public.policyholder_portal_stepup_challenges TO ocs_client_contact_transition;
GRANT UPDATE (consumed_at)
  ON public.policyholder_portal_stepup_challenges TO ocs_client_contact_transition;

CREATE FUNCTION public.app_cancel_policyholder_portal_stepup_challenge(p_challenge_hash bytea)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE v_cancelled boolean:=false;
BEGIN
  IF p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32 THEN
    RETURN false;
  END IF;

  UPDATE public.policyholder_portal_stepup_challenges AS challenge
    SET consumed_at=clock_timestamp()
    WHERE challenge.challenge_hash=p_challenge_hash AND challenge.consumed_at IS NULL
    RETURNING true INTO v_cancelled;
  RETURN coalesce(v_cancelled,false);
END
$$;

ALTER FUNCTION public.app_cancel_policyholder_portal_stepup_challenge(bytea)
  OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION public.app_cancel_policyholder_portal_stepup_challenge(bytea)
  FROM PUBLIC,ocs_app,ocs_client_contact_transition;
GRANT EXECUTE ON FUNCTION public.app_cancel_policyholder_portal_stepup_challenge(bytea)
  TO ocs_app;
COMMENT ON FUNCTION public.app_cancel_policyholder_portal_stepup_challenge(bytea) IS
  'Consumes one opaque policyholder portal step-up challenge when its bearer challenge cookie is cancelled.';

COMMIT;
