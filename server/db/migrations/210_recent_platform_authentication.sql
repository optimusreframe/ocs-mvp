BEGIN;

ALTER TABLE public.auth_sessions ADD COLUMN authenticated_at timestamptz;
UPDATE public.auth_sessions SET authenticated_at=created_at WHERE authenticated_at IS NULL;
ALTER TABLE public.auth_sessions ALTER COLUMN authenticated_at SET NOT NULL;
ALTER TABLE public.auth_sessions ADD CONSTRAINT auth_sessions_authenticated_at_check
  CHECK (authenticated_at<=created_at+interval '1 minute' AND authenticated_at>=created_at-interval '6 minutes');

DROP FUNCTION public.app_create_auth_session(bytea,text,text,text,timestamptz);
CREATE FUNCTION public.app_create_auth_session(p_session_hash bytea,p_issuer text,p_subject text,p_purpose text,p_expires_at timestamptz,p_authenticated_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE inserted boolean:=false;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32 OR p_issuer IS NULL OR p_subject IS NULL
    OR p_purpose IS DISTINCT FROM 'staff' OR p_expires_at IS NULL
    OR p_expires_at<=clock_timestamp()+interval '30 seconds' OR p_expires_at>clock_timestamp()+interval '8 hours'
    OR p_authenticated_at IS NULL OR p_authenticated_at>clock_timestamp()+interval '1 minute'
    OR p_authenticated_at<clock_timestamp()-interval '6 minutes' THEN RETURN false; END IF;
  INSERT INTO public.auth_sessions(session_hash,issuer,subject,principal_id,purpose,expires_at,authenticated_at)
    SELECT p_session_hash,binding.issuer,binding.subject,binding.principal_id,p_purpose,p_expires_at,p_authenticated_at
    FROM public.auth_identity_bindings binding
    JOIN public.auth_principals principal ON principal.id=binding.principal_id AND principal.status='active'
    WHERE binding.issuer=p_issuer AND binding.subject=p_subject AND binding.status='active'
    ON CONFLICT(session_hash) DO NOTHING RETURNING true INTO inserted;
  RETURN coalesce(inserted,false);
END $$;
REVOKE ALL ON FUNCTION public.app_create_auth_session(bytea,text,text,text,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_create_auth_session(bytea,text,text,text,timestamptz,timestamptz) TO ocs_app;

DROP FUNCTION public.app_resolve_platform_operator(bytea);
CREATE FUNCTION public.app_resolve_platform_operator(p_session_hash bytea)
RETURNS TABLE(principal_id uuid,capabilities text[],version integer,authenticated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT operator.principal_id,operator.capabilities,operator.version,session.authenticated_at
  FROM public.auth_sessions session
  JOIN public.auth_identity_bindings binding ON binding.issuer=session.issuer AND binding.subject=session.subject
    AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals principal ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.platform_operators operator ON operator.principal_id=session.principal_id AND operator.status='active'
  WHERE p_session_hash IS NOT NULL AND octet_length(p_session_hash)=32 AND session.session_hash=p_session_hash
    AND session.purpose='staff' AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
$$;
REVOKE ALL ON FUNCTION public.app_resolve_platform_operator(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_resolve_platform_operator(bytea) TO ocs_app;

CREATE OR REPLACE FUNCTION public.app_lock_platform_operator(p_session_hash bytea,p_capability text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32
    OR p_capability IS NULL OR p_capability NOT IN (
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage','platform.contact_keys.manage'
    ) THEN
    RETURN NULL;
  END IF;
  SELECT operator.principal_id INTO actor_id
  FROM public.auth_sessions AS session
  JOIN public.auth_identity_bindings AS binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals AS principal
    ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.platform_operators AS operator
    ON operator.principal_id=session.principal_id AND operator.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
    AND p_capability=ANY(operator.capabilities)
    AND (p_capability NOT IN ('platform.operators.manage','platform.contact_keys.manage')
      OR session.authenticated_at>=clock_timestamp()-interval '5 minutes'
        AND session.authenticated_at<=clock_timestamp()+interval '30 seconds')
  FOR SHARE OF session,binding,principal,operator;
  RETURN actor_id;
END
$$;

COMMIT;
