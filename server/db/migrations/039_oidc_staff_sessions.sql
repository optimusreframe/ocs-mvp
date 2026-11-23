BEGIN;

CREATE TABLE auth_sessions (
  session_hash bytea PRIMARY KEY CHECK (octet_length(session_hash) = 32),
  issuer text COLLATE "C" NOT NULL,
  subject text COLLATE "C" NOT NULL,
  principal_id uuid NOT NULL REFERENCES auth_principals(id),
  purpose text NOT NULL CHECK (purpose = 'staff'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  FOREIGN KEY (issuer,subject) REFERENCES auth_identity_bindings(issuer,subject),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '8 hours'),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE INDEX auth_sessions_principal_expiry_idx ON auth_sessions(principal_id,expires_at);

CREATE FUNCTION app_create_auth_session(p_session_hash bytea,p_issuer text,p_subject text,p_purpose text,p_expires_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE inserted boolean := false;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash) <> 32
    OR p_issuer IS NULL OR p_subject IS NULL
    OR p_purpose IS DISTINCT FROM 'staff'
    OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp() + interval '30 seconds'
    OR p_expires_at > clock_timestamp() + interval '8 hours' THEN
    RETURN false;
  END IF;
  INSERT INTO public.auth_sessions(session_hash,issuer,subject,principal_id,purpose,expires_at)
    SELECT p_session_hash,binding.issuer,binding.subject,binding.principal_id,p_purpose,p_expires_at
    FROM public.auth_identity_bindings binding
    JOIN public.auth_principals principal ON principal.id=binding.principal_id AND principal.status='active'
    WHERE binding.issuer=p_issuer AND binding.subject=p_subject AND binding.status='active'
    ON CONFLICT(session_hash) DO NOTHING
    RETURNING true INTO inserted;
  RETURN coalesce(inserted,false);
END
$$;

CREATE FUNCTION app_auth_session_is_active(p_session_hash bytea)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.auth_sessions session
    JOIN public.auth_identity_bindings binding
      ON binding.issuer=session.issuer AND binding.subject=session.subject
        AND binding.principal_id=session.principal_id AND binding.status='active'
    JOIN public.auth_principals principal ON principal.id=session.principal_id AND principal.status='active'
    WHERE session.session_hash=p_session_hash AND session.purpose='staff'
      AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
  )
$$;

CREATE FUNCTION app_revoke_auth_session(p_session_hash bytea,p_purpose text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE revoked boolean := false;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash) <> 32 OR p_purpose IS DISTINCT FROM 'staff' THEN
    RETURN false;
  END IF;
  UPDATE public.auth_sessions session SET revoked_at=clock_timestamp()
    WHERE session.session_hash=p_session_hash AND session.purpose=p_purpose AND session.revoked_at IS NULL
    RETURNING true INTO revoked;
  RETURN coalesce(revoked,false);
END
$$;

CREATE FUNCTION app_list_session_agencies(p_session_hash bytea)
RETURNS TABLE(agency_id uuid,display_name text,membership_id uuid,member_role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT agency.id,agency.display_name,membership.id,membership.role
  FROM public.auth_sessions session
  JOIN public.auth_identity_bindings binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals principal ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.memberships membership ON membership.user_id=session.principal_id AND membership.status='active'
  JOIN public.agencies agency ON agency.id=membership.agency_id AND agency.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
  ORDER BY agency.display_name,agency.id
$$;

CREATE FUNCTION app_resolve_session_actor(p_session_hash bytea,p_agency_id uuid)
RETURNS TABLE(principal_id uuid,agency_id uuid,membership_id uuid,member_role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT session.principal_id,agency.id,membership.id,membership.role
  FROM public.auth_sessions session
  JOIN public.auth_identity_bindings binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals principal ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.memberships membership ON membership.user_id=session.principal_id AND membership.agency_id=p_agency_id AND membership.status='active'
  JOIN public.agencies agency ON agency.id=membership.agency_id AND agency.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
$$;

REVOKE ALL ON FUNCTION app_create_auth_session(bytea,text,text,text,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_auth_session_is_active(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_revoke_auth_session(bytea,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_list_session_agencies(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_resolve_session_actor(bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_create_auth_session(bytea,text,text,text,timestamptz) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_auth_session_is_active(bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_revoke_auth_session(bytea,text) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_list_session_agencies(bytea) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_resolve_session_actor(bytea,uuid) TO ocs_app;
COMMENT ON TABLE auth_sessions IS
  'Opaque, revocable staff sessions tied to an active OIDC issuer/subject binding and principal; only SHA-256 token hashes are stored.';

COMMIT;
