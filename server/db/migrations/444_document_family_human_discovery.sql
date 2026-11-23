BEGIN;
-- Native human discovery only. Selectors are observed references for a separately confirmed preview, never authority.
CREATE FUNCTION public.app_family_discovery_inventory(p_agency uuid,p_document uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':document_blob',0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':document_metadata',0));
 PERFORM id FROM public.agency_retention_policy_drafts WHERE agency_id=p_agency AND data_class IN('document_blob','document_metadata')ORDER BY id FOR SHARE;
 RETURN public.app_document_family_retention_snapshot(p_agency,p_document,10000);
END $$;
CREATE FUNCTION public.app_family_plan_summary(r public.document_family_disposition_plans,i jsonb)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb;p jsonb;current_plan boolean:=false;issues jsonb:='[]'::jsonb;f jsonb:=i->'archiveEvidence'->'latestFact';metadata uuid;blob uuid:=(i->'policy'->>'approvalId')::uuid;selectors jsonb;terms jsonb;
BEGIN
 BEGIN
  c:=public.app_document_family_disposition_snapshot(r.agency_id,r.document_id,(r.plan->>'evidenceId')::uuid,(r.plan->>'reviewId')::uuid,i);
  IF c IS NOT NULL THEN p:=public.app_build_document_family_disposition_plan(c);current_plan:=p=r.plan;END IF;
 EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '40001' OR SQLSTATE '55000' OR SQLSTATE '22023' THEN current_plan:=false;END;
 SELECT a.id INTO metadata FROM public.agency_retention_policy_approvals a JOIN public.agency_retention_policy_drafts d ON d.agency_id=a.agency_id AND d.id=a.draft_id AND d.data_class=a.data_class AND d.version=a.policy_version AND d.retention_days=a.retention_days AND d.legal_basis=a.legal_basis WHERE a.agency_id=r.agency_id AND a.data_class='document_metadata';
 IF NOT current_plan THEN issues:=issues||'"plan_stale"'::jsonb;ELSIF r.plan->>'planningStatus'='blocked' THEN issues:=issues||'"plan_blocked"'::jsonb;END IF;
 IF COALESCE((i->'policy'->>'approved')::boolean,false)IS NOT TRUE THEN issues:=issues||'"blob_policy_unapproved"'::jsonb;END IF;
 IF metadata IS NULL THEN issues:=issues||'"metadata_policy_unapproved"'::jsonb;END IF;
 IF i->'archiveEvidence'->>'state' IS DISTINCT FROM 'transition_observed' OR f->>'kind' IS DISTINCT FROM 'archive_entered' OR f->>'origin' IS DISTINCT FROM 'write_observation' THEN issues:=issues||'"archive_transition_unverified"'::jsonb;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(i->'observations')o WHERE(o->>'documentRevision')::integer>(f->>'documentRevision')::integer)THEN issues:=issues||'"content_after_terminal"'::jsonb;END IF;
 IF jsonb_array_length(issues)=0 THEN
  BEGIN terms:=public.app_family_consent_terms(r.agency_id,r.document_id,r.id,(f->>'id')::uuid,blob,metadata);
  EXCEPTION WHEN SQLSTATE '42501' OR SQLSTATE '40001' OR SQLSTATE '55000' OR SQLSTATE '22023' THEN terms:=NULL;END;
  IF terms IS NOT NULL THEN selectors:=jsonb_build_object('planId',r.id,'terminalFactId',f->>'id','blobPolicyApprovalId',blob,'metadataPolicyApprovalId',metadata);
  ELSE issues:=issues||'"consent_terms_unavailable"'::jsonb;END IF;
 END IF;
 RETURN jsonb_build_object('kind','ocs-document-family-plan-summary-v1','private',true,'executionAllowed',false,'effectAuthorization',false,'durableAuthorization',false,'retentionStartApproved',false,'metadataErasureAllowed',false,'retentionClock','unverified',
 'id',r.id,'agencyId',r.agency_id,'documentId',r.document_id,'recordedAt',to_char(r.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'planFingerprint',r.plan->'planFingerprint','evidenceId',r.plan->'evidenceId','reviewId',r.plan->'reviewId','planningStatus',r.plan->'planningStatus','blockers',r.plan->'blockers','knownObjectCount',r.plan->'knownObjectCount','observationCount',r.plan->'observationCount','planCurrent',current_plan,'previewState',CASE WHEN NOT current_plan THEN 'stale_plan' WHEN selectors IS NULL THEN 'current_plan_without_consent_terms' ELSE 'current_preview_available' END,'readinessIssues',issues,'consentPreviewAvailable',selectors IS NOT NULL,'consentSelectors',selectors);
END $$;
CREATE FUNCTION public.app_read_document_family_plan_summary(p_agency uuid,p_document uuid,p_plan uuid,p_member uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i jsonb;r public.document_family_disposition_plans%ROWTYPE;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_document IS NULL OR p_plan IS NULL THEN RAISE EXCEPTION 'Invalid plan identity' USING ERRCODE='22023';END IF;
 i:=public.app_family_discovery_inventory(p_agency,p_document);IF i IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO r FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND document_id=p_document AND id=p_plan;IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN public.app_family_plan_summary(r,i);
END $$;
CREATE FUNCTION public.app_list_document_family_plans(p_agency uuid,p_document uuid,p_member uuid,p_limit integer DEFAULT 25,p_after uuid DEFAULT NULL)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i jsonb;r public.document_family_disposition_plans%ROWTYPE;items jsonb:='[]'::jsonb;n integer:=0;last_id uuid;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_document IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid plan page' USING ERRCODE='22023';END IF;
 i:=public.app_family_discovery_inventory(p_agency,p_document);IF i IS NULL THEN RETURN NULL;END IF;
 FOR r IN SELECT * FROM public.document_family_disposition_plans WHERE agency_id=p_agency AND document_id=p_document AND(p_after IS NULL OR id>p_after)ORDER BY id LIMIT p_limit+1 LOOP
  n:=n+1;IF n<=p_limit THEN items:=items||jsonb_build_array(public.app_family_plan_summary(r,i));last_id:=r.id;END IF;
 END LOOP;
 RETURN jsonb_build_object('items',items,'nextCursor',CASE WHEN n>p_limit THEN last_id::text END);
END $$;
CREATE FUNCTION public.app_list_document_family_consents(p_agency uuid,p_document uuid,p_member uuid,p_limit integer DEFAULT 25,p_after uuid DEFAULT NULL)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i jsonb;r public.document_family_consent_requests%ROWTYPE;items jsonb:='[]'::jsonb;n integer:=0;last_id uuid;page_ids uuid[];request_identity uuid;
BEGIN
 PERFORM public.app_family_consent_admit(p_agency,p_member);
 IF p_document IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid consent page' USING ERRCODE='22023';END IF;
 SELECT COALESCE(array_agg(id ORDER BY id),ARRAY[]::uuid[])INTO page_ids FROM(SELECT id FROM public.document_family_consent_requests WHERE agency_id=p_agency AND document_id=p_document AND(p_after IS NULL OR id>p_after)ORDER BY id LIMIT p_limit+1)bounded;
 -- Resolve each visible request before class/policy/parent locks, matching the mutation and read protocol.
 FOREACH request_identity IN ARRAY COALESCE(page_ids[1:p_limit],ARRAY[]::uuid[])LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency::text||':family_consent:'||request_identity::text,0));
 END LOOP;
 i:=public.app_family_discovery_inventory(p_agency,p_document);IF i IS NULL THEN RETURN NULL;END IF;
 FOR r IN SELECT * FROM public.document_family_consent_requests WHERE agency_id=p_agency AND document_id=p_document AND id=ANY(page_ids)ORDER BY id LOOP
  n:=n+1;IF n<=p_limit THEN items:=items||jsonb_build_array(public.app_family_consent_projection(p_agency,r.id));last_id:=r.id;END IF;
 END LOOP;
 RETURN jsonb_build_object('items',items,'nextCursor',CASE WHEN n>p_limit THEN last_id::text END);
