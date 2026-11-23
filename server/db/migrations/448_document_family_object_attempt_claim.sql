BEGIN;
-- A fresh native fact is distinguishable from replay, but this JSON alone never grants physical IO.
CREATE FUNCTION public.app_claim_document_family_object_attempt(p_agency uuid,p_id uuid,p_event uuid,p_reservation uuid,p_consume uuid,p_fingerprint text)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE fresh boolean;record jsonb;i public.document_family_object_removal_intents%ROWTYPE;r public.document_family_effect_reservations%ROWTYPE;
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_event IS NULL THEN RAISE EXCEPTION 'Invalid attempt identity' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_object_event:'||p_event::text,0));
 i:=public.app_family_object_lock(p_agency,p_id);IF i.id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.document_family_effect_reservations WHERE agency_id=p_agency AND id=i.reservation_id;
 IF p_reservation IS DISTINCT FROM i.reservation_id OR p_consume IS DISTINCT FROM i.consume_event_id OR p_fingerprint IS DISTINCT FROM r.terms_fingerprint THEN RAISE EXCEPTION 'Claim scope mismatch' USING ERRCODE='40001';END IF;
 SELECT NOT EXISTS(SELECT 1 FROM public.document_family_object_removal_events WHERE agency_id=p_agency AND id=p_event)INTO fresh;
 record:=public.app_change_document_family_object(p_agency,p_id,p_event,'attempt_started',NULL);
 IF record IS NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('kind','ocs-document-family-object-claim-v1','created',fresh,'record',record);
END $$;
CREATE FUNCTION public.app_lock_document_family_object_attempt(p_agency uuid,p_id uuid,p_start uuid,p_ambiguous uuid,p_receipt uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE event uuid;i public.document_family_object_removal_intents%ROWTYPE;e public.document_family_object_removal_events%ROWTYPE;
BEGIN
 PERFORM public.app_family_consent_worker_admit(p_agency);
 IF p_start IS NULL OR p_ambiguous IS NULL OR p_receipt IS NULL OR p_start=p_ambiguous OR p_start=p_receipt OR p_ambiguous=p_receipt THEN RAISE EXCEPTION 'Distinct event identities required' USING ERRCODE='22023';END IF;
 FOR event IN SELECT x FROM unnest(ARRAY[p_start,p_ambiguous,p_receipt])x ORDER BY x LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_object_event:'||event::text,0));
 END LOOP;
 i:=public.app_family_object_lock(p_agency,p_id);IF i.id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO e FROM public.document_family_object_removal_events WHERE agency_id=p_agency AND intent_id=p_id ORDER BY ordinal DESC LIMIT 1;
 IF e.id IS DISTINCT FROM p_start OR e.kind IS DISTINCT FROM 'attempt_started'THEN RAISE EXCEPTION 'Unsettled claimed attempt required' USING ERRCODE='40001';END IF;
 -- Reused outcome ids may not refer to any other fact, even in another intent.
 IF EXISTS(SELECT 1 FROM public.document_family_object_removal_events WHERE agency_id=p_agency AND id IN(p_ambiguous,p_receipt))THEN RAISE EXCEPTION 'Outcome event identity conflict' USING ERRCODE='23505';END IF;
 PERFORM public.app_family_object_source(p_agency,i.reservation_id,i.consume_event_id);
 RETURN public.app_family_object_projection(i,p_start);
END $$;
REVOKE ALL ON FUNCTION public.app_claim_document_family_object_attempt(uuid,uuid,uuid,uuid,uuid,text),public.app_lock_document_family_object_attempt(uuid,uuid,uuid,uuid,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard,ocs_document_blob_retention_worker;
GRANT EXECUTE ON FUNCTION public.app_claim_document_family_object_attempt(uuid,uuid,uuid,uuid,uuid,text),public.app_lock_document_family_object_attempt(uuid,uuid,uuid,uuid,uuid)TO ocs_document_blob_retention_worker;
COMMIT;
