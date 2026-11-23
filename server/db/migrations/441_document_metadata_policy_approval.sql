BEGIN;
-- Explicit governance snapshots for both document classes, never terminal or effect authorization.
ALTER TABLE public.agency_retention_policy_approvals DROP CONSTRAINT agency_retention_policy_approvals_data_class_check;
ALTER TABLE public.agency_retention_policy_approvals ADD CONSTRAINT agency_retention_policy_approvals_data_class_check CHECK(data_class IN('document_blob','document_metadata'));

CREATE FUNCTION app_approve_document_retention_policy_for_class(
  p_agency_id uuid,p_draft_id uuid,p_expected_version integer,p_approval_id uuid,p_data_class text
) RETURNS TABLE(outcome text,approval_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; draft_row public.agency_retention_policy_drafts%ROWTYPE; approval_row public.agency_retention_policy_approvals%ROWTYPE;
BEGIN
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() OR actor_id IS NULL
    OR p_draft_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_approval_id IS NULL
    OR p_data_class IS NULL OR p_data_class NOT IN('document_blob','document_metadata')
    OR current_setting('transaction_isolation')<>'read committed' THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  PERFORM membership.id FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    JOIN public.auth_principals principal ON principal.id=membership.user_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active' AND principal.status='active'
    ORDER BY membership.id FOR SHARE OF membership,agency,principal;
  IF NOT FOUND THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  SELECT draft.* INTO draft_row FROM public.agency_retention_policy_drafts draft
    WHERE draft.agency_id=p_agency_id AND draft.id=p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF draft_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,NULL::jsonb; RETURN; END IF;
  IF draft_row.data_class<>p_data_class OR draft_row.retention_days IS NULL OR draft_row.legal_basis IS NULL THEN
    RETURN QUERY SELECT 'incomplete'::text,NULL::jsonb; RETURN;
  END IF;
  IF actor_id=draft_row.created_by OR actor_id=draft_row.updated_by THEN
    RETURN QUERY SELECT 'not_independent'::text,NULL::jsonb; RETURN;
  END IF;
  IF EXISTS(SELECT 1 FROM public.agency_retention_policy_approvals approval
    WHERE approval.agency_id=p_agency_id AND approval.draft_id=p_draft_id AND approval.policy_version=p_expected_version) THEN
    RETURN QUERY SELECT 'already_approved'::text,NULL::jsonb; RETURN;
  END IF;
  INSERT INTO public.agency_retention_policy_approvals(id,agency_id,draft_id,data_class,policy_version,retention_days,legal_basis,approved_by)
    VALUES(p_approval_id,p_agency_id,p_draft_id,draft_row.data_class,draft_row.version,draft_row.retention_days,draft_row.legal_basis,actor_id)
    RETURNING * INTO approval_row;
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
    VALUES(gen_random_uuid(),p_agency_id,actor_id,'agency.retention_policy.approved','agency_retention_policy_approval',approval_row.id,'success','{}'::jsonb,gen_random_uuid());
  RETURN QUERY SELECT 'approved'::text,jsonb_build_object(
    'id',approval_row.id,'draftId',approval_row.draft_id,'dataClass',approval_row.data_class,
    'policyVersion',approval_row.policy_version,'retentionDays',approval_row.retention_days,
    'legalBasis',approval_row.legal_basis,'approvedBy',approval_row.approved_by,
    'approvedAt',to_char(approval_row.approved_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END $$;

REVOKE ALL ON FUNCTION public.app_approve_document_retention_policy_for_class(uuid,uuid,integer,uuid,text) FROM PUBLIC,ocs_app,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;

CREATE FUNCTION public.app_approve_document_retention_policy(p_agency_id uuid,p_draft_id uuid,p_expected_version integer,p_approval_id uuid)
RETURNS TABLE(outcome text,approval_data jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE target_class text;
BEGIN
 IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM public.app_current_agency() THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb;RETURN;END IF;
 SELECT data_class INTO target_class FROM public.agency_retention_policy_drafts WHERE agency_id=p_agency_id AND id=p_draft_id;
 -- Admission remains enforced even for an absent or unsupported target, before disclosure.
 RETURN QUERY SELECT * FROM public.app_approve_document_retention_policy_for_class(p_agency_id,p_draft_id,p_expected_version,p_approval_id,CASE WHEN target_class='document_blob' THEN 'document_blob' ELSE 'document_metadata' END);
END $$;
CREATE OR REPLACE FUNCTION public.app_approve_document_blob_retention_policy(p_agency_id uuid,p_draft_id uuid,p_expected_version integer,p_approval_id uuid)
RETURNS TABLE(outcome text,approval_data jsonb) LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT * FROM public.app_approve_document_retention_policy_for_class(p_agency_id,p_draft_id,p_expected_version,p_approval_id,'document_blob')
$$;
REVOKE ALL ON FUNCTION public.app_approve_document_retention_policy(uuid,uuid,integer,uuid),public.app_approve_document_blob_retention_policy(uuid,uuid,integer,uuid) FROM PUBLIC,ocs_scanner,ocs_document_blob_retention_worker,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_approve_document_retention_policy(uuid,uuid,integer,uuid),public.app_approve_document_blob_retention_policy(uuid,uuid,integer,uuid) TO ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_metadata_policy;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type='agency.retention_policy.approved' OR public.ocs_audit_type_before_metadata_policy(p_event_type) $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_metadata_policy(text) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_metadata_policy;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type='agency.retention_policy.approved' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_metadata_policy(p_event_type,p_changes) END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_metadata_policy(text,jsonb) FROM PUBLIC;

ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_metadata_policy;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type='agency.retention_policy.approved' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_metadata_policy(p_event_type,p_changes) END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_metadata_policy(text,jsonb) FROM PUBLIC;

COMMENT ON TABLE public.agency_retention_policy_approvals IS 'Immutable independent Admin approval snapshots for explicit document_blob or document_metadata draft versions. No retention start, erasure or effect authorization.';
COMMIT;
