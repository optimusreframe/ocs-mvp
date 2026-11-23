BEGIN;

CREATE FUNCTION public.app_lock_storage_scope_retention(p_agency_id uuid,p_data_class text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF session_user<>'ocs_admin' AND current_setting('role',true) IS DISTINCT FROM 'ocs_backup_retention_guard' THEN
    RAISE EXCEPTION 'storage retention guard is not authorized' USING ERRCODE='42501';
  END IF;
  IF p_agency_id IS NULL OR p_data_class NOT IN ('document_blob','claim_export') THEN
    RAISE EXCEPTION 'storage retention scope is invalid' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_data_class,0));
END
$$;
ALTER FUNCTION public.app_lock_storage_scope_retention(uuid,text) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_lock_storage_scope_retention(uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_lock_storage_scope_retention(uuid,text) TO ocs_backup_retention_guard,ocs_admin;

COMMENT ON FUNCTION public.app_lock_storage_scope_retention(uuid,text) IS
  'Acquires the same tenant/class advisory lock used by retention hold creation and release. Keep the transaction open through the scoped private-object deletion.';

COMMIT;
