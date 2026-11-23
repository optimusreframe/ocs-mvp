BEGIN;
-- Canonical SHA256 for the closed plan/catalog JSON contract: ASCII keys, integer counts, ordered arrays.
CREATE FUNCTION public.app_family_plan_canonical_json(p_value jsonb)RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog,public AS $$
DECLARE value text;
BEGIN
 CASE jsonb_typeof(p_value)
 WHEN 'object' THEN SELECT '{'||COALESCE(string_agg(to_json(k)::text||':'||public.app_family_plan_canonical_json(v),','ORDER BY k COLLATE "C"),'')||'}' INTO value FROM jsonb_each(p_value)e(k,v);
 WHEN 'array' THEN SELECT '['||COALESCE(string_agg(public.app_family_plan_canonical_json(v),','ORDER BY n),'')||']' INTO value FROM jsonb_array_elements(p_value)WITH ORDINALITY e(v,n);
 ELSE value:=p_value::text;END CASE;
 RETURN value;
END $$;
CREATE FUNCTION public.app_family_plan_fingerprint(p_value jsonb)RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,public AS $$ SELECT encode(sha256(convert_to(public.app_family_plan_canonical_json(p_value),'UTF8')),'hex') $$;
REVOKE ALL ON FUNCTION public.app_family_plan_canonical_json(jsonb),public.app_family_plan_fingerprint(jsonb)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

CREATE TABLE document_family_disposition_plans(
 agency_id uuid NOT NULL REFERENCES agencies(id),id uuid NOT NULL,document_id uuid NOT NULL,evidence_id uuid NOT NULL,review_id uuid NOT NULL,
 recorded_actor_id uuid NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),plan jsonb NOT NULL,
 PRIMARY KEY(agency_id,id),
 CONSTRAINT family_disposition_document_fk FOREIGN KEY(agency_id,document_id)REFERENCES documents(agency_id,id)ON DELETE RESTRICT,
 CONSTRAINT family_disposition_evidence_fk FOREIGN KEY(agency_id,evidence_id)REFERENCES document_family_proposal_evidence(agency_id,id)ON DELETE RESTRICT,
 CONSTRAINT family_disposition_review_fk FOREIGN KEY(agency_id,review_id)REFERENCES document_family_review_requests(agency_id,id)ON DELETE RESTRICT,
 CHECK(jsonb_typeof(plan)='object' AND pg_column_size(plan)<=65536 AND plan->>'kind'='ocs-document-family-disposition-plan-v1'
  AND plan->'private'='true'::jsonb AND plan->'executionAllowed'='false'::jsonb AND plan->'effectAuthorization'='false'::jsonb
  AND plan->'durableAuthorization'='false'::jsonb AND plan->'retentionStartApproved'='false'::jsonb AND plan->'metadataErasureAllowed'='false'::jsonb
  AND plan->>'agencyId'=agency_id::text AND plan->>'documentId'=document_id::text AND plan->>'evidenceId'=evidence_id::text AND plan->>'reviewId'=review_id::text
  AND plan->>'planFingerprint'=public.app_family_plan_fingerprint(plan-'planFingerprint'))
);
ALTER TABLE document_family_disposition_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_family_disposition_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY family_disposition_plan_tenant ON document_family_disposition_plans USING(agency_id=app_current_agency())WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON document_family_disposition_plans FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE TRIGGER family_disposition_plan_immutable BEFORE UPDATE OR DELETE ON document_family_disposition_plans FOR EACH ROW EXECUTE FUNCTION guard_document_family_proposal_immutable();

