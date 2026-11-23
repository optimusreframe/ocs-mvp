BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_backup_retention_guard') THEN
    CREATE ROLE ocs_backup_retention_guard NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_backup_retention_check') THEN
    CREATE ROLE ocs_backup_retention_check NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
  END IF;
END
$$;

ALTER ROLE ocs_backup_retention_guard NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
ALTER ROLE ocs_backup_retention_check NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_backup_retention_guard;
GRANT USAGE ON SCHEMA public TO ocs_backup_retention_check;
GRANT SELECT ON public.agency_retention_holds TO ocs_backup_retention_check;

CREATE FUNCTION public.app_lock_global_backup_retention()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF session_user<>'ocs_admin' AND current_setting('role',true) IS DISTINCT FROM 'ocs_backup_retention_guard' THEN
    RAISE EXCEPTION 'backup retention guard is not authorized' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ocs:global-backup-retention:v1',0));
END
$$;
ALTER FUNCTION public.app_lock_global_backup_retention() OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_lock_global_backup_retention() FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_lock_global_backup_retention() TO ocs_backup_retention_guard,ocs_admin;

CREATE FUNCTION public.app_global_backup_retention_unheld()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF session_user<>'ocs_admin' AND current_setting('role',true) IS DISTINCT FROM 'ocs_backup_retention_guard' THEN
    RAISE EXCEPTION 'backup retention guard is not authorized' USING ERRCODE='42501';
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM public.agency_retention_holds hold WHERE hold.status='active');
END
$$;
ALTER FUNCTION public.app_global_backup_retention_unheld() OWNER TO ocs_backup_retention_check;
REVOKE ALL ON FUNCTION public.app_global_backup_retention_unheld() FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_global_backup_retention_unheld() TO ocs_backup_retention_guard,ocs_admin;

CREATE FUNCTION public.app_storage_scope_retention_unheld(p_agency_id uuid,p_data_class text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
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
  RETURN NOT EXISTS (SELECT 1 FROM public.agency_retention_holds hold
    WHERE hold.agency_id=p_agency_id AND hold.data_class=p_data_class AND hold.status='active');
END
$$;
ALTER FUNCTION public.app_storage_scope_retention_unheld(uuid,text) OWNER TO ocs_backup_retention_check;
REVOKE ALL ON FUNCTION public.app_storage_scope_retention_unheld(uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_storage_scope_retention_unheld(uuid,text) TO ocs_backup_retention_guard,ocs_admin;

CREATE FUNCTION public.app_serialize_retention_hold_with_global_backup_expiry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ocs:global-backup-retention:v1',0));
  RETURN NEW;
END
$$;
ALTER FUNCTION public.app_serialize_retention_hold_with_global_backup_expiry() OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_serialize_retention_hold_with_global_backup_expiry() FROM PUBLIC,ocs_app;

CREATE TRIGGER agency_retention_holds_global_backup_guard
  BEFORE INSERT OR UPDATE OF status ON public.agency_retention_holds
  FOR EACH ROW EXECUTE FUNCTION public.app_serialize_retention_hold_with_global_backup_expiry();

COMMENT ON FUNCTION public.app_lock_global_backup_retention() IS
  'Acquire the transaction-scoped global lock shared with hold creation and release. Keep the transaction open until any full-database backup object deletion completes.';
COMMENT ON FUNCTION public.app_global_backup_retention_unheld() IS
  'Returns only whether any tenant has an active retention hold; full-database backup expiry is conservatively blocked while any hold exists.';
COMMENT ON FUNCTION public.app_storage_scope_retention_unheld(uuid,text) IS
  'Returns only whether a specific tenant storage class is unheld; callers retain the global advisory lock through conditional object deletion.';
COMMENT ON TRIGGER agency_retention_holds_global_backup_guard ON public.agency_retention_holds IS
  'Serializes every hold creation/release with global full-database backup expiry so a new active hold cannot race an object deletion.';

COMMIT;
