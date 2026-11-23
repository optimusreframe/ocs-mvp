BEGIN;
-- Reservations are the durable jobs. These private observations never mint an effect grant.
CREATE FUNCTION public.app_read_document_family_job(p_agency uuid,p_id uuid)RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_effect_reservations%ROWTYPE;e public.document_family_effect_reservation_events%ROWTYPE;c public.document_family_receipt_completions%ROWTYPE;coverage jsonb;
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_id IS NULL THEN RAISE EXCEPTION 'Invalid family job identity' USING ERRCODE='22023';END IF;
 r:=public.app_family_reservation_lock(p_agency,p_id);IF r.id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO e FROM public.document_family_effect_reservation_events WHERE agency_id=p_agency AND reservation_id=p_id ORDER BY ordinal DESC LIMIT 1;
 IF e.kind='consumed' THEN
  coverage:=public.app_family_receipt_coverage(p_agency,p_id,e.id);
  SELECT * INTO c FROM public.document_family_receipt_completions WHERE agency_id=p_agency AND reservation_id=p_id;
 END IF;
 RETURN jsonb_build_object('kind','ocs-document-family-job-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'metadataErasureAllowed',false,'physicalDeletionVerified',false,
  'reservation',public.app_family_reservation_projection(r,NULL),'coverage',coverage,
  'completion',CASE WHEN c.id IS NULL THEN NULL ELSE public.app_family_receipt_completion_projection(c)END);
END $$;
CREATE FUNCTION public.app_list_document_family_jobs(p_agency uuid,p_limit integer,p_after uuid DEFAULT NULL)RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r record;items jsonb:='[]'::jsonb;n integer:=0;last_id uuid;more boolean:=false;
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid family job page' USING ERRCODE='22023';END IF;
 FOR r IN
  SELECT q.id,q.document_id,COALESCE(e.kind,'reserved')state FROM public.document_family_effect_reservations q
  LEFT JOIN LATERAL(SELECT kind FROM public.document_family_effect_reservation_events WHERE agency_id=q.agency_id AND reservation_id=q.id ORDER BY ordinal DESC LIMIT 1)e ON true
  WHERE q.agency_id=p_agency AND(p_after IS NULL OR q.id>p_after)AND COALESCE(e.kind,'reserved')<>'cancelled'
   AND NOT EXISTS(SELECT 1 FROM public.document_family_receipt_completions c WHERE c.agency_id=q.agency_id AND c.reservation_id=q.id)
  ORDER BY q.id LIMIT p_limit+1
 LOOP
  IF n=p_limit THEN more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(jsonb_build_object('reservationId',r.id,'documentId',r.document_id,'reservationState',r.state));last_id:=r.id;n:=n+1;
 END LOOP;
 RETURN jsonb_build_object('kind','ocs-document-family-job-page-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'metadataErasureAllowed',false,'physicalDeletionVerified',false,'items',items,'nextAfterId',CASE WHEN more THEN last_id ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.app_read_document_family_job(uuid,uuid),public.app_list_document_family_jobs(uuid,integer,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard,ocs_document_blob_retention_worker;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_job(uuid,uuid),public.app_list_document_family_jobs(uuid,integer,uuid)TO ocs_document_blob_retention_worker;
COMMIT;
