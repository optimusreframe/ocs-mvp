BEGIN;
CREATE TABLE public.document_family_consent_requests(
 agency_id uuid NOT NULL REFERENCES agencies(id),id uuid NOT NULL,document_id uuid NOT NULL,plan_id uuid NOT NULL,
 terminal_fact_id uuid NOT NULL,blob_approval_id uuid NOT NULL,metadata_approval_id uuid NOT NULL,
 terms jsonb NOT NULL CHECK(jsonb_typeof(terms)='object' AND pg_column_size(terms)<=65536),
 terms_fingerprint text NOT NULL CHECK(terms_fingerprint ~ '^[a-f0-9]{64}$' AND terms->>'termsFingerprint'=terms_fingerprint),
 requester_actor_id uuid NOT NULL REFERENCES auth_principals(id) ON DELETE RESTRICT,requester_membership_id uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(agency_id,id),
 CONSTRAINT family_consent_request_document_fk FOREIGN KEY(agency_id,document_id)REFERENCES documents(agency_id,id)ON DELETE RESTRICT,
 CONSTRAINT family_consent_request_plan_fk FOREIGN KEY(agency_id,plan_id)REFERENCES document_family_disposition_plans(agency_id,id)ON DELETE RESTRICT,
 CONSTRAINT family_consent_request_terminal_fk FOREIGN KEY(agency_id,terminal_fact_id)REFERENCES document_archive_observations(agency_id,id)ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,blob_approval_id)REFERENCES agency_retention_policy_approvals(agency_id,id)ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,metadata_approval_id)REFERENCES agency_retention_policy_approvals(agency_id,id)ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,requester_membership_id)REFERENCES memberships(agency_id,id)ON DELETE RESTRICT
);
CREATE TABLE public.document_family_consent_decisions(
 agency_id uuid NOT NULL REFERENCES agencies(id),id uuid NOT NULL,request_id uuid NOT NULL,
 reviewer_actor_id uuid NOT NULL REFERENCES auth_principals(id)ON DELETE RESTRICT,reviewer_membership_id uuid NOT NULL,
 result text NOT NULL CHECK(result IN('approve','reject')),decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),UNIQUE(agency_id,request_id),
 CONSTRAINT family_consent_decision_request_fk FOREIGN KEY(agency_id,request_id)REFERENCES document_family_consent_requests(agency_id,id)ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,reviewer_membership_id)REFERENCES memberships(agency_id,id)ON DELETE RESTRICT
);
CREATE TABLE public.document_family_consent_revocations(
 agency_id uuid NOT NULL REFERENCES agencies(id),id uuid NOT NULL,request_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth_principals(id)ON DELETE RESTRICT,membership_id uuid NOT NULL,
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(agency_id,id),UNIQUE(agency_id,request_id),
 CONSTRAINT family_consent_revocation_request_fk FOREIGN KEY(agency_id,request_id)REFERENCES document_family_consent_requests(agency_id,id)ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,membership_id)REFERENCES memberships(agency_id,id)ON DELETE RESTRICT
);
CREATE INDEX family_consent_request_document_idx ON document_family_consent_requests(agency_id,document_id,id);
CREATE INDEX family_consent_request_plan_idx ON document_family_consent_requests(agency_id,plan_id);
CREATE INDEX family_consent_request_terminal_idx ON document_family_consent_requests(agency_id,terminal_fact_id);
CREATE INDEX family_consent_request_blob_idx ON document_family_consent_requests(agency_id,blob_approval_id);
CREATE INDEX family_consent_request_metadata_idx ON document_family_consent_requests(agency_id,metadata_approval_id);
CREATE INDEX family_consent_request_member_idx ON document_family_consent_requests(agency_id,requester_membership_id);
CREATE INDEX family_consent_decision_member_idx ON document_family_consent_decisions(agency_id,reviewer_membership_id);
CREATE INDEX family_consent_revocation_member_idx ON document_family_consent_revocations(agency_id,membership_id);

ALTER TABLE public.document_family_consent_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_family_consent_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.document_family_consent_requests USING(agency_id=app_current_agency())WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.document_family_consent_requests FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.document_family_consent_requests FOR EACH ROW EXECUTE FUNCTION public.guard_document_family_proposal_immutable();

ALTER TABLE public.document_family_consent_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_family_consent_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.document_family_consent_decisions USING(agency_id=app_current_agency())WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.document_family_consent_decisions FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.document_family_consent_decisions FOR EACH ROW EXECUTE FUNCTION public.guard_document_family_proposal_immutable();