CREATE FUNCTION public.app_document_family_disposition_catalog()RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE f jsonb;l jsonb;
BEGIN
 SELECT COALESCE(jsonb_agg(to_jsonb(x)ORDER BY x."table" COLLATE "C",x."foreignKey" COLLATE "C"),'[]'::jsonb)INTO f FROM(WITH RECURSIVE lineage(oid) AS (
 SELECT 'public.documents'::regclass::oid UNION
 SELECT c.conrelid FROM pg_catalog.pg_constraint c JOIN lineage l ON l.oid=c.confrelid
 JOIN pg_catalog.pg_class r ON r.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
 WHERE c.contype='f' AND n.nspname='public'
 ) SELECT r.relname AS "table",p.relname AS "parent",c.conname AS "foreignKey",c.confdeltype::text AS "onDelete",
 ARRAY(SELECT a.attname::text FROM unnest(c.conkey)WITH ORDINALITY k(num,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num ORDER BY k.ord) AS "columns",
 ARRAY(SELECT a.attname::text FROM unnest(c.confkey)WITH ORDINALITY k(num,ord) JOIN pg_catalog.pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num ORDER BY k.ord) AS "parentColumns",
 c.condeferrable AS "deferrable",c.condeferred AS "initiallyDeferred",c.convalidated AS "validated"
 FROM pg_catalog.pg_constraint c JOIN lineage l ON l.oid=c.confrelid
 JOIN pg_catalog.pg_class r ON r.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
 JOIN pg_catalog.pg_class p ON p.oid=c.confrelid WHERE c.contype='f' AND n.nspname='public'
 ORDER BY r.relname COLLATE "C",c.conname COLLATE "C" LIMIT 257)x;
 SELECT COALESCE(jsonb_agg(to_jsonb(x)ORDER BY x."table" COLLATE "C",x."column" COLLATE "C"),'[]'::jsonb)INTO l FROM(SELECT r.relname AS "table",a.attname AS "column",pg_catalog.format_type(a.atttypid,a.atttypmod) AS "type"
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class r ON r.oid=a.attrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' AND r.relkind IN('r','p')
 AND a.attnum>0 AND NOT a.attisdropped AND a.attname IN('document_id','applied_document_id','source_document_id','artifact_id')
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.contype='f' AND c.conrelid=r.oid AND a.attnum=ANY(c.conkey))
 ORDER BY r.relname COLLATE "C",a.attname COLLATE "C" LIMIT 129)x;
 IF jsonb_array_length(f)>256 OR jsonb_array_length(l)>128 THEN RAISE EXCEPTION 'Family disposition catalog too large' USING ERRCODE='54000';END IF;
 RETURN jsonb_build_object('kind','ocs-document-family-disposition-catalog-v1','foreignKeys',f,'logicalColumns',l);
