BEGIN;

-- A scanner login needs to prove the dedicated database marker without gaining
-- the application role's general agency read access. This no-login owner can
-- read only the two identity fields through one fixed, read-only function.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_runtime_identity_verifier') THEN
    CREATE ROLE ocs_runtime_identity_verifier NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
  END IF;
END
$$;

ALTER ROLE ocs_runtime_identity_verifier NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_runtime_identity_verifier;
GRANT SELECT ON agencies,ocs_runtime_identity TO ocs_runtime_identity_verifier;

CREATE FUNCTION app_scanner_runtime_identity_matches(p_agency_id uuid,p_database_resource_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_agency_id IS NOT NULL
    AND p_database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND position('..' IN p_database_resource_id)=0
    AND current_setting('ocs.agency_id',true)=p_agency_id::text
    AND pg_has_role(session_user,'ocs_scanner','MEMBER')
    AND EXISTS (
      SELECT 1 FROM public.agencies AS a
      JOIN public.ocs_runtime_identity AS i ON i.agency_id=a.id AND i.singleton=true
      WHERE a.id=p_agency_id AND a.status='active'
        AND i.database_resource_id=p_database_resource_id
    );
$$;

ALTER FUNCTION app_scanner_runtime_identity_matches(uuid,text) OWNER TO ocs_runtime_identity_verifier;
REVOKE ALL ON FUNCTION app_scanner_runtime_identity_matches(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_scanner_runtime_identity_matches(uuid,text) TO ocs_scanner;

COMMENT ON ROLE ocs_runtime_identity_verifier IS 'No-login BYPASSRLS owner of one read-only function that returns only whether a scanner belongs to the signed agency database.';
COMMENT ON FUNCTION app_scanner_runtime_identity_matches(uuid,text) IS 'Returns only a boolean; requires scanner role membership and matching transaction-local agency context.';

COMMIT;
