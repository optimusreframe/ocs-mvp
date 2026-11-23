BEGIN;
-- Private shared construction; admissions stay separate for technical worker and human Admin.
CREATE FUNCTION public.app_document_family_retention_snapshot(p_agency_id uuid,p_document_id uuid,p_limit integer DEFAULT 1000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE parent record; observation_count integer; observations jsonb; objects jsonb;
 inventory jsonb;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR p_document_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 OR current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Invalid private family snapshot context' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.agencies a WHERE a.id=p_agency_id AND a.status='active') THEN RETURN NULL; END IF;
 -- Same tenant/class lock as the restricted storage guard; this private core has separate authenticated callers.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':document_blob',0));
 SELECT d.content_version,d.visibility_revision,d.status,d.visibility,d.storage_key,d.content_sha256,d.byte_size
  INTO parent FROM public.documents d WHERE d.agency_id=p_agency_id AND d.id=p_document_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT count(*)::integer INTO observation_count FROM(SELECT 1 FROM public.document_versions v
  WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id LIMIT p_limit+1)bounded;
 IF observation_count>p_limit OR length(parent.storage_key)>1024 OR EXISTS(SELECT 1 FROM public.document_versions v
  WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id AND length(v.storage_key)>1024) THEN
  RAISE EXCEPTION 'family retention inventory exceeds its bounded scope' USING ERRCODE='54000';
 END IF;
 WITH observation_snapshot AS (SELECT COALESCE(jsonb_agg(jsonb_build_object('artifactId',v.id,'ordinal',v.blob_ordinal,'documentRevision',v.document_revision,
  'storageKey',v.storage_key,'contentSha256',v.content_sha256,'byteSize',v.byte_size,'mediaType',v.media_type,'origin',v.origin)
  ORDER BY v.blob_ordinal,v.id),'[]'::jsonb) AS value
  FROM public.document_versions v WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id),
 refs AS (
  SELECT v.storage_key,v.content_sha256,v.byte_size,v.id AS artifact_id,v.blob_ordinal,false AS is_current
   FROM public.document_versions v WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id
  UNION ALL SELECT parent.storage_key,parent.content_sha256,parent.byte_size,NULL::uuid,NULL::integer,true
   WHERE parent.storage_key IS NOT NULL
 ), grouped AS (
  SELECT r.storage_key,count(DISTINCT (r.content_sha256,r.byte_size))>1 AS conflict,
   min(r.content_sha256) AS sha,min(r.byte_size) AS bytes,bool_or(r.is_current) AS is_current,
   COALESCE(jsonb_agg(r.artifact_id ORDER BY r.blob_ordinal,r.artifact_id)FILTER(WHERE r.artifact_id IS NOT NULL),'[]'::jsonb) AS artifact_ids
  FROM refs r GROUP BY r.storage_key
 )
 , object_snapshot AS (SELECT COALESCE(jsonb_agg(jsonb_build_object('storageKey',g.storage_key,'locatorSupported',split_part(g.storage_key,'/',1)=p_agency_id::text AND g.storage_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-f0-9]{64}\.quarantine$','identityConflict',g.conflict,
  'contentSha256',CASE WHEN NOT g.conflict THEN g.sha END,'byteSize',CASE WHEN NOT g.conflict THEN g.bytes END,
  'hasCurrentReference',g.is_current,'artifactIds',g.artifact_ids,
  'foreignCurrentDocumentCount',(SELECT count(*) FROM public.documents d WHERE d.agency_id=p_agency_id AND d.id<>p_document_id AND md5(d.storage_key)=md5(g.storage_key) AND d.storage_key=g.storage_key),
  'foreignVersionObservationCount',(SELECT count(*) FROM public.document_versions v WHERE v.agency_id=p_agency_id AND v.document_id<>p_document_id AND md5(v.storage_key)=md5(g.storage_key) AND v.storage_key=g.storage_key),
  'foreignExportCount',(SELECT count(*) FROM public.claim_exports e WHERE e.agency_id=p_agency_id AND md5(e.storage_key)=md5(g.storage_key) AND e.storage_key=g.storage_key)
 )ORDER BY g.storage_key COLLATE "C"),'[]'::jsonb) AS value FROM grouped g),
 policy_snapshot AS (SELECT jsonb_build_object('draftId',d.id,'policyVersion',d.version,'retentionDays',d.retention_days,
  'hasLegalBasis',d.legal_basis IS NOT NULL AND length(btrim(d.legal_basis))>0,'approvalId',a.id,'approved',a.id IS NOT NULL)
  AS value FROM public.agency_retention_policy_drafts d LEFT JOIN public.agency_retention_policy_approvals a
   ON a.agency_id=d.agency_id AND a.draft_id=d.id AND a.data_class='document_blob' AND a.policy_version=d.version
    AND a.retention_days=d.retention_days AND a.legal_basis=d.legal_basis
  WHERE d.agency_id=p_agency_id AND d.data_class='document_blob'),
 hold_snapshot AS (SELECT COALESCE(jsonb_object_agg(q.data_class,q.n),'{}'::jsonb)AS value FROM(
  SELECT h.data_class,count(*) AS n FROM public.agency_retention_holds h WHERE h.agency_id=p_agency_id AND h.status='active' GROUP BY h.data_class)q),
 intent_snapshot AS (SELECT COALESCE(jsonb_object_agg(q.status,q.n),'{}'::jsonb)AS value FROM(
  SELECT i.status,count(*) AS n FROM public.document_blob_deletion_intents i WHERE i.agency_id=p_agency_id AND i.document_id=p_document_id GROUP BY i.status)q),
 dependency_snapshot AS (SELECT COALESCE(jsonb_agg(jsonb_build_object('table',r.relname,'foreignKey',c.conname,'onDelete',c.confdeltype::text)
  ORDER BY r.relname,c.conname),'[]'::jsonb)AS value FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_class r ON r.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
  WHERE c.contype='f' AND c.confrelid='public.documents'::regclass AND n.nspname='public'),
 archive_snapshot AS (SELECT jsonb_build_object(
  'state',CASE WHEN parent.status<>'archived' THEN 'active'
    WHEN latest.kind='archive_entered' AND latest.document_revision<=parent.content_version THEN 'transition_observed'
    WHEN latest.kind='archive_observed' AND latest.document_revision<=parent.content_version THEN 'archived_state_observed'
    ELSE 'unverified' END,
  'latestFact',CASE WHEN latest.id IS NOT NULL THEN jsonb_build_object('id',latest.id,'ordinal',latest.ordinal,
    'documentRevision',latest.document_revision,'kind',latest.kind,'origin',latest.origin,'observedAt',latest.observed_at) END,
  'archiveTransitionObservedAt',CASE WHEN parent.status='archived' AND latest.kind='archive_entered' AND latest.document_revision<=parent.content_version THEN latest.observed_at END,
  'retentionStartAt',NULL,'retentionStartApproved',false
 )AS value FROM(SELECT 1)one LEFT JOIN LATERAL(SELECT o.id,o.ordinal,o.document_revision,o.kind,o.origin,o.observed_at
  FROM public.document_archive_observations o WHERE o.agency_id=p_agency_id AND o.document_id=p_document_id ORDER BY o.ordinal DESC LIMIT 1)latest ON true)
 SELECT jsonb_build_object('agencyId',p_agency_id,'documentId',p_document_id,'documentVersion',parent.content_version,
  'visibilityRevision',parent.visibility_revision,'status',parent.status,'visibility',parent.visibility,
  'coverage','observed_only','observations',(SELECT value FROM observation_snapshot),'objects',(SELECT value FROM object_snapshot),'policy',(SELECT value FROM policy_snapshot),'activeHolds',(SELECT value FROM hold_snapshot),
  'legacyIntentStates',(SELECT value FROM intent_snapshot),'foreignKeyDependents',(SELECT value FROM dependency_snapshot),'metadataDisposition','review_required',
  'unboundReceiptTables',jsonb_build_array('claim_document_metadata_creation_receipts','document_version_receive_receipts'),
  'archiveEvidence',(SELECT value FROM archive_snapshot),'retentionClock','unverified','storageInspection','not_performed','executionAllowed',false) INTO inventory;
 RETURN inventory;