END $$;
CREATE FUNCTION public.app_document_family_disposition_reviewed_catalog()RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$ SELECT '{"foreignKeys":[{"columns":["agency_id","reservation_id"],"deferrable":false,"foreignKey":"agency_ai_usage_events_agency_id_reservation_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"agency_ai_usage_reservations","parentColumns":["agency_id","id"],"table":"agency_ai_usage_events","validated":true},{"columns":["agency_id","reservation_id"],"deferrable":false,"foreignKey":"agency_ai_usage_reconciliation_re_agency_id_reservation_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"agency_ai_usage_reservations","parentColumns":["agency_id","id"],"table":"agency_ai_usage_reconciliation_reviews","validated":true},{"columns":["agency_id","policy_extraction_job_id"],"deferrable":false,"foreignKey":"agency_ai_usage_policy_job_fk","initiallyDeferred":false,"onDelete":"a","parent":"policy_extraction_jobs","parentColumns":["agency_id","id"],"table":"agency_ai_usage_reservations","validated":true},{"columns":["agency_id","scheduled_action_id"],"deferrable":false,"foreignKey":"agency_automation_scheduled_a_agency_id_scheduled_action_i_fkey","initiallyDeferred":false,"onDelete":"r","parent":"agency_automation_scheduled_actions","parentColumns":["agency_id","id"],"table":"agency_automation_scheduled_action_events","validated":true},{"columns":["agency_id","approval_id"],"deferrable":false,"foreignKey":"agency_automation_scheduled_actions_agency_id_approval_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"approval_requests","parentColumns":["agency_id","id"],"table":"agency_automation_scheduled_actions","validated":true},{"columns":["agency_id","replaces_approval_id"],"deferrable":false,"foreignKey":"approval_replacement_fk","initiallyDeferred":false,"onDelete":"a","parent":"approval_requests","parentColumns":["agency_id","id"],"table":"approval_requests","validated":true},{"columns":["agency_id","claim_id","applied_document_id"],"deferrable":false,"foreignKey":"approval_requests_applied_document_scope_fk","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","claim_id","id"],"table":"approval_requests","validated":true},{"columns":["agency_id","document_id","claim_id"],"deferrable":false,"foreignKey":"claim_document_extraction_dra_agency_id_document_id_claim__fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id","claim_id"],"table":"claim_document_extraction_drafts","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_archive_observations_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"documents","parentColumns":["agency_id","id"],"table":"document_archive_observations","validated":true},{"columns":["agency_id","intent_id"],"deferrable":false,"foreignKey":"document_blob_deletion_intent_events_agency_id_intent_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"document_blob_deletion_intents","parentColumns":["agency_id","id"],"table":"document_blob_deletion_intent_events","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_blob_deletion_intents_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_blob_deletion_intents","validated":true},{"table":"document_family_disposition_plans","parent":"documents","foreignKey":"family_disposition_document_fk","onDelete":"r","columns":["agency_id","document_id"],"parentColumns":["agency_id","id"],"deferrable":false,"initiallyDeferred":false,"validated":true},{"table":"document_family_disposition_plans","parent":"document_family_proposal_evidence","foreignKey":"family_disposition_evidence_fk","onDelete":"r","columns":["agency_id","evidence_id"],"parentColumns":["agency_id","id"],"deferrable":false,"initiallyDeferred":false,"validated":true},{"table":"document_family_disposition_plans","parent":"document_family_review_requests","foreignKey":"family_disposition_review_fk","onDelete":"r","columns":["agency_id","review_id"],"parentColumns":["agency_id","id"],"deferrable":false,"initiallyDeferred":false,"validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_family_proposal_evidence_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_family_proposal_evidence","validated":true},{"columns":["agency_id","request_id"],"deferrable":false,"foreignKey":"document_family_review_decisions_agency_id_request_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"document_family_review_requests","parentColumns":["agency_id","id"],"table":"document_family_review_decisions","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_family_review_requests_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"document_family_review_requests","validated":true},{"columns":["agency_id","evidence_id"],"deferrable":false,"foreignKey":"document_family_review_requests_agency_id_evidence_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"document_family_proposal_evidence","parentColumns":["agency_id","id"],"table":"document_family_review_requests","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_template_artifact_sources_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id"],"table":"document_template_artifact_sources","validated":true},{"columns":["agency_id","artifact_id"],"deferrable":false,"foreignKey":"document_version_scan_results_agency_id_artifact_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"document_versions","parentColumns":["agency_id","id"],"table":"document_version_scan_results","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_version_scan_results_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"documents","parentColumns":["agency_id","id"],"table":"document_version_scan_results","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"document_versions_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"c","parent":"documents","parentColumns":["agency_id","id"],"table":"document_versions","validated":true},{"columns":["agency_id","document_id","client_id"],"deferrable":false,"foreignKey":"policy_extraction_drafts_agency_id_document_id_client_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id","client_id"],"table":"policy_extraction_drafts","validated":true},{"columns":["agency_id","document_id","client_id"],"deferrable":false,"foreignKey":"policy_extraction_jobs_agency_id_document_id_client_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"documents","parentColumns":["agency_id","id","client_id"],"table":"policy_extraction_jobs","validated":true},{"columns":["agency_id","draft_id"],"deferrable":false,"foreignKey":"policy_extraction_jobs_agency_id_draft_id_fkey","initiallyDeferred":false,"onDelete":"a","parent":"policy_extraction_drafts","parentColumns":["agency_id","id"],"table":"policy_extraction_jobs","validated":true},{"columns":["agency_id","approval_id"],"deferrable":false,"foreignKey":"signature_packets_agency_id_approval_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"approval_requests","parentColumns":["agency_id","id"],"table":"signature_packets","validated":true},{"columns":["agency_id","document_id"],"deferrable":false,"foreignKey":"signature_packets_agency_id_document_id_fkey","initiallyDeferred":false,"onDelete":"r","parent":"documents","parentColumns":["agency_id","id"],"table":"signature_packets","validated":true}],"kind":"ocs-document-family-disposition-catalog-v1","logicalColumns":[{"column":"document_id","table":"claim_document_metadata_creation_receipts","type":"uuid"},{"column":"document_id","table":"claim_template_artifact_receipts","type":"uuid"},{"column":"document_id","table":"document_family_review_cancellations","type":"uuid"},{"column":"document_id","table":"document_version_creation_cancellations","type":"uuid"},{"column":"artifact_id","table":"document_version_receive_receipts","type":"uuid"},{"column":"document_id","table":"document_version_receive_receipts","type":"uuid"},{"column":"document_id","table":"policy_extraction_creation_cancellations","type":"uuid"},{"column":"document_id","table":"policy_extraction_creation_receipts","type":"uuid"},{"column":"document_id","table":"policy_extraction_write_intents","type":"uuid"},{"column":"document_id","table":"policy_source_upload_receipts","type":"uuid"}]}'::jsonb $$;
REVOKE ALL ON FUNCTION public.app_document_family_disposition_catalog(),public.app_document_family_disposition_reviewed_catalog()FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
-- The migration owner already controls these private helpers; runtime App/worker rights are not broadened.
GRANT EXECUTE ON FUNCTION public.app_read_document_family_retention_inventory(uuid,uuid,integer)TO ocs_admin;
CREATE FUNCTION public.app_document_family_disposition_context(p_agency uuid,p_document uuid,p_evidence uuid,p_review uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i jsonb;e public.document_family_proposal_evidence%ROWTYPE;r jsonb;d jsonb;
BEGIN
 i:=public.app_read_document_family_retention_inventory(p_agency,p_document,10000);
 IF current_setting('ocs.actor_id',true)IS DISTINCT FROM '00000000-0000-4000-8000-000000000019' THEN RAISE EXCEPTION 'Family plan worker unavailable' USING ERRCODE='42501';END IF;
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
REVOKE ALL ON FUNCTION public.app_document_family_disposition_context(uuid,uuid,uuid,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_document_family_disposition_context(uuid,uuid,uuid,uuid)TO ocs_document_blob_retention_worker;

CREATE FUNCTION public.app_build_document_family_disposition_plan(c jsonb)RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE i jsonb:=c->'inventory'->'inventory';e jsonb:=c->'evidence';p jsonb:=e->'proposal';r jsonb:=c->'review';cat jsonb:=c->'dependencies';baseline jsonb:=public.app_document_family_disposition_reviewed_catalog();b jsonb:='[]'::jsonb;v jsonb;direct jsonb;declared jsonb;retained jsonb;
BEGIN
 IF r->>'state'<>'accepted_for_planning' THEN b:=b||'"review_not_accepted"'::jsonb;END IF;
 IF r->'inventoryCurrent'<>'true'::jsonb OR r->'requesterCurrent'<>'true'::jsonb OR e->'inventoryCurrent'<>'true'::jsonb OR c->'inventory'->>'fingerprint'<>p->>'inventoryFingerprint' THEN b:=b||'"review_stale"'::jsonb;END IF;
 IF p->>'status'='blocked' OR EXISTS(SELECT 1 FROM jsonb_array_elements(i->'objects')o WHERE o->'identityConflict'='true'::jsonb OR o->'locatorSupported'<>'true'::jsonb) THEN b:=b||'"proposal_blocked"'::jsonb;END IF;
 IF i->'policy'->'approved' IS DISTINCT FROM 'true'::jsonb OR i->'policy'->'hasLegalBasis' IS DISTINCT FROM 'true'::jsonb THEN b:=b||'"blob_policy_unapproved"'::jsonb;END IF;
 IF i->>'status'<>'archived' THEN b:=b||'"document_not_archived"'::jsonb;END IF;
 IF i->>'visibility'<>'internal' THEN b:=b||'"document_shared"'::jsonb;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(i->'activeHolds')h WHERE h.value::text::bigint>0)THEN b:=b||'"active_holds"'::jsonb;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(i->'objects')o WHERE (o->>'foreignCurrentDocumentCount')::bigint+(o->>'foreignVersionObservationCount')::bigint+(o->>'foreignExportCount')::bigint>0)THEN b:=b||'"foreign_references"'::jsonb;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_each(i->'legacyIntentStates')s WHERE s.value::text::bigint>0 AND s.key NOT IN('metadata_redacted','cancelled'))THEN b:=b||'"legacy_operation_pending"'::jsonb;END IF;
 IF cat IS DISTINCT FROM baseline THEN b:=b||'"catalog_drift"'::jsonb;END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('table',x->'table','foreignKey',x->'foreignKey','onDelete',x->'onDelete')ORDER BY x->>'table' COLLATE "C",x->>'foreignKey' COLLATE "C"),'[]'::jsonb)INTO direct FROM jsonb_array_elements(cat->'foreignKeys')x WHERE x->>'parent'='documents';
 SELECT COALESCE(jsonb_agg(x ORDER BY x->>'table' COLLATE "C",x->>'foreignKey' COLLATE "C"),'[]'::jsonb)INTO declared FROM jsonb_array_elements(i->'foreignKeyDependents')x;
 IF direct IS DISTINCT FROM declared OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(i->'unboundReceiptTables')t WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(cat->'logicalColumns')x WHERE x->>'table'=t))THEN b:=b||'"inventory_catalog_mismatch"'::jsonb;END IF;
 SELECT jsonb_agg(t ORDER BY t COLLATE "C")INTO retained FROM(SELECT 'documents'::text t UNION SELECT 'audit_events' UNION SELECT x->>'table' FROM jsonb_array_elements(cat->'foreignKeys')x UNION SELECT x->>'parent' FROM jsonb_array_elements(cat->'foreignKeys')x UNION SELECT x->>'table' FROM jsonb_array_elements(cat->'logicalColumns')x)names;
 v:=jsonb_build_object('kind','ocs-document-family-disposition-plan-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'durableAuthorization',false,'retentionStartApproved',false,'metadataErasureAllowed',false,
 'agencyId',c->'agencyId','documentId',c->'documentId','evidenceId',e->'id','reviewId',r->'id','decisionId',r->'decision'->'id','proposalFingerprint',p->'proposalFingerprint','inventoryFingerprint',c->'inventory'->'fingerprint',
 'catalogFingerprint',public.app_family_plan_fingerprint(cat),'reviewedCatalogFingerprint',public.app_family_plan_fingerprint(baseline),'planningStatus',CASE WHEN b='[]'::jsonb THEN 'eligible_for_review' ELSE 'blocked' END,'blockers',b,
 'requirements','["terminal_start_approval","metadata_policy_approval","metadata_lineage_disposition","durable_authorization_and_receipts","physical_reinspection_before_effect"]'::jsonb,
 'retentionClock','unverified','retentionStartAt',NULL,'eligibleAt',NULL,'disposition','preserve_existing_lineage','coverage','observed_schema_and_declared_logical_only','knownObjectCount',jsonb_array_length(i->'objects'),'observationCount',jsonb_array_length(i->'observations'),
 'retainedTables',retained,'unverifiedLogicalReferences','["audit_object_ids","json_payload_references","idempotency_snapshot_references","external_system_references"]'::jsonb,'physicalVersions','observations_only');
 RETURN v||jsonb_build_object('planFingerprint',public.app_family_plan_fingerprint(v));
