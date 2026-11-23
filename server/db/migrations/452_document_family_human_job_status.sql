BEGIN;
-- Shared read-only construction; worker admission and locks stay in its original facade.
CREATE FUNCTION public.app_family_receipt_coverage_snapshot(p_agency uuid,p_reservation uuid,p_consume uuid)RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_effect_reservations%ROWTYPE;e public.document_family_effect_reservation_events%ROWTYPE;p public.document_family_disposition_plans%ROWTYPE;proposal jsonb;
 o jsonb;n integer:=0;i public.document_family_object_removal_intents%ROWTYPE;last_event public.document_family_object_removal_events%ROWTYPE;state text;entries jsonb:='[]'::jsonb;counts jsonb:='{"missing_intent":0,"prepared":0,"attempt_started":0,"ambiguous":0,"receipt_observed":0,"identity_mismatch":0}'::jsonb;body jsonb;extra integer;
BEGIN
 IF p_agency IS NULL OR p_agency IS DISTINCT FROM public.app_current_agency()THEN RAISE EXCEPTION 'Invalid coverage tenant' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.document_family_effect_reservations WHERE agency_id=p_agency AND id=p_reservation;IF r.id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO e FROM public.document_family_effect_reservation_events WHERE agency_id=p_agency AND reservation_id=p_reservation AND id=p_consume;
 IF NOT FOUND OR e.kind<>'consumed'THEN RAISE EXCEPTION 'Coverage consumption mismatch' USING ERRCODE='40001';END IF;
 SELECT * INTO p FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND id=r.plan_id;
 SELECT x.proposal INTO proposal FROM public.document_family_proposal_evidence x WHERE x.agency_id=p_agency AND x.id=p.evidence_id AND x.document_id=r.document_id;
 IF proposal IS NULL OR proposal->>'status'NOT IN('inspected','no_objects')OR jsonb_typeof(proposal->'objects')IS DISTINCT FROM 'array'OR jsonb_array_length(proposal->'objects')>10001 OR p.plan->>'disposition'IS DISTINCT FROM 'preserve_existing_lineage'THEN RAISE EXCEPTION 'Historical approved coverage unavailable' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(proposal->'objects')x GROUP BY x->>'storageKey' HAVING count(*)>1)THEN RAISE EXCEPTION 'Duplicate coverage identity' USING ERRCODE='22023';END IF;
 FOR o IN SELECT value FROM jsonb_array_elements(proposal->'objects') LOOP
  n:=n+1;i:=NULL;last_event:=NULL;
  SELECT * INTO i FROM public.document_family_object_removal_intents WHERE agency_id=p_agency AND reservation_id=p_reservation AND storage_key=o->>'storageKey';
  IF i.id IS NULL THEN state:='missing_intent';ELSE
   SELECT * INTO last_event FROM public.document_family_object_removal_events WHERE agency_id=p_agency AND intent_id=i.id ORDER BY ordinal DESC LIMIT 1;
   IF i.consume_event_id<>p_consume OR i.storage_resource_id IS DISTINCT FROM proposal->>'storageResourceId'OR i.object_version IS DISTINCT FROM o->>'objectVersion'OR i.content_sha256 IS DISTINCT FROM o->>'contentSha256'OR to_jsonb(i.byte_size)IS DISTINCT FROM o->'byteSize'THEN state:='identity_mismatch';
   ELSE state:=COALESCE(last_event.kind,'prepared');END IF;
  END IF;
  counts:=jsonb_set(counts,ARRAY[state],to_jsonb((counts->>state)::integer+1));
  entries:=entries||jsonb_build_array(jsonb_build_object('ordinal',n,'objectFingerprint',public.app_family_plan_fingerprint(o||jsonb_build_object('storageResourceId',proposal->>'storageResourceId')),'intentId',i.id,'eventId',last_event.id,'state',state,'receiptFingerprint',CASE WHEN last_event.receipt IS NOT NULL THEN public.app_family_plan_fingerprint(last_event.receipt)END));
 END LOOP;
 SELECT count(*)::integer INTO extra FROM public.document_family_object_removal_intents x WHERE x.agency_id=p_agency AND x.reservation_id=p_reservation AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(proposal->'objects')AS objects(value) WHERE objects.value->>'storageKey'=x.storage_key);
 body:=jsonb_build_object('kind','ocs-document-family-receipt-coverage-v1','agencyId',p_agency,'reservationId',p_reservation,'consumeEventId',p_consume,'documentId',r.document_id,'planId',r.plan_id,'termsFingerprint',r.terms_fingerprint,'proposalFingerprint',proposal->>'proposalFingerprint','storageResourceId',proposal->>'storageResourceId','scope','approved_observed_objects','metadataDisposition','preserve_existing_lineage','totalKnownObjectCount',n,'counts',counts,'unexpectedIntents',extra,'entries',entries,'complete',(counts->>'receipt_observed')::integer=n AND extra=0);
 RETURN body||jsonb_build_object('coverageFingerprint',public.app_family_plan_fingerprint(body));
