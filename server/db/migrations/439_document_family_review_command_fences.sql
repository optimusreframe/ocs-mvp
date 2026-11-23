BEGIN;
CREATE TABLE document_family_review_cancellations (
 id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),actor_id uuid NOT NULL,membership_id uuid NOT NULL,
 command_kind text NOT NULL CHECK(command_kind IN('request','decide')),command_id uuid NOT NULL,
 document_id uuid NOT NULL,request_id uuid NOT NULL,evidence_id uuid NOT NULL,
 proposal_fingerprint text NOT NULL CHECK(proposal_fingerprint ~ '^[a-f0-9]{64}$'),result text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,command_kind,command_id),
 CHECK((command_kind='request' AND command_id=request_id AND result IS NULL) OR(command_kind='decide' AND result IS NOT NULL AND result IN('accepted_for_planning','rejected')))
);
ALTER TABLE document_family_review_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_family_review_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY document_family_review_cancellation_actor ON document_family_review_cancellations
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
REVOKE ALL ON document_family_review_cancellations FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER document_family_review_cancellation_immutable BEFORE UPDATE OR DELETE ON document_family_review_cancellations FOR EACH ROW EXECUTE FUNCTION guard_document_family_proposal_immutable();

CREATE FUNCTION public.app_lock_document_family_review_command(p_agency uuid,p_document uuid,p_request uuid,p_command uuid,p_member uuid,p_kind text,p_evidence uuid,p_fingerprint text,p_result text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid;evidence uuid;fingerprint text;requester uuid;
BEGIN
 IF p_agency IS NULL OR p_agency IS DISTINCT FROM public.app_current_agency() OR current_setting('transaction_isolation')<>'read committed' OR NOT public.app_lock_personal_claim_view_member(p_member,'agency_admin') THEN RAISE EXCEPTION 'Human review command authority unavailable' USING ERRCODE='42501';END IF;
 actor:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
 IF p_document IS NULL OR p_request IS NULL OR p_command IS NULL OR p_kind IS NULL OR p_kind NOT IN('request','decide') OR(p_kind='request' AND(p_command<>p_request OR p_evidence IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$' OR p_result IS NOT NULL)) OR(p_kind='decide' AND(p_result IS NULL OR p_result NOT IN('accepted_for_planning','rejected'))) THEN RAISE EXCEPTION 'Invalid human review command' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_review:'||actor::text||':'||p_kind||':'||p_command::text,0));
 -- Resolve spent identity conflicts before a missing substituted target can hide a conflicting replay.
 IF p_kind='request' AND EXISTS(SELECT 1 FROM public.document_family_review_requests r WHERE r.agency_id=p_agency AND r.id=p_command AND(r.document_id IS DISTINCT FROM p_document OR r.evidence_id IS DISTINCT FROM p_evidence OR r.proposal_fingerprint IS DISTINCT FROM p_fingerprint OR r.requester_actor_id IS DISTINCT FROM actor OR r.requester_membership_id IS DISTINCT FROM p_member)) THEN RAISE EXCEPTION 'Review command identity conflict' USING ERRCODE='23505';END IF;
 IF p_kind='decide' AND EXISTS(SELECT 1 FROM public.document_family_review_decisions d WHERE d.agency_id=p_agency AND d.id=p_command AND(d.request_id IS DISTINCT FROM p_request OR d.result IS DISTINCT FROM p_result OR d.reviewer_actor_id IS DISTINCT FROM actor OR d.reviewer_membership_id IS DISTINCT FROM p_member)) THEN RAISE EXCEPTION 'Review command identity conflict' USING ERRCODE='23505';END IF;
 IF EXISTS(SELECT 1 FROM public.document_family_review_cancellations f WHERE f.agency_id=p_agency AND f.actor_id=actor AND f.command_kind=p_kind AND f.command_id=p_command AND(f.membership_id IS DISTINCT FROM p_member OR f.document_id IS DISTINCT FROM p_document OR f.request_id IS DISTINCT FROM p_request OR (p_evidence IS NOT NULL AND f.evidence_id IS DISTINCT FROM p_evidence) OR(p_fingerprint IS NOT NULL AND f.proposal_fingerprint IS DISTINCT FROM p_fingerprint) OR f.result IS DISTINCT FROM p_result)) THEN RAISE EXCEPTION 'Review fence identity conflict' USING ERRCODE='23505';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':document_blob',0));
 PERFORM d.id FROM public.documents d WHERE d.agency_id=p_agency AND d.id=p_document FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF p_kind='request' THEN
  SELECT e.id,e.proposal->>'proposalFingerprint' INTO evidence,fingerprint FROM public.document_family_proposal_evidence e WHERE e.agency_id=p_agency AND e.document_id=p_document AND e.id=p_evidence;
  IF NOT FOUND THEN RETURN NULL;END IF;
  IF fingerprint<>p_fingerprint THEN RAISE EXCEPTION 'Proposal identity changed' USING ERRCODE='40001';END IF;
 ELSE
  SELECT r.evidence_id,r.proposal_fingerprint,r.requester_actor_id INTO evidence,fingerprint,requester FROM public.document_family_review_requests r WHERE r.agency_id=p_agency AND r.document_id=p_document AND r.id=p_request;
  IF NOT FOUND THEN RETURN NULL;END IF;
  IF requester=actor THEN RAISE EXCEPTION 'Independent human reviewer required' USING ERRCODE='P2216';END IF;
  IF(p_evidence IS NOT NULL AND p_evidence<>evidence) OR(p_fingerprint IS NOT NULL AND p_fingerprint<>fingerprint) THEN RAISE EXCEPTION 'Review evidence identity conflict' USING ERRCODE='23505';END IF;
  IF(p_evidence IS NOT NULL AND evidence<>p_evidence) OR(p_fingerprint IS NOT NULL AND fingerprint<>p_fingerprint) THEN RAISE EXCEPTION 'Review command identity conflict' USING ERRCODE='23505';END IF;
 END IF;
 RETURN jsonb_build_object('agencyId',p_agency,'actorId',actor,'membershipId',p_member,'documentId',p_document,'commandKind',p_kind,'commandId',p_command,'requestId',p_request,'evidenceId',evidence,'proposalFingerprint',fingerprint,'result',p_result);