END $$;
REVOKE ALL ON FUNCTION public.app_build_document_family_disposition_plan(jsonb)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_family_disposition_record_projection(s public.document_family_disposition_plans,p_current boolean)RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('kind','ocs-document-family-disposition-record-v1','private',true,'executionAllowed',false,'id',s.id,'agencyId',s.agency_id,'documentId',s.document_id,'recordedActorId',s.recorded_actor_id,'recordedAt',s.recorded_at,'planCurrent',p_current,'plan',s.plan)
$$;
REVOKE ALL ON FUNCTION public.app_family_disposition_record_projection(public.document_family_disposition_plans,boolean)FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
CREATE FUNCTION public.app_record_document_family_disposition_plan(p_agency uuid,p_document uuid,p_id uuid,p_plan jsonb)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb;expected jsonb;s public.document_family_disposition_plans%ROWTYPE;
BEGIN
 IF p_id IS NULL OR p_plan IS NULL OR jsonb_typeof(p_plan)<>'object' OR pg_column_size(p_plan)>65536 THEN RAISE EXCEPTION 'Invalid family plan' USING ERRCODE='22023';END IF;
 c:=public.app_document_family_disposition_context(p_agency,p_document,(p_plan->>'evidenceId')::uuid,(p_plan->>'reviewId')::uuid);IF c IS NULL THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_plan:'||p_id::text,0));
 expected:=public.app_build_document_family_disposition_plan(c);
 SELECT * INTO s FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND id=p_id;
 IF FOUND THEN
  IF s.document_id<>p_document OR s.recorded_actor_id<>current_setting('ocs.actor_id')::uuid OR s.plan<>p_plan THEN RAISE EXCEPTION 'Family plan identity conflict' USING ERRCODE='23505';END IF;
  RETURN public.app_family_disposition_record_projection(s,s.plan=expected);
 END IF;
 IF p_plan IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Family plan observations changed' USING ERRCODE='40001';END IF;
 INSERT INTO public.document_family_disposition_plans(agency_id,id,document_id,evidence_id,review_id,recorded_actor_id,plan)VALUES(p_agency,p_id,p_document,(p_plan->>'evidenceId')::uuid,(p_plan->>'reviewId')::uuid,current_setting('ocs.actor_id')::uuid,p_plan)ON CONFLICT(agency_id,id)DO NOTHING;
 SELECT * INTO s FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND id=p_id;
 IF s.document_id<>p_document OR s.recorded_actor_id<>current_setting('ocs.actor_id')::uuid OR s.plan<>p_plan THEN RAISE EXCEPTION 'Family plan identity conflict' USING ERRCODE='23505';END IF;
 RETURN public.app_family_disposition_record_projection(s,true);
