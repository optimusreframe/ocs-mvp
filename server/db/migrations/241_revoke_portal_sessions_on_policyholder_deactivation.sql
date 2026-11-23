BEGIN;

GRANT SELECT (token_hash,agency_id,policyholder_id,revoked_at)
  ON public.policyholder_portal_sessions TO ocs_client_contact_transition;
GRANT UPDATE (revoked_at)
  ON public.policyholder_portal_sessions TO ocs_client_contact_transition;

CREATE FUNCTION public.app_revoke_portal_sessions_on_policyholder_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF OLD.status='active' AND NEW.status<>'active' THEN
    UPDATE public.policyholder_portal_sessions AS session
      SET revoked_at=clock_timestamp()
      WHERE session.agency_id=OLD.agency_id
        AND session.policyholder_id=OLD.id
        AND session.revoked_at IS NULL;
  END IF;
  RETURN NEW;
END
$$;

ALTER FUNCTION public.app_revoke_portal_sessions_on_policyholder_deactivation()
  OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION public.app_revoke_portal_sessions_on_policyholder_deactivation()
  FROM PUBLIC,ocs_app,ocs_client_contact_transition;

CREATE TRIGGER policyholders_revoke_portal_sessions_on_deactivation
  AFTER UPDATE OF status ON public.policyholders
  FOR EACH ROW EXECUTE FUNCTION public.app_revoke_portal_sessions_on_policyholder_deactivation();

-- Recheck under row locks after waiting on same-holder session creation. This
-- closes the race where a request passed the active check, waited while the
-- holder was deactivated, then inserted a token after the revocation trigger.
CREATE OR REPLACE FUNCTION public.app_create_policyholder_portal_session(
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
    OR p_expires_at>clock_timestamp()+interval '8 hours' THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_policyholder_id::text,0));

  PERFORM 1 FROM public.agencies a
    WHERE a.id=p_agency_id AND a.status='active'
    FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  PERFORM 1
    FROM public.policyholders ph
    JOIN public.clients cl ON cl.agency_id=ph.agency_id AND cl.id=ph.client_id
    WHERE ph.agency_id=p_agency_id AND ph.id=p_policyholder_id
      AND ph.status='active' AND cl.status='active'
    FOR SHARE OF ph,cl;
  IF NOT FOUND THEN RETURN NULL; END IF;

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

REVOKE ALL ON FUNCTION public.app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) TO ocs_app;

COMMENT ON FUNCTION public.app_revoke_portal_sessions_on_policyholder_deactivation() IS
  'Policyholder deactivation revokes all active tenant sessions; session creation also locks and rechecks agency, client, and holder status so restoration cannot revive an old token.';

COMMIT;
