BEGIN;
-- Private source admission for a future consumable effect protocol. A returned record is not a lease or effect grant.
CREATE FUNCTION public.app_family_consent_worker_admit(p_agency uuid)RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker uuid;
BEGIN
 IF (session_user<>'ocs_document_blob_retention_worker' AND current_setting('role',true)IS DISTINCT FROM 'ocs_document_blob_retention_worker')
  OR p_agency IS NULL OR p_agency IS DISTINCT FROM public.app_current_agency() OR current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'Family consent worker unavailable' USING ERRCODE='42501';
 END IF;
 SELECT i.worker_actor_id INTO worker FROM public.document_blob_retention_worker_identities i
 WHERE i.agency_id=p_agency AND i.db_role=session_user AND i.status='active' FOR SHARE;
 IF NOT FOUND OR worker IS DISTINCT FROM '00000000-0000-4000-8000-000000000019'::uuid OR current_setting('ocs.actor_id',true)IS DISTINCT FROM worker::text THEN
  RAISE EXCEPTION 'Family consent worker identity unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM p.id FROM public.auth_principals p WHERE p.id=worker AND p.status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Family consent worker principal unavailable' USING ERRCODE='42501';END IF;
 PERFORM a.id FROM public.agencies a WHERE a.id=p_agency AND a.status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Family consent worker agency unavailable' USING ERRCODE='42501';END IF;
END $$;
REVOKE ALL ON FUNCTION public.app_family_consent_worker_admit(uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_lock_document_family_consent_for_worker(p_agency uuid,p_document uuid,p_request uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb;
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_document IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'Invalid family consent identity' USING ERRCODE='22023';END IF;
 -- Match human writers: request before both class guards, policies, parent and participant rows.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_consent:'||p_request::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.document_family_consent_requests WHERE agency_id=p_agency AND document_id=p_document AND id=p_request)THEN RETURN NULL;END IF;
 inventory:=public.app_family_discovery_inventory(p_agency,p_document);
 IF inventory IS NULL THEN RETURN NULL;END IF;
 RETURN public.app_family_consent_projection(p_agency,p_request);
END $$;
REVOKE ALL ON FUNCTION public.app_lock_document_family_consent_for_worker(uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_lock_document_family_consent_for_worker(uuid,uuid,uuid) TO ocs_document_blob_retention_worker;
COMMIT;