ALTER TABLE public.document_family_consent_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_family_consent_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.document_family_consent_revocations USING(agency_id=app_current_agency())WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON public.document_family_consent_revocations FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.document_family_consent_revocations FOR EACH ROW EXECUTE FUNCTION public.guard_document_family_proposal_immutable();

CREATE FUNCTION public.app_document_family_disposition_snapshot(p_agency uuid,p_document uuid,p_evidence uuid,p_review uuid,i jsonb)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.document_family_proposal_evidence%ROWTYPE;r jsonb;d jsonb;
BEGIN
 IF i IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO e FROM public.document_family_proposal_evidence WHERE agency_id=p_agency AND document_id=p_document AND id=p_evidence;
 IF NOT FOUND THEN RETURN NULL;END IF;
 r:=public.app_document_family_review_projection(p_agency,p_review,i);
 IF r IS NULL OR r->>'documentId'<>p_document::text OR r->>'evidenceId'<>p_evidence::text OR r->>'proposalFingerprint' IS DISTINCT FROM e.proposal->>'proposalFingerprint' THEN RETURN NULL;END IF;
 PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
 WHERE m.agency_id=p_agency AND m.id=(r->>'requesterMembershipId')::uuid AND m.user_id=(r->>'requesterActorId')::uuid AND m.status='active' AND m.role='agency_admin' FOR SHARE OF m,p,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Family requester unavailable' USING ERRCODE='42501';END IF;
 d:=r->'decision';
 IF d<>'null'::jsonb THEN
  IF d->>'reviewerActorId'=r->>'requesterActorId' OR d->>'reviewerMembershipId'=r->>'requesterMembershipId' THEN RAISE EXCEPTION 'Family review is not independent' USING ERRCODE='42501';END IF;
  PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
  WHERE m.agency_id=p_agency AND m.id=(d->>'reviewerMembershipId')::uuid AND m.user_id=(d->>'reviewerActorId')::uuid AND m.status='active' AND m.role='agency_admin' FOR SHARE OF m,p,a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Family reviewer unavailable' USING ERRCODE='42501';END IF;
 END IF;
 RETURN jsonb_build_object('agencyId',p_agency,'documentId',p_document,
  'inventory',jsonb_build_object('kind','ocs-document-family-retention-inventory-v1','private',true,'executionAllowed',false,'fingerprint',public.app_family_plan_fingerprint(i),'inventory',i),
  'evidence',jsonb_build_object('kind','ocs-document-family-proposal-evidence-v1','private',true,'executionAllowed',false,'id',e.id,'documentId',e.document_id,'recordedActorId',e.recorded_actor_id,'recordedAt',e.recorded_at,'inventoryCurrent',e.proposal->'inventory'=i,'proposal',e.proposal),
  'review',r,'dependencies',public.app_document_family_disposition_catalog());