END $$;
ALTER FUNCTION public.app_document_family_retention_snapshot(uuid,uuid,integer) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_document_family_retention_snapshot(uuid,uuid,integer) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker;
GRANT EXECUTE ON FUNCTION public.app_document_family_retention_snapshot(uuid,uuid,integer) TO ocs_admin;
CREATE OR REPLACE FUNCTION public.app_read_document_family_retention_inventory(p_agency_id uuid,p_document_id uuid,p_limit integer DEFAULT 1000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker_actor uuid;
BEGIN
 IF (session_user<>'ocs_document_blob_retention_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker')
  OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR p_document_id IS NULL
  OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10000 OR current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'family retention inventory is not authorized' USING ERRCODE='42501';
 END IF;
 SELECT i.worker_actor_id INTO worker_actor FROM public.document_blob_retention_worker_identities i
  WHERE i.agency_id=p_agency_id AND i.db_role=session_user AND i.status='active' FOR SHARE;
 IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
  RAISE EXCEPTION 'family retention worker identity is not active' USING ERRCODE='42501';
 END IF;
 RETURN public.app_document_family_retention_snapshot(p_agency_id,p_document_id,p_limit);
END $$;

CREATE TABLE document_family_review_requests (
 agency_id uuid NOT NULL REFERENCES agencies(id), id uuid NOT NULL,
 document_id uuid NOT NULL, evidence_id uuid NOT NULL,
 proposal_fingerprint text NOT NULL CHECK(proposal_fingerprint ~ '^[a-f0-9]{64}$'),
 requester_actor_id uuid NOT NULL REFERENCES auth_principals(id) ON DELETE RESTRICT,
 requester_membership_id uuid NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id),
 FOREIGN KEY(agency_id,document_id) REFERENCES documents(agency_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,evidence_id) REFERENCES document_family_proposal_evidence(agency_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,requester_membership_id) REFERENCES memberships(agency_id,id) ON DELETE RESTRICT
);
CREATE INDEX document_family_review_request_document ON document_family_review_requests(agency_id,document_id,id);
CREATE INDEX document_family_review_request_evidence ON document_family_review_requests(agency_id,evidence_id);
CREATE INDEX document_family_review_request_member ON document_family_review_requests(agency_id,requester_membership_id);
CREATE TABLE document_family_review_decisions (
 agency_id uuid NOT NULL REFERENCES agencies(id), id uuid NOT NULL, request_id uuid NOT NULL,
 reviewer_actor_id uuid NOT NULL REFERENCES auth_principals(id) ON DELETE RESTRICT,
 reviewer_membership_id uuid NOT NULL,
 result text NOT NULL CHECK(result IN('accepted_for_planning','rejected')),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id), UNIQUE(agency_id,request_id),
 FOREIGN KEY(agency_id,request_id) REFERENCES document_family_review_requests(agency_id,id) ON DELETE RESTRICT,
 FOREIGN KEY(agency_id,reviewer_membership_id) REFERENCES memberships(agency_id,id) ON DELETE RESTRICT
);
CREATE INDEX document_family_review_decision_member ON document_family_review_decisions(agency_id,reviewer_membership_id);
ALTER TABLE document_family_review_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_family_review_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE document_family_review_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_family_review_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY document_family_review_request_tenant ON document_family_review_requests USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
CREATE POLICY document_family_review_decision_tenant ON document_family_review_decisions USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON document_family_review_requests,document_family_review_decisions FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER document_family_review_request_immutable BEFORE UPDATE OR DELETE ON document_family_review_requests FOR EACH ROW EXECUTE FUNCTION guard_document_family_proposal_immutable();
CREATE TRIGGER document_family_review_decision_immutable BEFORE UPDATE OR DELETE ON document_family_review_decisions FOR EACH ROW EXECUTE FUNCTION guard_document_family_proposal_immutable();