END $$;
CREATE FUNCTION public.app_read_document_family_disposition_plan(p_agency uuid,p_document uuid,p_id uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i jsonb;c jsonb;s public.document_family_disposition_plans%ROWTYPE;
BEGIN
 i:=public.app_read_document_family_retention_inventory(p_agency,p_document,10000);IF i IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO s FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND document_id=p_document AND id=p_id;IF NOT FOUND THEN RETURN NULL;END IF;
 c:=public.app_document_family_disposition_context(p_agency,p_document,s.evidence_id,s.review_id);IF c IS NULL THEN RETURN NULL;END IF;
 RETURN public.app_family_disposition_record_projection(s,s.plan=public.app_build_document_family_disposition_plan(c));
END $$;
REVOKE ALL ON FUNCTION public.app_record_document_family_disposition_plan(uuid,uuid,uuid,jsonb),public.app_read_document_family_disposition_plan(uuid,uuid,uuid)FROM PUBLIC,ocs_app,ocs_scanner,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_record_document_family_disposition_plan(uuid,uuid,uuid,jsonb),public.app_read_document_family_disposition_plan(uuid,uuid,uuid)TO ocs_document_blob_retention_worker;
COMMENT ON TABLE document_family_disposition_plans IS 'Immutable private prospective candidates, never retention/metadata/lineage/effect authorization. No independent TTL or purge. All source observations/currentness require revalidation, physical versions remain observations only.';
COMMIT;
