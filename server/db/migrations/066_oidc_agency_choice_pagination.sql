BEGIN;

DROP FUNCTION app_list_session_agencies(bytea);

CREATE FUNCTION app_list_session_agencies_page(
  p_session_hash bytea,
  p_after_agency_id uuid,
  p_limit integer
)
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
    AND (p_after_agency_id IS NULL OR agency.id>p_after_agency_id)
  ORDER BY agency.id
  LIMIT LEAST(GREATEST(p_limit,1),101)
$$;

REVOKE ALL ON FUNCTION app_list_session_agencies_page(bytea,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_list_session_agencies_page(bytea,uuid,integer) TO ocs_app;

COMMIT;