END $$;
REVOKE ALL ON FUNCTION public.app_document_family_disposition_snapshot(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE OR REPLACE FUNCTION public.app_document_family_disposition_context(p_agency uuid,p_document uuid,p_evidence uuid,p_review uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i jsonb;
BEGIN
 i:=public.app_read_document_family_retention_inventory(p_agency,p_document,10000);
 IF current_setting('ocs.actor_id',true)IS DISTINCT FROM '00000000-0000-4000-8000-000000000019' THEN RAISE EXCEPTION 'Family plan worker unavailable' USING ERRCODE='42501';END IF;
 RETURN public.app_document_family_disposition_snapshot(p_agency,p_document,p_evidence,p_review,i);
END $$;
CREATE FUNCTION public.app_family_consent_admit(p_agency uuid,p_member uuid)RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_agency IS NULL OR p_agency IS DISTINCT FROM public.app_current_agency() OR current_setting('transaction_isolation')<>'read committed' OR NOT public.app_lock_personal_claim_view_member(p_member,'agency_admin') THEN RAISE EXCEPTION 'Family consent Admin unavailable' USING ERRCODE='42501';END IF;
END $$;
CREATE FUNCTION public.app_family_consent_terms(p_agency uuid,p_document uuid,p_plan uuid,p_terminal uuid,p_blob uuid,p_metadata uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_disposition_plans%ROWTYPE;c jsonb;p jsonb;i jsonb;f jsonb;v jsonb;b record;m record;start_at timestamptz;fmt text:='YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
BEGIN
 IF p_agency IS NULL OR p_agency IS DISTINCT FROM public.app_current_agency() OR p_document IS NULL OR p_plan IS NULL OR p_terminal IS NULL OR p_blob IS NULL OR p_metadata IS NULL THEN RAISE EXCEPTION 'Invalid family terms' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':document_blob',0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':document_metadata',0));
 PERFORM id FROM public.agency_retention_policy_drafts WHERE agency_id=p_agency AND data_class IN('document_blob','document_metadata') ORDER BY id FOR SHARE;
 SELECT a.* INTO b FROM public.agency_retention_policy_approvals a JOIN public.agency_retention_policy_drafts d ON d.agency_id=a.agency_id AND d.id=a.draft_id AND d.data_class=a.data_class AND d.version=a.policy_version AND d.retention_days=a.retention_days AND d.legal_basis=a.legal_basis WHERE a.agency_id=p_agency AND a.id=p_blob AND a.data_class='document_blob';
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT a.* INTO m FROM public.agency_retention_policy_approvals a JOIN public.agency_retention_policy_drafts d ON d.agency_id=a.agency_id AND d.id=a.draft_id AND d.data_class=a.data_class AND d.version=a.policy_version AND d.retention_days=a.retention_days AND d.legal_basis=a.legal_basis WHERE a.agency_id=p_agency AND a.id=p_metadata AND a.data_class='document_metadata';
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND document_id=p_document AND id=p_plan;
 IF NOT FOUND THEN RETURN NULL;END IF;
 i:=public.app_document_family_retention_snapshot(p_agency,p_document,10000);
 c:=public.app_document_family_disposition_snapshot(p_agency,p_document,(r.plan->>'evidenceId')::uuid,(r.plan->>'reviewId')::uuid,i);
 IF c IS NULL THEN RETURN NULL;END IF;
 p:=public.app_build_document_family_disposition_plan(c);
 IF p IS DISTINCT FROM r.plan OR p->>'planningStatus'<>'eligible_for_review' THEN RETURN NULL;END IF;
 f:=i->'archiveEvidence'->'latestFact';
 IF i->'archiveEvidence'->>'state' IS DISTINCT FROM 'transition_observed' OR f->>'id' IS DISTINCT FROM p_terminal::text OR f->>'kind' IS DISTINCT FROM 'archive_entered' OR f->>'origin' IS DISTINCT FROM 'write_observation' OR i->'archiveEvidence'->>'archiveTransitionObservedAt' IS DISTINCT FROM f->>'observedAt' OR (f->>'documentRevision')::integer>(i->>'documentVersion')::integer OR EXISTS(SELECT 1 FROM jsonb_array_elements(i->'observations')o WHERE(o->>'documentRevision')::integer>(f->>'documentRevision')::integer) THEN RETURN NULL;END IF;
 IF i->'policy'->>'approvalId' IS DISTINCT FROM p_blob::text THEN RETURN NULL;END IF;
 start_at:=(f->>'observedAt')::timestamptz;
 IF r.recorded_at<start_at OR extract(year FROM start_at) NOT BETWEEN 1 AND 9999 OR extract(year FROM(start_at AT TIME ZONE 'UTC')+greatest(b.retention_days,m.retention_days)*interval '24 hours')>9999 THEN RETURN NULL;END IF;
 v:=jsonb_build_object('kind','ocs-document-family-authorization-terms-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'durableAuthorization',false,'retentionStartApproved',false,'metadataErasureAllowed',false,
 'agencyId',p_agency,'documentId',p_document,'planId',p_plan,'planFingerprint',p->'planFingerprint','inventoryFingerprint',p->'inventoryFingerprint','catalogFingerprint',p->'catalogFingerprint',
 'terminal',jsonb_build_object('kind','archive_transition','factId',p_terminal,'ordinal',f->'ordinal','documentRevision',f->'documentRevision','observedAt',to_char(start_at AT TIME ZONE 'UTC',fmt)),
 'policies',jsonb_build_object('blob',jsonb_build_object('draftId',b.draft_id,'approvalId',b.id,'policyVersion',b.policy_version,'retentionDays',b.retention_days),'metadata',jsonb_build_object('draftId',m.draft_id,'approvalId',m.id,'policyVersion',m.policy_version,'retentionDays',m.retention_days)),
 'disposition','preserve_existing_lineage','retentionClock','unverified','retentionStartCandidateAt',to_char(start_at AT TIME ZONE 'UTC',fmt),'blobEligibleCandidateAt',to_char((start_at AT TIME ZONE 'UTC')+b.retention_days*interval '24 hours',fmt),'metadataReviewCandidateAt',to_char((start_at AT TIME ZONE 'UTC')+m.retention_days*interval '24 hours',fmt),
 'requirements',jsonb_build_array('durable_human_authorization','current_source_revalidation','trusted_clock','physical_reinspection','runtime_lease_and_effect_receipts'));
 RETURN v||jsonb_build_object('termsFingerprint',public.app_family_plan_fingerprint(v));
END $$;
CREATE FUNCTION public.app_family_consent_projection(p_agency uuid,p_request uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_consent_requests%ROWTYPE;d public.document_family_consent_decisions%ROWTYPE;v public.document_family_consent_revocations%ROWTYPE;t jsonb;tc boolean:=false;pc boolean:=false;checked boolean:=false;historical boolean;state text;fmt text:='YYYY-MM-DD"T"HH24:MI:SS.US"Z"';
BEGIN
 SELECT * INTO r FROM public.document_family_consent_requests WHERE agency_id=p_agency AND id=p_request;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO d FROM public.document_family_consent_decisions WHERE agency_id=p_agency AND request_id=p_request;
 SELECT * INTO v FROM public.document_family_consent_revocations WHERE agency_id=p_agency AND request_id=p_request;
 historical:=COALESCE(d.result='approve',false);state:=CASE WHEN v.id IS NOT NULL THEN 'revoked' WHEN d.result='approve' THEN 'approved' WHEN d.result='reject' THEN 'rejected' ELSE 'requested' END;
 IF state IN('requested','approved') THEN
  checked:=true;
  BEGIN
   t:=public.app_family_consent_terms(p_agency,r.document_id,r.plan_id,r.terminal_fact_id,r.blob_approval_id,r.metadata_approval_id);tc:=COALESCE(t=r.terms,false);
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '40001' OR SQLSTATE '55000' OR SQLSTATE '22023' THEN tc:=false;END;
  PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
  WHERE m.agency_id=p_agency AND m.id=r.requester_membership_id AND m.user_id=r.requester_actor_id AND m.status='active' AND m.role='agency_admin' FOR SHARE OF m,p,a;
  pc:=FOUND;
  IF d.id IS NOT NULL THEN
   PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
   WHERE m.agency_id=p_agency AND m.id=d.reviewer_membership_id AND m.user_id=d.reviewer_actor_id AND m.status='active' AND m.role='agency_admin' FOR SHARE OF m,p,a;
   pc:=pc AND FOUND;
  END IF;
 END IF;
 RETURN jsonb_build_object('kind','ocs-document-family-consent-record-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'durableAuthorization',historical,'retentionStartApproved',historical,'metadataErasureAllowed',false,'retentionClock','unverified',
 'id',r.id,'agencyId',r.agency_id,'documentId',r.document_id,'terms',r.terms,'requesterActorId',r.requester_actor_id,'requesterMembershipId',r.requester_membership_id,'requestedAt',to_char(r.requested_at AT TIME ZONE 'UTC',fmt),
 'decision',CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object('id',d.id,'reviewerActorId',d.reviewer_actor_id,'reviewerMembershipId',d.reviewer_membership_id,'result',d.result,'decidedAt',to_char(d.decided_at AT TIME ZONE 'UTC',fmt))END,
 'revocation',CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('id',v.id,'actorId',v.actor_id,'membershipId',v.membership_id,'revokedAt',to_char(v.revoked_at AT TIME ZONE 'UTC',fmt))END,
 'state',state,'currentness',CASE WHEN checked THEN 'observed' ELSE 'not_revalidated' END,'termsCurrent',tc,'participantsCurrent',pc,'authorizationCurrent',state='approved' AND tc AND pc);
END $$;
CREATE FUNCTION public.app_preview_document_family_consent(p_agency uuid,p_document uuid,p_plan uuid,p_terminal uuid,p_blob uuid,p_metadata uuid,p_member uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN PERFORM public.app_family_consent_admit(p_agency,p_member);RETURN public.app_family_consent_terms(p_agency,p_document,p_plan,p_terminal,p_blob,p_metadata);END $$;
CREATE FUNCTION public.app_request_document_family_consent(p_agency uuid,p_document uuid,p_plan uuid,p_terminal uuid,p_blob uuid,p_metadata uuid,p_id uuid,p_member uuid,p_fingerprint text)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_consent_requests%ROWTYPE;t jsonb;actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_id IS NULL OR p_fingerprint IS NULL OR p_fingerprint!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid consent identity' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_consent:'||p_id::text,0));
 SELECT * INTO r FROM public.document_family_consent_requests WHERE agency_id=p_agency AND id=p_id;
 IF FOUND THEN
  IF r.document_id IS DISTINCT FROM p_document OR r.plan_id IS DISTINCT FROM p_plan OR r.terminal_fact_id IS DISTINCT FROM p_terminal OR r.blob_approval_id IS DISTINCT FROM p_blob OR r.metadata_approval_id IS DISTINCT FROM p_metadata OR r.terms_fingerprint<>p_fingerprint OR r.requester_actor_id<>actor OR r.requester_membership_id<>p_member THEN RAISE EXCEPTION 'Consent identity conflict' USING ERRCODE='23505';END IF;
  RETURN public.app_family_consent_projection(p_agency,p_id);
 END IF;
 t:=public.app_family_consent_terms(p_agency,p_document,p_plan,p_terminal,p_blob,p_metadata);
 IF t IS NULL OR t->>'termsFingerprint'<>p_fingerprint THEN RAISE EXCEPTION 'Consent terms changed' USING ERRCODE='40001';END IF;
 IF clock_timestamp()<(t->>'retentionStartCandidateAt')::timestamptz OR clock_timestamp()<(SELECT recorded_at FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND id=p_plan) THEN RAISE EXCEPTION 'Consent clock unavailable' USING ERRCODE='40001';END IF;
 INSERT INTO public.document_family_consent_requests(agency_id,id,document_id,plan_id,terminal_fact_id,blob_approval_id,metadata_approval_id,terms,terms_fingerprint,requester_actor_id,requester_membership_id)VALUES(p_agency,p_id,p_document,p_plan,p_terminal,p_blob,p_metadata,t,p_fingerprint,actor,p_member);
 RETURN public.app_family_consent_projection(p_agency,p_id);
END $$;
CREATE FUNCTION public.app_decide_document_family_consent(p_agency uuid,p_document uuid,p_request uuid,p_id uuid,p_member uuid,p_result text)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_consent_requests%ROWTYPE;d public.document_family_consent_decisions%ROWTYPE;actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;t jsonb;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_request IS NULL OR p_id IS NULL OR p_result IS NULL OR p_result NOT IN('approve','reject') THEN RAISE EXCEPTION 'Invalid consent decision' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_consent:'||p_request::text,0));
 SELECT * INTO r FROM public.document_family_consent_requests WHERE agency_id=p_agency AND document_id=p_document AND id=p_request;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO d FROM public.document_family_consent_decisions WHERE agency_id=p_agency AND request_id=p_request;
 IF FOUND THEN
  IF d.id<>p_id OR d.reviewer_actor_id<>actor OR d.reviewer_membership_id<>p_member OR d.result<>p_result THEN RAISE EXCEPTION 'Consent decision conflict' USING ERRCODE='23505';END IF;
  RETURN public.app_family_consent_projection(p_agency,p_request);
 END IF;
 IF EXISTS(SELECT 1 FROM public.document_family_consent_revocations WHERE agency_id=p_agency AND request_id=p_request)THEN RAISE EXCEPTION 'Consent revoked' USING ERRCODE='55000';END IF;
 IF actor=r.requester_actor_id OR p_member=r.requester_membership_id THEN RAISE EXCEPTION 'Consent requires independent Admin' USING ERRCODE='P2227';END IF;
 IF p_result='approve' THEN
  t:=public.app_family_consent_terms(p_agency,p_document,r.plan_id,r.terminal_fact_id,r.blob_approval_id,r.metadata_approval_id);
  IF t IS NULL OR t IS DISTINCT FROM r.terms THEN RAISE EXCEPTION 'Consent terms changed' USING ERRCODE='40001';END IF;
  PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
  WHERE m.agency_id=p_agency AND m.id=r.requester_membership_id AND m.user_id=r.requester_actor_id AND m.role='agency_admin' AND m.status='active' FOR SHARE OF m,p,a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Consent requester unavailable' USING ERRCODE='40001';END IF;
 END IF;
 IF clock_timestamp()<r.requested_at THEN RAISE EXCEPTION 'Consent clock unavailable' USING ERRCODE='40001';END IF;
 INSERT INTO public.document_family_consent_decisions(agency_id,id,request_id,reviewer_actor_id,reviewer_membership_id,result)VALUES(p_agency,p_id,p_request,actor,p_member,p_result);
 RETURN public.app_family_consent_projection(p_agency,p_request);
END $$;
CREATE FUNCTION public.app_revoke_document_family_consent(p_agency uuid,p_document uuid,p_request uuid,p_id uuid,p_member uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.document_family_consent_requests%ROWTYPE;v public.document_family_consent_revocations%ROWTYPE;actor uuid:=nullif(current_setting('ocs.actor_id',true),'')::uuid;at timestamptz;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_id IS NULL OR p_request IS NULL THEN RAISE EXCEPTION 'Invalid consent revocation' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_consent:'||p_request::text,0));
 SELECT * INTO r FROM public.document_family_consent_requests WHERE agency_id=p_agency AND document_id=p_document AND id=p_request;IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO v FROM public.document_family_consent_revocations WHERE agency_id=p_agency AND request_id=p_request;
 IF FOUND THEN
  IF v.id<>p_id OR v.actor_id<>actor OR v.membership_id<>p_member THEN RAISE EXCEPTION 'Consent revocation conflict' USING ERRCODE='23505';END IF;
 ELSE
  SELECT greatest(r.requested_at,COALESCE(max(decided_at),r.requested_at))INTO at FROM public.document_family_consent_decisions WHERE agency_id=p_agency AND request_id=p_request;
  IF clock_timestamp()<at THEN RAISE EXCEPTION 'Consent clock unavailable' USING ERRCODE='40001';END IF;
  INSERT INTO public.document_family_consent_revocations(agency_id,id,request_id,actor_id,membership_id)VALUES(p_agency,p_id,p_request,actor,p_member);
 END IF;
 RETURN public.app_family_consent_projection(p_agency,p_request);
END $$;
CREATE FUNCTION public.app_read_document_family_consent(p_agency uuid,p_document uuid,p_request uuid,p_member uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_request IS NULL OR p_document IS NULL THEN RAISE EXCEPTION 'Invalid consent read' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_consent:'||p_request::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.document_family_consent_requests WHERE agency_id=p_agency AND document_id=p_document AND id=p_request)THEN RETURN NULL;END IF;
 RETURN public.app_family_consent_projection(p_agency,p_request);
END $$;

REVOKE ALL ON FUNCTION public.app_family_consent_admit(uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

REVOKE ALL ON FUNCTION public.app_family_consent_terms(uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

REVOKE ALL ON FUNCTION public.app_family_consent_projection(uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

REVOKE ALL ON FUNCTION public.app_preview_document_family_consent(uuid,uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_preview_document_family_consent(uuid,uuid,uuid,uuid,uuid,uuid,uuid) TO ocs_app;

REVOKE ALL ON FUNCTION public.app_request_document_family_consent(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_request_document_family_consent(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text) TO ocs_app;

REVOKE ALL ON FUNCTION public.app_decide_document_family_consent(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_decide_document_family_consent(uuid,uuid,uuid,uuid,uuid,text) TO ocs_app;

REVOKE ALL ON FUNCTION public.app_revoke_document_family_consent(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_revoke_document_family_consent(uuid,uuid,uuid,uuid,uuid) TO ocs_app;

REVOKE ALL ON FUNCTION public.app_read_document_family_consent(uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_consent(uuid,uuid,uuid,uuid) TO ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)RENAME TO ocs_audit_type_before_family_consent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type IN('document.family_consent.requested','document.family_consent.decided','document.family_consent.revoked') OR public.ocs_audit_type_before_family_consent(p_event_type) $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_family_consent(text)FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)RENAME TO ocs_audit_shape_before_family_consent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type IN('document.family_consent.requested','document.family_consent.decided','document.family_consent.revoked')THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_family_consent(p_event_type,p_changes)END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_family_consent(text,jsonb)FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)RENAME TO ocs_audit_changes_before_family_consent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type IN('document.family_consent.requested','document.family_consent.decided','document.family_consent.revoked')THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_family_consent(p_event_type,p_changes)END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_family_consent(text,jsonb)FROM PUBLIC;
CREATE FUNCTION public.audit_document_family_consent()RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid;event text;
BEGIN
 IF TG_TABLE_NAME='document_family_consent_requests' THEN actor:=NEW.requester_actor_id;event:='document.family_consent.requested';
 ELSIF TG_TABLE_NAME='document_family_consent_decisions' THEN actor:=NEW.reviewer_actor_id;event:='document.family_consent.decided';
 ELSE actor:=NEW.actor_id;event:='document.family_consent.revoked';END IF;
 INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)VALUES(gen_random_uuid(),NEW.agency_id,actor,event,TG_TABLE_NAME,NEW.id,'success','{}'::jsonb,gen_random_uuid());RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_document_family_consent()FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER audit_fact AFTER INSERT ON public.document_family_consent_requests FOR EACH ROW EXECUTE FUNCTION public.audit_document_family_consent();
CREATE TRIGGER audit_fact AFTER INSERT ON public.document_family_consent_decisions FOR EACH ROW EXECUTE FUNCTION public.audit_document_family_consent();
CREATE TRIGGER audit_fact AFTER INSERT ON public.document_family_consent_revocations FOR EACH ROW EXECUTE FUNCTION public.audit_document_family_consent();

CREATE OR REPLACE FUNCTION public.app_document_family_disposition_reviewed_catalog()RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$ SELECT '{"foreignKeys":[{"columns":["agency_id","reservation_id"],"deferrable":false,"foreignKey":"agency_ai_usage_events_agency_id_reservation_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"agency_ai_usage_reservations","parentColumns":["agency_id","id"],"table":"agency_ai_usage_events","validated":true},{"columns":["agency_id","reservation_id"],"deferrable":false,"foreignKey":"agency_ai_usage_reconciliation_re_agency_id_reservation_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"agency_ai_usage_reservations","parentColumns":["agency_id","id"],"table":"agency_ai_usage_reconciliation_reviews","validated":true},{"columns":["agency_id","policy_extraction_job_id"],"deferrable":false,"foreignKey":"agency_ai_usage_policy_job_fk","initiallyDeferred":false,"onDelete":"a","parent":"policy_extraction_jobs","parentColumns":["agency_id","id"],"table":"agency_ai_usage_reservations","validated":true},{"columns":["agency_id","scheduled_action_id"],"deferrable":false,"foreignKey":"agency_automation_scheduled_a_agency_id_scheduled_action_i_fkey","initiallyDeferred":false,"onDelete":"r","parent":"agency_automation_scheduled_actions","parentColumns":["agency_id","id"],"table":"agency_automation_scheduled_action_events","validated":true},{"columns":["agency_id","approval_id"],"deferrable":false,"foreignKey":"agency_automation_scheduled_actions_agency_id_approval_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"approval_requests","parentColumns":["agency_id","id"],"table":"agency_automation_scheduled_actions","validated":true},{"columns":["agency_id","replaces_approval_id"],"deferrable":false,"foreignKey":"approval_replacement_fk","initiallyDeferred":false,"onDelete":"a","parent":"approval_requests","parentColumns":["agency_id","id"],"table":"approval_requests","validated":true},{"columns":["agency_id","claim_id","applied_document_id"],"deferrable":false,"foreignKey":"approval_requests_applied_document_scope_fk","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","claim_id","id"],"table":"approval_requests","validated":true},{"columns":["agency_id","document_id","claim_id"],"deferrable":false,"foreignKey":"claim_document_extraction_dra_agency_id_document_id_claim__fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id","claim_id"],"table":"claim_document_extraction_drafts","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_archive_observations_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"documents","parentColumns":["agency_id","id"],"table":"document_archive_observations","validated":true},{"columns":["agency_id","intent_id"],"deferrable":false,"foreignKey":"document_blob_deletion_intent_events_agency_id_intent_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"document_blob_deletion_intents","parentColumns":["agency_id","id"],"table":"document_blob_deletion_intent_events","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_blob_deletion_intents_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_blob_deletion_intents","validated":true},{"columns":["agency_id","request_id"],"deferrable":false,"foreignKey":"family_consent_decision_request_fk","initiallyDeferred":false,"onDelete":"r","parent":"document_family_consent_requests","parentColumns":["agency_id","id"],"table":"document_family_consent_decisions","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"family_consent_request_document_fk","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_family_consent_requests","validated":true},{"columns":["agency_id","plan_id"],"deferrable":false,"foreignKey":"family_consent_request_plan_fk","initiallyDeferred":false,"onDelete":"r","parent":"document_family_disposition_plans","parentColumns":["agency_id","id"],"table":"document_family_consent_requests","validated":true},{"columns":["agency_id","terminal_fact_id"],"deferrable":false,"foreignKey":"family_consent_request_terminal_fk","initiallyDeferred":false,"onDelete":"r","parent":"document_archive_observations","parentColumns":["agency_id","id"],"table":"document_family_consent_requests","validated":true},{"columns":["agency_id","request_id"],"deferrable":false,"foreignKey":"family_consent_revocation_request_fk","initiallyDeferred":false,"onDelete":"r","parent":"document_family_consent_requests","parentColumns":["agency_id","id"],"table":"document_family_consent_revocations","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"family_disposition_document_fk","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_family_disposition_plans","validated":true},{"columns":["agency_id","evidence_id"],"deferrable":false,"foreignKey":"family_disposition_evidence_fk","initiallyDeferred":false,"onDelete":"r","parent":"document_family_proposal_evidence","parentColumns":["agency_id","id"],"table":"document_family_disposition_plans","validated":true},{"columns":["agency_id","review_id"],"deferrable":false,"foreignKey":"family_disposition_review_fk","initiallyDeferred":false,"onDelete":"r","parent":"document_family_review_requests","parentColumns":["agency_id","id"],"table":"document_family_disposition_plans","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_family_proposal_evidence_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_family_proposal_evidence","validated":true},{"columns":["agency_id","request_id"],"deferrable":false,"foreignKey":"document_family_review_decisions_agency_id_request_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"document_family_review_requests","parentColumns":["agency_id","id"],"table":"document_family_review_decisions","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_family_review_requests_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_family_review_requests","validated":true},{"columns":["agency_id","evidence_id"],"deferrable":false,"foreignKey":"document_family_review_requests_agency_id_evidence_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"document_family_proposal_evidence","parentColumns":["agency_id","id"],"table":"document_family_review_requests","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_template_artifact_sources_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id"],"table":"document_template_artifact_sources","validated":true},{"columns":["agency_id","artifact_id"],"deferrable":false,"foreignKey":"document_version_scan_results_agency_id_artifact_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"document_versions","parentColumns":["agency_id","id"],"table":"document_version_scan_results","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_version_scan_results_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"documents","parentColumns":["agency_id","id"],"table":"document_version_scan_results","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_versions_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"documents","parentColumns":["agency_id","id"],"table":"document_versions","validated":true},{"columns":["agency_id","document_id","client_id"],"deferrable":false,"foreignKey":"policy_extraction_drafts_agency_id_document_id_client_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id","client_id"],"table":"policy_extraction_drafts","validated":true},{"columns":["agency_id","document_id","client_id"],"deferrable":false,"foreignKey":"policy_extraction_jobs_agency_id_document_id_client_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id","client_id"],"table":"policy_extraction_jobs","validated":true},{"columns":["agency_id","draft_id"],"deferrable":false,"foreignKey":"policy_extraction_jobs_agency_id_draft_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"policy_extraction_drafts","parentColumns":["agency_id","id"],"table":"policy_extraction_jobs","validated":true},{"columns":["agency_id","approval_id"],"deferrable":false,"foreignKey":"signature_packets_agency_id_approval_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"approval_requests","parentColumns":["agency_id","id"],"table":"signature_packets","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"signature_packets_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"signature_packets","validated":true}],"kind":"ocs-document-family-disposition-catalog-v1","logicalColumns":[{"column":"document_id","table":"claim_document_metadata_creation_receipts","type":"uuid"},{"column":"document_id","table":"claim_template_artifact_receipts","type":"uuid"},{"column":"document_id","table":"document_family_review_cancellations","type":"uuid"},{"column":"document_id","table":"document_version_creation_cancellations","type":"uuid"},{"column":"artifact_id","table":"document_version_receive_receipts","type":"uuid"},{"column":"document_id","table":"document_version_receive_receipts","type":"uuid"},{"column":"document_id","table":"policy_extraction_creation_cancellations","type":"uuid"},{"column":"document_id","table":"policy_extraction_creation_receipts","type":"uuid"},{"column":"document_id","table":"policy_extraction_write_intents","type":"uuid"},{"column":"document_id","table":"policy_source_upload_receipts","type":"uuid"}]}'::jsonb $$;
COMMENT ON TABLE public.document_family_consent_requests IS 'Immutable exact human consent terms, inherited parent metadata/blob lifecycle. No independent TTL, purge or physical effect authorization.';
COMMIT;