END $$;
REVOKE ALL ON FUNCTION public.app_family_receipt_coverage_snapshot(uuid,uuid,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE OR REPLACE FUNCTION public.app_family_receipt_coverage(p_agency uuid,p_reservation uuid,p_consume uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_effect_reservations%ROWTYPE;
BEGIN
 r:=public.app_family_reservation_lock(p_agency,p_reservation);IF r.id IS NULL THEN RETURN NULL;END IF;
 RETURN public.app_family_receipt_coverage_snapshot(p_agency,p_reservation,p_consume);
END $$;
CREATE FUNCTION public.app_lock_family_job_human_parent(p_agency uuid,p_document uuid,p_member uuid)RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE probe record;current_document record;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_document IS NULL THEN RAISE EXCEPTION 'Invalid document identity' USING ERRCODE='22023';END IF;
 SELECT claim_id,client_id INTO probe FROM public.documents WHERE agency_id=p_agency AND id=p_document;IF NOT FOUND THEN RETURN false;END IF;
 IF probe.claim_id IS NOT NULL THEN
  PERFORM c.id FROM public.claims c JOIN public.clients cl ON cl.agency_id=c.agency_id AND cl.id=c.client_id AND cl.status<>'deleted'WHERE c.agency_id=p_agency AND c.id=probe.claim_id FOR SHARE OF c,cl;
  IF NOT FOUND THEN RETURN false;END IF;
 ELSIF probe.client_id IS NULL THEN RETURN false;
 END IF;
 IF probe.client_id IS NOT NULL THEN PERFORM id FROM public.clients WHERE agency_id=p_agency AND id=probe.client_id AND status<>'deleted'FOR SHARE;IF NOT FOUND THEN RETURN false;END IF;END IF;
 SELECT claim_id,client_id INTO current_document FROM public.documents WHERE agency_id=p_agency AND id=p_document FOR SHARE;
 RETURN FOUND AND current_document.claim_id IS NOT DISTINCT FROM probe.claim_id AND current_document.client_id IS NOT DISTINCT FROM probe.client_id;
END $$;
REVOKE ALL ON FUNCTION public.app_lock_family_job_human_parent(uuid,uuid,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_family_job_human_summary(r public.document_family_effect_reservations)RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.document_family_effect_reservation_events%ROWTYPE;m public.document_family_receipt_completions%ROWTYPE;c jsonb;state text;reservation_state text;
BEGIN
 SELECT * INTO e FROM public.document_family_effect_reservation_events WHERE agency_id=r.agency_id AND reservation_id=r.id ORDER BY ordinal DESC LIMIT 1;
 reservation_state:=COALESCE(e.kind,'reserved');state:=reservation_state;
 IF reservation_state='consumed'THEN
  c:=public.app_family_receipt_coverage_snapshot(r.agency_id,r.id,e.id);
  SELECT * INTO m FROM public.document_family_receipt_completions WHERE agency_id=r.agency_id AND reservation_id=r.id;
  IF(c->>'unexpectedIntents')::integer>0 OR(c->'counts'->>'identity_mismatch')::integer>0 THEN state:='review_required';
  ELSIF m.id IS NOT NULL AND m.coverage_fingerprint=c->>'coverageFingerprint'THEN state:='known_receipts_complete';
  ELSIF m.id IS NOT NULL THEN state:='review_required';
  ELSIF(c->>'complete')::boolean THEN state:='coverage_pending';
  ELSIF(c->'counts'->>'attempt_started')::integer+(c->'counts'->>'ambiguous')::integer>0 THEN state:='reconciliation_required';
  ELSE state:='execution_pending';END IF;
 END IF;
 RETURN jsonb_build_object('kind','ocs-document-family-job-status-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'metadataErasureAllowed',false,'physicalDeletionVerified',false,
 'id',r.id,'agencyId',r.agency_id,'documentId',r.document_id,'consentRequestId',r.consent_request_id,'planId',r.plan_id,'recordedAt',to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'reservationState',reservation_state,'state',state,'scope','approved_observed_objects','metadataDisposition','preserve_existing_lineage',
 'knownObjectCount',c->'totalKnownObjectCount','counts',c->'counts','completionRecorded',m.id IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.app_family_job_human_summary(public.document_family_effect_reservations)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_list_document_family_job_statuses(p_agency uuid,p_document uuid,p_member uuid,p_limit integer DEFAULT 25,p_after uuid DEFAULT NULL)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE row record;items jsonb:='[]'::jsonb;n integer:=0;last_id uuid;
BEGIN
 IF NOT public.app_lock_family_job_human_parent(p_agency,p_document,p_member)THEN RETURN NULL;END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid status page' USING ERRCODE='22023';END IF;
 FOR row IN SELECT id,public.app_family_job_human_summary(r)summary FROM public.document_family_effect_reservations r WHERE agency_id=p_agency AND document_id=p_document AND(p_after IS NULL OR id>p_after)ORDER BY id LIMIT p_limit+1 LOOP
  n:=n+1;IF n<=p_limit THEN items:=items||jsonb_build_array(row.summary);last_id:=row.id;END IF;
 END LOOP;
 RETURN jsonb_build_object('items',items,'nextCursor',CASE WHEN n>p_limit THEN last_id::text END);
END $$;
REVOKE ALL ON FUNCTION public.app_list_document_family_job_statuses(uuid,uuid,uuid,integer,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_list_document_family_job_statuses(uuid,uuid,uuid,integer,uuid)TO ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)RENAME TO ocs_audit_type_before_human_family_job;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT p_event_type='document.family_job.listed' OR public.ocs_audit_type_before_human_family_job(p_event_type)$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_human_family_job(text)FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)RENAME TO ocs_audit_shape_before_human_family_job;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type='document.family_job.listed'THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_human_family_job(p_event_type,p_changes)END$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_human_family_job(text,jsonb)FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)RENAME TO ocs_audit_changes_before_human_family_job;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT CASE WHEN p_event_type='document.family_job.listed'THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_human_family_job(p_event_type,p_changes)END$$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_human_family_job(text,jsonb)FROM PUBLIC;
COMMIT;
