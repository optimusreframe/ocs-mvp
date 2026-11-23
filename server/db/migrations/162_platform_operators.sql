BEGIN;

-- Global platform authority is separate from tenant memberships. Operator
-- provisioning is intentionally database-owner-only until an approved
-- identity/admin lifecycle is implemented; ocs_app can only resolve itself.
CREATE FUNCTION public.app_text_array_is_unique(p_values text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT coalesce(cardinality(p_values),0)=count(DISTINCT item.value)::integer
  FROM unnest(coalesce(p_values,ARRAY[]::text[])) AS item(value)
$$;

CREATE TABLE platform_operators (
  principal_id uuid PRIMARY KEY REFERENCES auth_principals(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  capabilities text[] NOT NULL DEFAULT ARRAY[]::text[],
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (cardinality(capabilities) <= 4),
  CHECK (capabilities <@ ARRAY[
    'platform.support_access.request',
    'platform.agencies.manage',
    'platform.billing.manage',
    'platform.operators.manage'
  ]::text[]),
  CHECK (public.app_text_array_is_unique(capabilities))
);

CREATE FUNCTION app_resolve_platform_operator(p_session_hash bytea)
RETURNS TABLE(principal_id uuid, capabilities text[], version integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT operator.principal_id, operator.capabilities, operator.version
  FROM public.auth_sessions session
  JOIN public.auth_identity_bindings binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals principal
    ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.platform_operators operator
    ON operator.principal_id=session.principal_id AND operator.status='active'
  WHERE p_session_hash IS NOT NULL AND octet_length(p_session_hash)=32
    AND session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
$$;

REVOKE ALL ON FUNCTION app_resolve_platform_operator(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_resolve_platform_operator(bytea) TO ocs_app;
REVOKE ALL ON TABLE platform_operators FROM PUBLIC, ocs_app;

COMMENT ON TABLE platform_operators IS
  'Global platform operator registry, separate from agency memberships; only an active verified staff session can resolve its own platform capabilities.';
COMMENT ON FUNCTION app_resolve_platform_operator(bytea) IS
  'Resolves only the authenticated session principal if it is an active platform operator; it never accepts tenant or role parameters.';

COMMIT;
