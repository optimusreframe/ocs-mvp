BEGIN;

-- Opaque, revocable policyholder sessions. The database stores only the hash
-- of the browser token. Credential values are queried transiently and never
-- persisted by this migration.
CREATE TABLE policyholder_portal_sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash)=32),
  agency_id uuid NOT NULL,
  policyholder_id uuid NOT NULL,
  identity_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (agency_id,policyholder_id,identity_id)
    REFERENCES policyholder_portal_identities(agency_id,policyholder_id,identity_id),
  CHECK (expires_at>created_at AND expires_at<=created_at+interval '8 hours'),
  CHECK (revoked_at IS NULL OR revoked_at>=created_at)
);

CREATE INDEX policyholder_portal_sessions_expiry_idx
  ON policyholder_portal_sessions(expires_at)
  WHERE revoked_at IS NULL;

REVOKE ALL ON policyholder_portal_sessions FROM PUBLIC,ocs_app;

CREATE FUNCTION app_create_policyholder_portal_session(p_token_hash bytea,p_agency_id uuid,p_policyholder_id uuid,p_expires_at timestamptz)
RETURNS uuid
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

  -- Bound retained session metadata without collecting an IP or credential.
  DELETE FROM public.policyholder_portal_sessions
    WHERE token_hash IN (
      SELECT token_hash FROM public.policyholder_portal_sessions
      WHERE expires_at<clock_timestamp()-interval '1 day' OR revoked_at<clock_timestamp()-interval '1 day'
      ORDER BY expires_at LIMIT 100
    );
  RETURN v_identity_id;
END
$$;

CREATE FUNCTION app_resolve_policyholder_portal_session(p_token_hash bytea)
RETURNS TABLE(identity_id uuid,agency_id uuid,policyholder_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
  SELECT s.identity_id,s.agency_id,s.policyholder_id
  FROM public.policyholder_portal_sessions s
  JOIN public.policyholder_portal_identities pi
    ON pi.agency_id=s.agency_id AND pi.policyholder_id=s.policyholder_id AND pi.identity_id=s.identity_id AND pi.status='active'
  JOIN public.agencies a ON a.id=s.agency_id AND a.status='active'
  JOIN public.policyholders ph ON ph.agency_id=s.agency_id AND ph.id=s.policyholder_id AND ph.status='active'
  JOIN public.clients cl ON cl.agency_id=ph.agency_id AND cl.id=ph.client_id AND cl.status='active'
  WHERE s.token_hash=p_token_hash AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    AND public.app_auth_principal_is_active(s.identity_id)
$$;

CREATE FUNCTION app_lock_policyholder_portal_session(p_token_hash bytea)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE row_count bigint:=0;
BEGIN
  PERFORM 1 FROM public.policyholder_portal_sessions s
    JOIN public.policyholder_portal_identities pi
      ON pi.agency_id=s.agency_id AND pi.policyholder_id=s.policyholder_id AND pi.identity_id=s.identity_id AND pi.status='active'
    JOIN public.agencies a ON a.id=s.agency_id AND a.status='active'
    JOIN public.policyholders ph ON ph.agency_id=s.agency_id AND ph.id=s.policyholder_id AND ph.status='active'
    JOIN public.clients cl ON cl.agency_id=ph.agency_id AND cl.id=ph.client_id AND cl.status='active'
    WHERE s.token_hash=p_token_hash AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND public.app_auth_principal_is_active(s.identity_id)
    FOR SHARE OF s,pi,a,ph,cl;
  GET DIAGNOSTICS row_count=ROW_COUNT;
  RETURN row_count>0;
END
$$;

CREATE FUNCTION app_revoke_policyholder_portal_session(p_token_hash bytea)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE revoked boolean:=false;
BEGIN
  UPDATE public.policyholder_portal_sessions SET revoked_at=clock_timestamp()
    WHERE token_hash=p_token_hash AND revoked_at IS NULL
    RETURNING true INTO revoked;
  RETURN coalesce(revoked,false);
END
$$;

REVOKE ALL ON FUNCTION app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_resolve_policyholder_portal_session(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_lock_policyholder_portal_session(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_revoke_policyholder_portal_session(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_policyholder_portal_session(bytea,uuid,uuid,timestamptz) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_resolve_policyholder_portal_session(bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_lock_policyholder_portal_session(bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_revoke_policyholder_portal_session(bytea) TO ocs_app;

COMMIT;
