BEGIN;
CREATE INDEX document_family_proposal_document_idx ON document_family_proposal_evidence(agency_id,document_id,id);
CREATE FUNCTION public.app_document_family_evidence_summary(e public.document_family_proposal_evidence,p_inventory jsonb)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('kind','ocs-document-family-evidence-summary-v1','id',e.id,'agencyId',e.agency_id,'documentId',e.document_id,'recordedAt',e.recorded_at,
  'proposalFingerprint',e.proposal->'proposalFingerprint','inventoryFingerprint',e.proposal->'inventoryFingerprint','status',e.proposal->'status','reason',e.proposal->'reason',
  'private',true,'executionAllowed',false,'effectAuthorization',false,'retentionStartApproved',false,'objectVersionsAreObservations',true,
  'inventoryCurrent',e.proposal->'inventory'=p_inventory,'reviewRequirements',e.proposal->'reviewRequirements',
  'snapshot',jsonb_build_object('documentVersion',e.proposal->'inventory'->'documentVersion','visibilityRevision',e.proposal->'inventory'->'visibilityRevision',
   'status',e.proposal->'inventory'->'status','visibility',e.proposal->'inventory'->'visibility','archiveState',e.proposal->'inventory'->'archiveEvidence'->'state',
   'archiveTransitionObservedAt',e.proposal->'inventory'->'archiveEvidence'->'archiveTransitionObservedAt',
   'knownObjectCount',e.proposal->'knownObjectCount','observationCount',jsonb_array_length(e.proposal->'inventory'->'observations'),
   'activeBlobHolds',COALESCE((e.proposal->'inventory'->'activeHolds'->>'document_blob')::bigint,0),
   'activeMetadataHolds',COALESCE((e.proposal->'inventory'->'activeHolds'->>'document_metadata')::bigint,0),
   'foreignCurrentReferences',COALESCE((SELECT sum((x->>'foreignCurrentDocumentCount')::bigint)FROM jsonb_array_elements(e.proposal->'inventory'->'objects')x),0),
   'foreignVersionReferences',COALESCE((SELECT sum((x->>'foreignVersionObservationCount')::bigint)FROM jsonb_array_elements(e.proposal->'inventory'->'objects')x),0),
   'foreignExportReferences',COALESCE((SELECT sum((x->>'foreignExportCount')::bigint)FROM jsonb_array_elements(e.proposal->'inventory'->'objects')x),0),
   'policyApproved',COALESCE((e.proposal->'inventory'->'policy'->>'approved')::boolean,false),
   'policyDraftId',e.proposal->'inventory'->'policy'->'draftId','policyVersion',e.proposal->'inventory'->'policy'->'policyVersion',
   'policyApprovalId',e.proposal->'inventory'->'policy'->'approvalId','retentionDays',e.proposal->'inventory'->'policy'->'retentionDays',
   'hasLegalBasis',COALESCE((e.proposal->'inventory'->'policy'->>'hasLegalBasis')::boolean,false)))
$$;
REVOKE ALL ON FUNCTION public.app_document_family_evidence_summary(public.document_family_proposal_evidence,jsonb) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

CREATE FUNCTION public.app_read_document_family_evidence_summary(p_agency_id uuid,p_document_id uuid,p_evidence_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb; evidence public.document_family_proposal_evidence%ROWTYPE;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR NOT public.app_lock_personal_claim_view_member(p_membership_id,'agency_admin') THEN RAISE EXCEPTION 'Family evidence authority unavailable' USING ERRCODE='42501'; END IF;
 inventory:=public.app_document_family_retention_snapshot(p_agency_id,p_document_id,10000);IF inventory IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO evidence FROM public.document_family_proposal_evidence WHERE agency_id=p_agency_id AND document_id=p_document_id AND id=p_evidence_id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN public.app_document_family_evidence_summary(evidence,inventory);
END $$;
REVOKE ALL ON FUNCTION public.app_read_document_family_evidence_summary(uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_evidence_summary(uuid,uuid,uuid,uuid) TO ocs_app;

CREATE FUNCTION public.app_list_document_family_evidence(p_agency_id uuid,p_document_id uuid,p_membership_id uuid,p_limit integer DEFAULT 25,p_after uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb; page jsonb;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR NOT public.app_lock_personal_claim_view_member(p_membership_id,'agency_admin') THEN RAISE EXCEPTION 'Family evidence authority unavailable' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid family page' USING ERRCODE='22023';END IF;
 inventory:=public.app_document_family_retention_snapshot(p_agency_id,p_document_id,10000);IF inventory IS NULL THEN RETURN NULL;END IF;
 WITH candidates AS MATERIALIZED(SELECT e.* FROM public.document_family_proposal_evidence e WHERE e.agency_id=p_agency_id AND e.document_id=p_document_id AND(p_after IS NULL OR e.id>p_after)ORDER BY e.id LIMIT p_limit+1),
 visible AS(SELECT * FROM candidates ORDER BY id LIMIT p_limit)
 SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(public.app_document_family_evidence_summary(v::public.document_family_proposal_evidence,inventory)ORDER BY v.id)FROM visible v),'[]'::jsonb),
 'nextCursor',CASE WHEN(SELECT count(*) FROM candidates)>p_limit THEN(SELECT id::text FROM visible ORDER BY id DESC LIMIT 1)END)INTO page;
 RETURN page;
