BEGIN;
-- Hash indexes bound exact key probes without indexing arbitrarily long legacy locators.
CREATE INDEX documents_storage_reference_idx ON documents(agency_id,md5(storage_key)) WHERE storage_key IS NOT NULL;
CREATE INDEX document_versions_storage_reference_idx ON document_versions(agency_id,md5(storage_key));
CREATE INDEX claim_exports_storage_reference_idx ON claim_exports(agency_id,md5(storage_key)) WHERE storage_key IS NOT NULL;
-- Only the internal owner gains reference/hold predicates, never web table reads.
GRANT SELECT(agency_id,storage_key) ON claim_exports TO ocs_backup_retention_guard;
GRANT SELECT(agency_id,data_class,status) ON agency_retention_holds TO ocs_backup_retention_guard;
CREATE FUNCTION public.app_storage_reference_removal_allowed(p_agency_id uuid,p_storage_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE object_class text; permitted boolean;
BEGIN
 IF session_user NOT IN('ocs_admin','ocs_app','ocs_claim_export_worker') AND current_setting('role',true) NOT IN('ocs_admin','ocs_app','ocs_claim_export_worker','ocs_backup_retention_guard') THEN
  RAISE EXCEPTION 'storage reference authorization is unavailable' USING ERRCODE='42501';
 END IF;
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency()
  OR p_storage_key IS NULL OR split_part(p_storage_key,'/',1) IS DISTINCT FROM p_agency_id::text
  OR p_storage_key !~ '^[0-9a-f-]{36}/([0-9a-f-]{36}/[a-f0-9]{64}\.quarantine(\.[0-9a-f-]{36}\.tmp)?|exports/[0-9a-f-]{36}\.csv)$' THEN
  RAISE EXCEPTION 'storage reference scope is invalid' USING ERRCODE='22023';
 END IF;
 object_class:=CASE WHEN split_part(p_storage_key,'/',2)='exports' THEN 'claim_export' ELSE 'document_blob' END;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||object_class,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('ocs-storage-reference:'||p_storage_key,0));
 SELECT NOT EXISTS(SELECT 1 FROM public.agency_retention_holds h WHERE h.agency_id=p_agency_id AND h.data_class=object_class AND h.status='active')
  AND NOT EXISTS(SELECT 1 FROM public.documents d WHERE d.agency_id=p_agency_id AND md5(d.storage_key)=md5(p_storage_key) AND d.storage_key=p_storage_key)
  AND NOT EXISTS(SELECT 1 FROM public.document_versions v WHERE v.agency_id=p_agency_id AND md5(v.storage_key)=md5(p_storage_key) AND v.storage_key=p_storage_key)
  AND NOT EXISTS(SELECT 1 FROM public.claim_exports e WHERE e.agency_id=p_agency_id AND md5(e.storage_key)=md5(p_storage_key) AND e.storage_key=p_storage_key)
 INTO permitted;
 RETURN permitted;
END $$;
ALTER FUNCTION public.app_storage_reference_removal_allowed(uuid,text) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_storage_reference_removal_allowed(uuid,text) FROM PUBLIC,ocs_app,ocs_scanner;
GRANT EXECUTE ON FUNCTION public.app_storage_reference_removal_allowed(uuid,text) TO ocs_admin,ocs_app,ocs_claim_export_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.lock_incoming_storage_reference() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE object_class text;
BEGIN
 IF NEW.storage_key IS NULL OR (TG_OP='UPDATE' AND NEW.storage_key IS NOT DISTINCT FROM OLD.storage_key)
  OR split_part(NEW.storage_key,'/',1) IS DISTINCT FROM NEW.agency_id::text
  OR NEW.storage_key !~ '^[0-9a-f-]{36}/([0-9a-f-]{36}/[a-f0-9]{64}\.quarantine(\.[0-9a-f-]{36}\.tmp)?|exports/[0-9a-f-]{36}\.csv)$' THEN RETURN NEW; END IF;
 object_class:=CASE WHEN split_part(NEW.storage_key,'/',2)='exports' THEN 'claim_export' ELSE 'document_blob' END;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||object_class,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('ocs-storage-reference:'||NEW.storage_key,0));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.lock_incoming_storage_reference() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE TRIGGER document_incoming_storage_reference BEFORE INSERT OR UPDATE OF storage_key ON documents FOR EACH ROW EXECUTE FUNCTION public.lock_incoming_storage_reference();
CREATE TRIGGER version_incoming_storage_reference BEFORE INSERT OR UPDATE OF storage_key ON document_versions FOR EACH ROW EXECUTE FUNCTION public.lock_incoming_storage_reference();
CREATE TRIGGER export_incoming_storage_reference BEFORE INSERT OR UPDATE OF storage_key ON claim_exports FOR EACH ROW EXECUTE FUNCTION public.lock_incoming_storage_reference();
COMMENT ON FUNCTION public.app_storage_reference_removal_allowed(uuid,text) IS 'Internal boolean effect gate: current tenant, class hold and object-key locks held through the caller transaction; fresh current/historical/export references prevent removal. Does not authorize byte access or prove object availability.';
COMMENT ON FUNCTION public.lock_incoming_storage_reference() IS 'Reference-only safety fence; trusted IO writers must acquire scope/object locks BEFORE writing bytes and retain them through reference commit. No deletion lock or new retention period.';
COMMIT;
