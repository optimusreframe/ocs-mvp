BEGIN;

CREATE FUNCTION app_policy_worker_runtime_database_matches(p_agency_id uuid,p_database_resource_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_agency_id IS NOT NULL
    AND p_database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND position('..' IN p_database_resource_id)=0
    AND current_setting('ocs.agency_id',true)=p_agency_id::text
    AND pg_has_role(session_user,'ocs_policy_worker','MEMBER')
    AND EXISTS (
      SELECT 1 FROM public.agencies AS a
      JOIN public.ocs_runtime_identity AS i ON i.agency_id=a.id AND i.singleton=true
      WHERE a.id=p_agency_id AND a.status='active'
        AND i.database_resource_id=p_database_resource_id
    );
$$;

ALTER FUNCTION app_policy_worker_runtime_database_matches(uuid,text) OWNER TO ocs_runtime_identity_verifier;
REVOKE ALL ON FUNCTION app_policy_worker_runtime_database_matches(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_policy_worker_runtime_database_matches(uuid,text) TO ocs_policy_worker;

COMMENT ON FUNCTION app_policy_worker_runtime_database_matches(uuid,text) IS 'Returns only a boolean; requires policy-worker role membership and matching transaction-local agency context.';

COMMIT;