END $$;
REVOKE ALL ON FUNCTION public.app_list_document_family_evidence(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_list_document_family_evidence(uuid,uuid,uuid,integer,uuid) TO ocs_app;

CREATE FUNCTION public.app_list_document_family_reviews(p_agency_id uuid,p_document_id uuid,p_membership_id uuid,p_limit integer DEFAULT 25,p_after uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb; page jsonb;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR NOT public.app_lock_personal_claim_view_member(p_membership_id,'agency_admin') THEN RAISE EXCEPTION 'Family review authority unavailable' USING ERRCODE='42501';END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid family page' USING ERRCODE='22023';END IF;
 inventory:=public.app_document_family_retention_snapshot(p_agency_id,p_document_id,10000);IF inventory IS NULL THEN RETURN NULL;END IF;
 WITH candidates AS MATERIALIZED(SELECT r.id FROM public.document_family_review_requests r WHERE r.agency_id=p_agency_id AND r.document_id=p_document_id AND(p_after IS NULL OR r.id>p_after)ORDER BY r.id LIMIT p_limit+1),
 visible AS(SELECT * FROM candidates ORDER BY id LIMIT p_limit)
 SELECT jsonb_build_object('items',COALESCE((SELECT jsonb_agg(public.app_document_family_review_projection(p_agency_id,v.id,inventory)ORDER BY v.id)FROM visible v),'[]'::jsonb),
 'nextCursor',CASE WHEN(SELECT count(*)FROM candidates)>p_limit THEN(SELECT id::text FROM visible ORDER BY id DESC LIMIT 1)END)INTO page;
 RETURN page;
END $$;
REVOKE ALL ON FUNCTION public.app_list_document_family_reviews(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_list_document_family_reviews(uuid,uuid,uuid,integer,uuid) TO ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_family_review_http;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type IN('document.family_retention_evidence.listed','document.family_retention_evidence.viewed','document.family_review.listed','document.family_review.viewed','document.family_review.requested','document.family_review.decided')OR public.ocs_audit_type_before_family_review_http(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_family_review_http;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN('document.family_retention_evidence.listed','document.family_retention_evidence.viewed','document.family_review.listed','document.family_review.viewed','document.family_review.requested','document.family_review.decided')THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_family_review_http(p_event_type,p_changes)END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_family_review_http;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type IN('document.family_retention_evidence.listed','document.family_retention_evidence.viewed','document.family_review.listed','document.family_review.viewed','document.family_review.requested','document.family_review.decided')THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_family_review_http(p_event_type,p_changes)END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_family_review_http(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_family_review_http(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_family_review_http(text,jsonb) FROM PUBLIC;
CREATE FUNCTION public.audit_document_family_review_fact()RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid; event_type text; object_type text;
BEGIN
 IF TG_TABLE_NAME='document_family_review_requests' THEN actor:=NEW.requester_actor_id;event_type:='document.family_review.requested';object_type:='document_family_review_request';
 ELSE actor:=NEW.reviewer_actor_id;event_type:='document.family_review.decided';object_type:='document_family_review_decision';END IF;
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
 VALUES(gen_random_uuid(),NEW.agency_id,actor,event_type,object_type,NEW.id,'success','{}'::jsonb,NEW.id::text);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_document_family_review_fact() FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER document_family_review_request_audit AFTER INSERT ON document_family_review_requests FOR EACH ROW EXECUTE FUNCTION audit_document_family_review_fact();
CREATE TRIGGER document_family_review_decision_audit AFTER INSERT ON document_family_review_decisions FOR EACH ROW EXECUTE FUNCTION audit_document_family_review_fact();
COMMIT;