END $$;
REVOKE ALL ON FUNCTION public.app_family_discovery_inventory(uuid,uuid),public.app_family_plan_summary(public.document_family_disposition_plans,jsonb) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_read_document_family_plan_summary(uuid,uuid,uuid,uuid),public.app_list_document_family_plans(uuid,uuid,uuid,integer,uuid),public.app_list_document_family_consents(uuid,uuid,uuid,integer,uuid) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_read_document_family_plan_summary(uuid,uuid,uuid,uuid),public.app_list_document_family_plans(uuid,uuid,uuid,integer,uuid),public.app_list_document_family_consents(uuid,uuid,uuid,integer,uuid) TO ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text)RENAME TO ocs_audit_type_before_family_discovery;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type IN('document.family_plan.listed','document.family_plan.viewed','document.family_consent.listed') OR public.ocs_audit_type_before_family_discovery(p_event_type) $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_family_discovery(text)FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb)RENAME TO ocs_audit_shape_before_family_discovery;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type IN('document.family_plan.listed','document.family_plan.viewed','document.family_consent.listed') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_family_discovery(p_event_type,p_changes)END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_family_discovery(text,jsonb)FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb)RENAME TO ocs_audit_changes_before_family_discovery;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type IN('document.family_plan.listed','document.family_plan.viewed','document.family_consent.listed') THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_family_discovery(p_event_type,p_changes)END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_family_discovery(text,jsonb)FROM PUBLIC;
COMMIT;
