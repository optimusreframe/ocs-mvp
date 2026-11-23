BEGIN;

-- The application role must not read portal credential tables. Expose only
-- tenant-scoped aggregate counts for the retention preview; never return hashes.
CREATE FUNCTION app_count_portal_session_retention(p_cutoff timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  tenant_id uuid:=public.app_current_agency();
  result_count integer;
BEGIN
  IF tenant_id IS NULL OR p_cutoff IS NULL THEN
    RAISE EXCEPTION 'retention scope unavailable' USING ERRCODE='42501';
  END IF;
  SELECT count(*)::integer INTO result_count
    FROM public.policyholder_portal_sessions
    WHERE agency_id=tenant_id
      AND (revoked_at IS NOT NULL OR expires_at<=clock_timestamp())
      AND CASE WHEN revoked_at IS NOT NULL AND revoked_at<expires_at THEN revoked_at ELSE expires_at END<=p_cutoff;
  RETURN COALESCE(result_count,0);
END
$$;

CREATE FUNCTION app_count_portal_stepup_retention(p_cutoff timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  tenant_id uuid:=public.app_current_agency();
  result_count integer;
BEGIN
  IF tenant_id IS NULL OR p_cutoff IS NULL THEN
    RAISE EXCEPTION 'retention scope unavailable' USING ERRCODE='42501';
  END IF;
  SELECT count(*)::integer INTO result_count
    FROM public.policyholder_portal_stepup_challenges
    WHERE agency_id=tenant_id
      AND (consumed_at IS NOT NULL OR expires_at<=clock_timestamp())
      AND CASE WHEN consumed_at IS NOT NULL AND consumed_at<expires_at THEN consumed_at ELSE expires_at END<=p_cutoff;
  RETURN COALESCE(result_count,0);
END
$$;

REVOKE ALL ON FUNCTION app_count_portal_session_retention(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_count_portal_stepup_retention(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_count_portal_session_retention(timestamptz) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_count_portal_stepup_retention(timestamptz) TO ocs_app;

COMMIT;
