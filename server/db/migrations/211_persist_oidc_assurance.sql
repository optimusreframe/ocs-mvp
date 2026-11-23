BEGIN;

-- Do not infer MFA/assurance claims for sessions created before this migration.
ALTER TABLE public.auth_sessions
  ADD COLUMN authenticated_acr text,
  ADD COLUMN authenticated_amr text[];
ALTER TABLE public.auth_sessions
  ADD CONSTRAINT auth_sessions_authenticated_acr_check
    CHECK (authenticated_acr IS NULL OR authenticated_acr ~ '^[A-Za-z0-9._:-]{1,128}$'),
  ADD CONSTRAINT auth_sessions_authenticated_amr_check
    CHECK (authenticated_amr IS NULL OR (
      cardinality(authenticated_amr) BETWEEN 1 AND 20
      AND array_position(authenticated_amr, NULL) IS NULL
      AND array_position(authenticated_amr, '') IS NULL
    )),
  ADD CONSTRAINT auth_sessions_assurance_pair_check
    CHECK ((authenticated_acr IS NULL) = (authenticated_amr IS NULL));

DROP FUNCTION public.app_create_auth_session(bytea,text,text,text,timestamptz,timestamptz);
CREATE FUNCTION public.app_create_auth_session(
  p_session_hash bytea,
  p_issuer text,
  p_subject text,
  p_purpose text,
  p_expires_at timestamptz,
  p_authenticated_at timestamptz,
  p_authenticated_acr text,
  p_authenticated_amr text[]
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE inserted boolean:=false;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32 OR p_issuer IS NULL OR p_subject IS NULL
    OR p_purpose IS DISTINCT FROM 'staff' OR p_expires_at IS NULL
    OR p_expires_at<=clock_timestamp()+interval '30 seconds' OR p_expires_at>clock_timestamp()+interval '8 hours'
    OR p_authenticated_at IS NULL OR p_authenticated_at>clock_timestamp()+interval '1 minute'
    OR p_authenticated_at<clock_timestamp()-interval '6 minutes'
    OR p_authenticated_acr IS NULL OR p_authenticated_acr !~ '^[A-Za-z0-9._:-]{1,128}$'
    OR p_authenticated_amr IS NULL OR cardinality(p_authenticated_amr) NOT BETWEEN 1 AND 20
    OR array_position(p_authenticated_amr,NULL) IS NOT NULL OR array_position(p_authenticated_amr,'') IS NOT NULL
    OR EXISTS(SELECT 1 FROM unnest(p_authenticated_amr) AS item(value) WHERE value !~ '^[A-Za-z0-9._:-]{1,64}$')
    OR cardinality(p_authenticated_amr)<>(SELECT count(DISTINCT value) FROM unnest(p_authenticated_amr) AS item(value)) THEN RETURN false; END IF;
  INSERT INTO public.auth_sessions(session_hash,issuer,subject,principal_id,purpose,expires_at,authenticated_at,authenticated_acr,authenticated_amr)
    SELECT p_session_hash,binding.issuer,binding.subject,binding.principal_id,p_purpose,p_expires_at,p_authenticated_at,p_authenticated_acr,p_authenticated_amr
    FROM public.auth_identity_bindings binding
    JOIN public.auth_principals principal ON principal.id=binding.principal_id AND principal.status='active'
    WHERE binding.issuer=p_issuer AND binding.subject=p_subject AND binding.status='active'
    ON CONFLICT(session_hash) DO NOTHING RETURNING true INTO inserted;
  RETURN coalesce(inserted,false);
END $$;
REVOKE ALL ON FUNCTION public.app_create_auth_session(bytea,text,text,text,timestamptz,timestamptz,text,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_create_auth_session(bytea,text,text,text,timestamptz,timestamptz,text,text[]) TO ocs_app;

DROP FUNCTION public.app_resolve_platform_operator(bytea);
CREATE FUNCTION public.app_resolve_platform_operator(p_session_hash bytea)
RETURNS TABLE(
  principal_id uuid,
  capabilities text[],
  version integer,
  authenticated_at timestamptz,
  authenticated_acr text,
  authenticated_amr text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT operator.principal_id,operator.capabilities,operator.version,session.authenticated_at,session.authenticated_acr,session.authenticated_amr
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
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32
    OR p_capability IS NULL OR p_capability NOT IN (
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage','platform.contact_keys.manage'
    ) THEN RETURN NULL; END IF;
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
    AND session.authenticated_acr IS NOT NULL AND session.authenticated_amr IS NOT NULL
    AND cardinality(session.authenticated_amr)>0
    AND p_capability=ANY(operator.capabilities)
    AND (p_capability NOT IN ('platform.operators.manage','platform.contact_keys.manage')
      OR session.authenticated_at>=clock_timestamp()-interval '5 minutes'
        AND session.authenticated_at<=clock_timestamp()+interval '30 seconds')
  FOR SHARE OF session,binding,principal,operator;
  RETURN actor_id;
END $$;

COMMIT;
