BEGIN;

-- A retention worker can verify only its active tenant identity and the
-- immutable database marker. It receives no direct reads from either table.
GRANT SELECT (agency_id,db_role,worker_actor_id,status)
  ON public.document_blob_retention_worker_identities TO ocs_runtime_identity_verifier;
GRANT SELECT ON public.agencies,public.ocs_runtime_identity TO ocs_runtime_identity_verifier;

CREATE FUNCTION public.app_document_blob_retention_worker_runtime_database_matches(
  p_agency_id uuid,p_database_resource_id text
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_agency_id IS NOT NULL
    AND p_database_resource_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    AND position('..' IN p_database_resource_id)=0
    AND current_setting('ocs.agency_id',true)=p_agency_id::text
    AND current_setting('ocs.actor_id',true)='00000000-0000-4000-8000-000000000019'
    AND pg_has_role(session_user,'ocs_document_blob_retention_worker','MEMBER')
    AND EXISTS (
      SELECT 1 FROM public.agencies agency
      JOIN public.ocs_runtime_identity runtime_identity
        ON runtime_identity.agency_id=agency.id AND runtime_identity.singleton=true
      JOIN public.document_blob_retention_worker_identities worker_identity
        ON worker_identity.agency_id=agency.id
        AND worker_identity.db_role=session_user
        AND worker_identity.worker_actor_id=current_setting('ocs.actor_id',true)::uuid
        AND worker_identity.status='active'
      WHERE agency.id=p_agency_id AND agency.status='active'
        AND runtime_identity.database_resource_id=p_database_resource_id
    );
$$;

ALTER FUNCTION public.app_document_blob_retention_worker_runtime_database_matches(uuid,text)
  OWNER TO ocs_runtime_identity_verifier;
REVOKE ALL ON FUNCTION public.app_document_blob_retention_worker_runtime_database_matches(uuid,text)
  FROM PUBLIC,ocs_app,ocs_runtime_identity_verifier;
GRANT EXECUTE ON FUNCTION public.app_document_blob_retention_worker_runtime_database_matches(uuid,text)
  TO ocs_document_blob_retention_worker;

COMMENT ON FUNCTION public.app_document_blob_retention_worker_runtime_database_matches(uuid,text) IS
  'Returns only a boolean; requires worker role membership, its active agency actor mapping, and the immutable dedicated database marker.';

COMMIT;