-- Projection has no storage descriptors or full inventory; callable only by the reviewed functions' owner.
CREATE FUNCTION public.app_document_family_review_projection(p_agency_id uuid,p_request_id uuid,p_inventory jsonb)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('kind','ocs-document-family-review-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'retentionStartApproved',false,
  'id',r.id,'agencyId',r.agency_id,'documentId',r.document_id,'evidenceId',r.evidence_id,'proposalFingerprint',r.proposal_fingerprint,
  'requesterActorId',r.requester_actor_id,'requesterMembershipId',r.requester_membership_id,'requestedAt',r.requested_at,
  'reviewRequirements',e.proposal->'reviewRequirements','inventoryCurrent',e.proposal->'inventory'=p_inventory,
  'requesterCurrent',EXISTS(SELECT 1 FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active'
    JOIN public.agencies a ON a.id=m.agency_id AND a.status='active' WHERE m.agency_id=r.agency_id AND m.id=r.requester_membership_id AND m.user_id=r.requester_actor_id AND m.role='agency_admin' AND m.status='active'),
  'state',COALESCE(d.result,'requested'),
  'decision',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id',d.id,'reviewerActorId',d.reviewer_actor_id,'reviewerMembershipId',d.reviewer_membership_id,'result',d.result,'decidedAt',d.decided_at)END)
 FROM public.document_family_review_requests r JOIN public.document_family_proposal_evidence e ON e.agency_id=r.agency_id AND e.id=r.evidence_id
 LEFT JOIN public.document_family_review_decisions d ON d.agency_id=r.agency_id AND d.request_id=r.id
 WHERE r.agency_id=p_agency_id AND r.id=p_request_id;
$$;
REVOKE ALL ON FUNCTION public.app_document_family_review_projection(uuid,uuid,jsonb) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

CREATE FUNCTION public.app_request_document_family_review(p_agency_id uuid,p_document_id uuid,p_evidence_id uuid,p_request_id uuid,p_membership_id uuid,p_fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid; inventory jsonb; evidence public.document_family_proposal_evidence%ROWTYPE; saved public.document_family_review_requests%ROWTYPE;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR NOT public.app_lock_personal_claim_view_member(p_membership_id,'agency_admin') THEN
  RAISE EXCEPTION 'Human family review authority unavailable' USING ERRCODE='42501'; END IF;
 actor:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
 IF p_document_id IS NULL OR p_evidence_id IS NULL OR p_request_id IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid human review request' USING ERRCODE='22023'; END IF;
 SELECT * INTO saved FROM public.document_family_review_requests WHERE agency_id=p_agency_id AND id=p_request_id;
 IF FOUND AND (saved.document_id<>p_document_id OR saved.evidence_id<>p_evidence_id OR saved.proposal_fingerprint<>p_fingerprint OR saved.requester_actor_id<>actor OR saved.requester_membership_id<>p_membership_id) THEN RAISE EXCEPTION 'Family request identity conflict' USING ERRCODE='23505'; END IF;
 inventory:=public.app_document_family_retention_snapshot(p_agency_id,p_document_id,10000);
 IF inventory IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO evidence FROM public.document_family_proposal_evidence WHERE agency_id=p_agency_id AND id=p_evidence_id AND document_id=p_document_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF saved.id IS NOT NULL THEN RETURN public.app_document_family_review_projection(p_agency_id,p_request_id,inventory); END IF;
 IF evidence.proposal->>'proposalFingerprint'<>p_fingerprint THEN RAISE EXCEPTION 'Proposal identity changed' USING ERRCODE='40001'; END IF;
 IF evidence.proposal->'inventory' IS DISTINCT FROM inventory THEN RAISE EXCEPTION 'Family inventory changed' USING ERRCODE='40001'; END IF;
 INSERT INTO public.document_family_review_requests(agency_id,id,document_id,evidence_id,proposal_fingerprint,requester_actor_id,requester_membership_id)
 VALUES(p_agency_id,p_request_id,p_document_id,p_evidence_id,p_fingerprint,actor,p_membership_id) ON CONFLICT(agency_id,id) DO NOTHING;
 SELECT * INTO saved FROM public.document_family_review_requests WHERE agency_id=p_agency_id AND id=p_request_id;
 IF saved.document_id<>p_document_id OR saved.evidence_id<>p_evidence_id OR saved.proposal_fingerprint<>p_fingerprint OR saved.requester_actor_id<>actor OR saved.requester_membership_id<>p_membership_id THEN RAISE EXCEPTION 'Family request identity conflict' USING ERRCODE='23505'; END IF;
 RETURN public.app_document_family_review_projection(p_agency_id,p_request_id,inventory);
END $$;
REVOKE ALL ON FUNCTION public.app_request_document_family_review(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_request_document_family_review(uuid,uuid,uuid,uuid,uuid,text) TO ocs_app;

CREATE FUNCTION public.app_decide_document_family_review(p_agency_id uuid,p_document_id uuid,p_request_id uuid,p_decision_id uuid,p_membership_id uuid,p_result text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid; inventory jsonb; request public.document_family_review_requests%ROWTYPE; evidence public.document_family_proposal_evidence%ROWTYPE; saved public.document_family_review_decisions%ROWTYPE;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR NOT public.app_lock_personal_claim_view_member(p_membership_id,'agency_admin') THEN RAISE EXCEPTION 'Human family review authority unavailable' USING ERRCODE='42501'; END IF;
 actor:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
 IF p_document_id IS NULL OR p_request_id IS NULL OR p_decision_id IS NULL OR p_result IS NULL OR p_result NOT IN('accepted_for_planning','rejected') THEN RAISE EXCEPTION 'Invalid human review decision' USING ERRCODE='22023'; END IF;
 inventory:=public.app_document_family_retention_snapshot(p_agency_id,p_document_id,10000);
 IF inventory IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO request FROM public.document_family_review_requests WHERE agency_id=p_agency_id AND id=p_request_id AND document_id=p_document_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF request.requester_actor_id=actor THEN RAISE EXCEPTION 'Independent human reviewer required' USING ERRCODE='P2216'; END IF;
 SELECT * INTO saved FROM public.document_family_review_decisions WHERE agency_id=p_agency_id AND id=p_decision_id;
 IF FOUND THEN
  IF saved.request_id<>p_request_id OR saved.reviewer_actor_id<>actor OR saved.reviewer_membership_id<>p_membership_id OR saved.result<>p_result THEN RAISE EXCEPTION 'Family decision identity conflict' USING ERRCODE='23505'; END IF;
  RETURN public.app_document_family_review_projection(p_agency_id,p_request_id,inventory);
 END IF;
 IF EXISTS(SELECT 1 FROM public.document_family_review_decisions WHERE agency_id=p_agency_id AND request_id=p_request_id) THEN RAISE EXCEPTION 'Family review already decided' USING ERRCODE='23505'; END IF;
 PERFORM m.id FROM public.memberships m JOIN public.auth_principals p ON p.id=m.user_id AND p.status='active' JOIN public.agencies a ON a.id=m.agency_id AND a.status='active'
  WHERE m.agency_id=p_agency_id AND m.id=request.requester_membership_id AND m.user_id=request.requester_actor_id AND m.role='agency_admin' AND m.status='active' FOR SHARE OF m,p,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Requester authority changed' USING ERRCODE='40001'; END IF;
 SELECT * INTO evidence FROM public.document_family_proposal_evidence WHERE agency_id=p_agency_id AND id=request.evidence_id AND document_id=p_document_id;
 IF NOT FOUND OR evidence.proposal->'inventory' IS DISTINCT FROM inventory THEN RAISE EXCEPTION 'Family inventory changed' USING ERRCODE='40001'; END IF;
 IF p_result='accepted_for_planning' AND evidence.proposal->>'status' NOT IN('inspected','no_objects') THEN RAISE EXCEPTION 'Blocked observations cannot be accepted' USING ERRCODE='55000'; END IF;
 INSERT INTO public.document_family_review_decisions(agency_id,id,request_id,reviewer_actor_id,reviewer_membership_id,result)
 VALUES(p_agency_id,p_decision_id,p_request_id,actor,p_membership_id,p_result) ON CONFLICT DO NOTHING;
 SELECT * INTO saved FROM public.document_family_review_decisions WHERE agency_id=p_agency_id AND request_id=p_request_id;
 IF NOT FOUND OR saved.id<>p_decision_id OR saved.reviewer_actor_id<>actor OR saved.reviewer_membership_id<>p_membership_id OR saved.result<>p_result THEN RAISE EXCEPTION 'Family decision identity conflict' USING ERRCODE='23505'; END IF;
 RETURN public.app_document_family_review_projection(p_agency_id,p_request_id,inventory);
END $$;
REVOKE ALL ON FUNCTION public.app_decide_document_family_review(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_decide_document_family_review(uuid,uuid,uuid,uuid,uuid,text) TO ocs_app;

CREATE FUNCTION public.app_read_document_family_review(p_agency_id uuid,p_document_id uuid,p_request_id uuid,p_membership_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE inventory jsonb;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR NOT public.app_lock_personal_claim_view_member(p_membership_id,'agency_admin') THEN RAISE EXCEPTION 'Human family review authority unavailable' USING ERRCODE='42501'; END IF;
 inventory:=public.app_document_family_retention_snapshot(p_agency_id,p_document_id,10000);
 IF inventory IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.document_family_review_requests WHERE agency_id=p_agency_id AND id=p_request_id AND document_id=p_document_id) THEN RETURN NULL; END IF;
 RETURN public.app_document_family_review_projection(p_agency_id,p_request_id,inventory);
END $$;
REVOKE ALL ON FUNCTION public.app_read_document_family_review(uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_review(uuid,uuid,uuid,uuid) TO ocs_app;
COMMENT ON TABLE document_family_review_requests IS 'Immutable active human Admin request bound to exact observed evidence, policy and lineage. No independent TTL, approved clock, policy approval or erasure authority.';
COMMENT ON TABLE document_family_review_decisions IS 'One immutable independent human decision on family observations. accepted_for_planning is not approval of retention start, period, lineage disposition, physical freshness or deletion. Effects require a separately authorized family plan/CAS protocol.';
COMMIT;
