BEGIN;

CREATE FUNCTION app_verify_document_scan_worker_identity(p_agency_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF (session_user<>'ocs_scanner' AND current_setting('role',true) IS DISTINCT FROM 'ocs_scanner')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000018' THEN
    RAISE EXCEPTION 'scanner identity check is not authorized' USING ERRCODE='42501';
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.document_scan_worker_identities identity
    WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
      AND identity.worker_actor_id='00000000-0000-4000-8000-000000000018'
      AND identity.status='active'
  );
END
$$;

ALTER FUNCTION app_verify_document_scan_worker_identity(uuid) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_verify_document_scan_worker_identity(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_verify_document_scan_worker_identity(uuid) TO ocs_scanner;

COMMENT ON FUNCTION app_verify_document_scan_worker_identity(uuid) IS
  'Read-only check that the current scanner login is actively mapped to the requested tenant; does not lease or mutate documents.';

COMMIT;