END $$;
REVOKE ALL ON FUNCTION public.app_lock_document_family_review_command(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

CREATE FUNCTION public.app_document_family_review_command_outcome(c jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_review_requests%ROWTYPE;d public.document_family_review_decisions%ROWTYPE;f public.document_family_review_cancellations%ROWTYPE;fact uuid;state text:='unknown';stamp timestamptz;
BEGIN
 IF c IS NULL THEN RETURN NULL;END IF;
 IF c->>'commandKind'='request' THEN
  SELECT * INTO r FROM public.document_family_review_requests WHERE agency_id=(c->>'agencyId')::uuid AND id=(c->>'commandId')::uuid;
  IF FOUND THEN
   IF r.document_id<>(c->>'documentId')::uuid OR r.evidence_id<>(c->>'evidenceId')::uuid OR r.proposal_fingerprint<>c->>'proposalFingerprint' OR r.requester_actor_id<>(c->>'actorId')::uuid OR r.requester_membership_id<>(c->>'membershipId')::uuid THEN RAISE EXCEPTION 'Review command identity conflict' USING ERRCODE='23505';END IF;
   fact:=r.id;
  END IF;
 ELSE
  SELECT * INTO d FROM public.document_family_review_decisions WHERE agency_id=(c->>'agencyId')::uuid AND id=(c->>'commandId')::uuid;
  IF FOUND THEN
   IF d.request_id<>(c->>'requestId')::uuid OR d.reviewer_actor_id<>(c->>'actorId')::uuid OR d.reviewer_membership_id<>(c->>'membershipId')::uuid OR d.result<>c->>'result' THEN RAISE EXCEPTION 'Review command identity conflict' USING ERRCODE='23505';END IF;
   fact:=d.id;
  END IF;
 END IF;
 SELECT * INTO f FROM public.document_family_review_cancellations WHERE agency_id=(c->>'agencyId')::uuid AND actor_id=(c->>'actorId')::uuid AND command_kind=c->>'commandKind' AND command_id=(c->>'commandId')::uuid;
 IF FOUND THEN
  IF f.membership_id<>(c->>'membershipId')::uuid OR f.document_id<>(c->>'documentId')::uuid OR f.request_id<>(c->>'requestId')::uuid OR f.evidence_id<>(c->>'evidenceId')::uuid OR f.proposal_fingerprint<>c->>'proposalFingerprint' OR f.result IS DISTINCT FROM(c->>'result') THEN RAISE EXCEPTION 'Review command identity conflict' USING ERRCODE='23505';END IF;
  IF fact IS NOT NULL THEN RAISE EXCEPTION 'Inconsistent human command outcome' USING ERRCODE='55000';END IF;
  state:='cancelled';stamp:=f.created_at;
 ELSIF fact IS NOT NULL THEN state:='committed';END IF;
 RETURN(c-'actorId')||jsonb_build_object('kind','ocs-document-family-review-intent-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'retentionStartApproved',false,'state',state,'factId',fact,'cancelledAt',stamp);
END $$;
REVOKE ALL ON FUNCTION public.app_document_family_review_command_outcome(jsonb) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

ALTER FUNCTION public.app_request_document_family_review(uuid,uuid,uuid,uuid,uuid,text) RENAME TO request_document_family_review_unfenced_private;
REVOKE ALL ON FUNCTION public.request_document_family_review_unfenced_private(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_request_document_family_review(p_agency_id uuid,p_document_id uuid,p_evidence_id uuid,p_request_id uuid,p_membership_id uuid,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb;
BEGIN
 c:=public.app_lock_document_family_review_command(p_agency_id,p_document_id,p_request_id,p_request_id,p_membership_id,'request',p_evidence_id,p_fingerprint,NULL);
 IF c IS NULL THEN RETURN NULL;END IF;
 IF public.app_document_family_review_command_outcome(c)->>'state'='cancelled' THEN RAISE EXCEPTION 'Human review command was cancelled' USING ERRCODE='P2219';END IF;
 RETURN public.request_document_family_review_unfenced_private(p_agency_id,p_document_id,p_evidence_id,p_request_id,p_membership_id,p_fingerprint);
END $$;
REVOKE ALL ON FUNCTION public.app_request_document_family_review(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_request_document_family_review(uuid,uuid,uuid,uuid,uuid,text) TO ocs_app;
ALTER FUNCTION public.app_decide_document_family_review(uuid,uuid,uuid,uuid,uuid,text) RENAME TO decide_document_family_review_unfenced_private;
REVOKE ALL ON FUNCTION public.decide_document_family_review_unfenced_private(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_decide_document_family_review(p_agency_id uuid,p_document_id uuid,p_request_id uuid,p_decision_id uuid,p_membership_id uuid,p_result text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb;
BEGIN
 c:=public.app_lock_document_family_review_command(p_agency_id,p_document_id,p_request_id,p_decision_id,p_membership_id,'decide',NULL,NULL,p_result);
 IF c IS NULL THEN RETURN NULL;END IF;
 IF public.app_document_family_review_command_outcome(c)->>'state'='cancelled' THEN RAISE EXCEPTION 'Human review command was cancelled' USING ERRCODE='P2219';END IF;
 RETURN public.decide_document_family_review_unfenced_private(p_agency_id,p_document_id,p_request_id,p_decision_id,p_membership_id,p_result);
END $$;
REVOKE ALL ON FUNCTION public.app_decide_document_family_review(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_decide_document_family_review(uuid,uuid,uuid,uuid,uuid,text) TO ocs_app;

CREATE FUNCTION public.app_read_document_family_review_command(p_agency uuid,p_document uuid,p_request uuid,p_command uuid,p_member uuid,p_kind text,p_evidence uuid,p_fingerprint text,p_result text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN IF p_evidence IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid command evidence' USING ERRCODE='22023';END IF;RETURN public.app_document_family_review_command_outcome(public.app_lock_document_family_review_command(p_agency,p_document,p_request,p_command,p_member,p_kind,p_evidence,p_fingerprint,p_result));END $$;
CREATE FUNCTION public.app_cancel_document_family_review_command(p_agency uuid,p_document uuid,p_request uuid,p_command uuid,p_member uuid,p_kind text,p_evidence uuid,p_fingerprint text,p_result text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb;outcome jsonb;
BEGIN
 IF p_evidence IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid command evidence' USING ERRCODE='22023';END IF;
 c:=public.app_lock_document_family_review_command(p_agency,p_document,p_request,p_command,p_member,p_kind,p_evidence,p_fingerprint,p_result);
 outcome:=public.app_document_family_review_command_outcome(c);
 IF outcome IS NULL OR outcome->>'state'<>'unknown' THEN RETURN outcome;END IF;
 INSERT INTO public.document_family_review_cancellations(agency_id,actor_id,membership_id,command_kind,command_id,document_id,request_id,evidence_id,proposal_fingerprint,result)
 VALUES(p_agency,(c->>'actorId')::uuid,p_member,p_kind,p_command,p_document,p_request,(c->>'evidenceId')::uuid,c->>'proposalFingerprint',p_result) ON CONFLICT DO NOTHING;
 RETURN public.app_document_family_review_command_outcome(c);
END $$;
REVOKE ALL ON FUNCTION public.app_read_document_family_review_command(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text),public.app_cancel_document_family_review_command(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_review_command(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text),public.app_cancel_document_family_review_command(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text) TO ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_family_command_fence;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type='document.family_review.intent_cancelled' OR public.ocs_audit_type_before_family_command_fence(p_event_type) $$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_family_command_fence;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type='document.family_review.intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_family_command_fence(p_event_type,p_changes)END $$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_family_command_fence;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type='document.family_review.intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_family_command_fence(p_event_type,p_changes)END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_family_command_fence(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_family_command_fence(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_family_command_fence(text,jsonb) FROM PUBLIC;
CREATE FUNCTION public.audit_document_family_review_cancellation()RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,request_id,changes) VALUES(gen_random_uuid(),NEW.agency_id,NEW.actor_id,'document.family_review.intent_cancelled','document_family_review_command',NEW.command_id,'success',NEW.command_id::text,'{}'::jsonb);RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_document_family_review_cancellation() FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER document_family_review_cancelled_audit AFTER INSERT ON document_family_review_cancellations FOR EACH ROW EXECUTE FUNCTION audit_document_family_review_cancellation();
COMMENT ON TABLE document_family_review_cancellations IS 'Immutable actor-scoped spent human command identities, not retraction of committed facts or authority for effects. No independent TTL; opaque target refs intentionally survive future disposition.';
COMMIT;
