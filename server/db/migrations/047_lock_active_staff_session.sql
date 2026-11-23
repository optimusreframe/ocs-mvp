BEGIN;

CREATE FUNCTION app_lock_auth_session(p_session_hash bytea)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE locked_hash bytea;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash) <> 32 THEN
    RETURN false;
  END IF;

  SELECT session.session_hash INTO locked_hash
  FROM public.auth_sessions session
  JOIN public.auth_identity_bindings binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals principal
    ON principal.id=session.principal_id AND principal.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
  FOR SHARE OF session,binding,principal;

  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION app_lock_auth_session(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lock_auth_session(bytea) TO ocs_app;
COMMENT ON FUNCTION app_lock_auth_session(bytea) IS
  'Locks the active staff session, identity binding, and principal until the caller transaction ends so revocation cannot race an authorized business operation.';

COMMIT;
