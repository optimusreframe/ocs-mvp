BEGIN;
-- Preserve the single-object protocol; historical families need their own reviewed lifecycle.
-- No new periods, worker activation, broad grants, row mutations or independent snapshot purge.

CREATE OR REPLACE FUNCTION public.app_lease_document_blob_deletion_intent(p_agency_id uuid,p_lease_seconds integer)
RETURNS TABLE(intent_id uuid,document_id uuid,document_version integer,storage_key text,object_version text,
  content_sha256 text,byte_size bigint,policy_version integer,attempt integer,lease_token uuid,lease_fence bigint,lease_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker_actor uuid; candidate record; leased record; now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_document_blob_retention_worker'
      AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900
    OR current_setting('ocs.actor_id',true) IS NULL THEN
    RAISE EXCEPTION 'document blob retention lease is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker_actor
  FROM public.document_blob_retention_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'document blob retention worker identity is not active' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active') THEN
    RETURN;
  END IF;

  PERFORM public.app_lock_storage_scope_retention(p_agency_id,'document_blob');
  IF NOT public.app_storage_scope_retention_unheld(p_agency_id,'document_blob') THEN RETURN; END IF;

  SELECT intent.id,intent.document_id,intent.document_version,intent.storage_key,intent.object_version,
    intent.content_sha256,intent.byte_size,intent.policy_version,intent.eligible_at,intent.created_at,intent.status
  INTO candidate
  FROM public.document_blob_deletion_intents intent
  JOIN public.documents document ON document.agency_id=intent.agency_id AND document.id=intent.document_id
    AND document.content_version=intent.document_version AND document.storage_key=intent.storage_key
    AND document.content_sha256=intent.content_sha256 AND document.byte_size=intent.byte_size
    AND document.status='archived' AND document.scan_status='clean'
  JOIN public.agency_retention_policy_drafts draft ON draft.agency_id=intent.agency_id
    AND draft.id=intent.policy_draft_id AND draft.data_class='document_blob' AND draft.version=intent.policy_version
    AND draft.retention_days=intent.policy_retention_days AND draft.legal_basis=intent.policy_legal_basis
  JOIN public.agency_retention_policy_approvals approval ON approval.agency_id=intent.agency_id
    AND approval.id=intent.policy_approval_id AND approval.draft_id=draft.id AND approval.data_class='document_blob'
    AND approval.policy_version=intent.policy_version AND approval.retention_days=intent.policy_retention_days
    AND approval.legal_basis=intent.policy_legal_basis
  WHERE intent.agency_id=p_agency_id AND (
      intent.status IN ('pending','retry_wait') OR
      (intent.status='leased' AND intent.lease_expires_at<=now_at))
    AND intent.eligible_at<=now_at AND (intent.retry_at IS NULL OR intent.retry_at<=now_at)
    AND intent.attempts<100
    -- The old one-object intent is not authority over a historical family or another resource.
    -- The caller already holds the document_blob class fence shared by reference writers/holds.
    AND NOT EXISTS (SELECT 1 FROM public.document_versions family
      WHERE family.agency_id=intent.agency_id AND family.document_id=intent.document_id
        AND (family.blob_ordinal<>1 OR family.storage_key IS DISTINCT FROM intent.storage_key
          OR family.content_sha256 IS DISTINCT FROM intent.content_sha256 OR family.byte_size IS DISTINCT FROM intent.byte_size))
    AND NOT EXISTS (SELECT 1 FROM public.documents other_document
      WHERE other_document.agency_id=intent.agency_id AND other_document.id<>intent.document_id
        AND md5(other_document.storage_key)=md5(intent.storage_key) AND other_document.storage_key=intent.storage_key)
    AND NOT EXISTS (SELECT 1 FROM public.document_versions other_artifact
      WHERE other_artifact.agency_id=intent.agency_id AND other_artifact.document_id<>intent.document_id
        AND md5(other_artifact.storage_key)=md5(intent.storage_key) AND other_artifact.storage_key=intent.storage_key)
    AND NOT EXISTS (SELECT 1 FROM public.claim_exports other_export
      WHERE other_export.agency_id=intent.agency_id
        AND md5(other_export.storage_key)=md5(intent.storage_key) AND other_export.storage_key=intent.storage_key)
  ORDER BY intent.eligible_at,intent.created_at,intent.id
  FOR UPDATE OF intent,document SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.document_blob_deletion_intents intent
  SET status='leased',version=intent.version+1,attempts=intent.attempts+1,
    lease_actor_id=worker_actor,lease_token=gen_random_uuid(),lease_fence=intent.lease_fence+1,
    lease_expires_at=now_at+(p_lease_seconds*interval '1 second'),updated_at=now_at
  WHERE intent.agency_id=p_agency_id AND intent.id=candidate.id
  RETURNING intent.id,intent.document_id,intent.document_version,intent.storage_key,intent.object_version,
    intent.content_sha256,intent.byte_size,intent.policy_version,intent.version,intent.attempts,intent.lease_token,
    intent.lease_fence,intent.lease_expires_at INTO leased;

  INSERT INTO public.document_blob_deletion_intent_events(event_id,agency_id,intent_id,actor_id,event_type,
    prior_status,next_status,intent_version,lease_fence,details)
  VALUES(gen_random_uuid(),p_agency_id,leased.id,worker_actor,'leased',candidate.status,'leased',leased.version,leased.lease_fence,
    jsonb_build_object('attempt',leased.attempts,'leaseExpiresAt',leased.lease_expires_at));

  RETURN QUERY SELECT leased.id,leased.document_id,leased.document_version,leased.storage_key,leased.object_version,
    leased.content_sha256,leased.byte_size,leased.policy_version,leased.attempts,leased.lease_token,
    leased.lease_fence,leased.lease_expires_at;
END
$$;
ALTER FUNCTION public.app_lease_document_blob_deletion_intent(uuid,integer) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_lease_document_blob_deletion_intent(uuid,integer) FROM PUBLIC,ocs_app,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_lease_document_blob_deletion_intent(uuid,integer) TO ocs_document_blob_retention_worker;


CREATE OR REPLACE FUNCTION public.app_begin_document_blob_removal_effect(
  p_agency_id uuid,p_intent_id uuid,p_lease_token uuid,p_lease_fence bigint
)
RETURNS TABLE(intent_id uuid,document_id uuid,document_version integer,storage_key text,object_version text,
  content_sha256 text,byte_size bigint,policy_version integer,lease_token uuid,lease_fence bigint,lease_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker_actor uuid;
BEGIN
  IF (session_user<>'ocs_document_blob_retention_worker'
      AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_intent_id IS NULL OR p_lease_token IS NULL OR p_lease_fence IS NULL OR p_lease_fence<1
    OR current_setting('ocs.actor_id',true) IS NULL THEN
    RAISE EXCEPTION 'document blob removal effect is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker_actor
  FROM public.document_blob_retention_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'document blob retention worker identity is not active' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active') THEN
    RETURN;
  END IF;

  PERFORM public.app_lock_storage_scope_retention(p_agency_id,'document_blob');
  IF NOT public.app_storage_scope_retention_unheld(p_agency_id,'document_blob') THEN RETURN; END IF;

  RETURN QUERY
  SELECT intent.id,intent.document_id,intent.document_version,intent.storage_key,intent.object_version,
    intent.content_sha256,intent.byte_size,intent.policy_version,intent.lease_token,intent.lease_fence,intent.lease_expires_at
  FROM public.document_blob_deletion_intents intent
  JOIN public.documents document ON document.agency_id=intent.agency_id AND document.id=intent.document_id
    AND document.content_version=intent.document_version AND document.storage_key=intent.storage_key
    AND document.content_sha256=intent.content_sha256 AND document.byte_size=intent.byte_size
    AND document.status='archived' AND document.scan_status='clean'
  JOIN public.agency_retention_policy_drafts draft ON draft.agency_id=intent.agency_id
    AND draft.id=intent.policy_draft_id AND draft.data_class='document_blob' AND draft.version=intent.policy_version
    AND draft.retention_days=intent.policy_retention_days AND draft.legal_basis=intent.policy_legal_basis
  JOIN public.agency_retention_policy_approvals approval ON approval.agency_id=intent.agency_id
    AND approval.id=intent.policy_approval_id AND approval.draft_id=draft.id AND approval.data_class='document_blob'
    AND approval.policy_version=intent.policy_version AND approval.retention_days=intent.policy_retention_days
    AND approval.legal_basis=intent.policy_legal_basis
  WHERE intent.agency_id=p_agency_id AND intent.id=p_intent_id AND intent.status='leased'
    AND intent.lease_actor_id=worker_actor AND intent.lease_token=p_lease_token AND intent.lease_fence=p_lease_fence
    AND intent.lease_expires_at>clock_timestamp() AND intent.removal_receipt IS NULL
    -- The old one-object intent is not authority over a historical family or another resource.
    -- The caller already holds the document_blob class fence shared by reference writers/holds.
    AND NOT EXISTS (SELECT 1 FROM public.document_versions family
      WHERE family.agency_id=intent.agency_id AND family.document_id=intent.document_id
        AND (family.blob_ordinal<>1 OR family.storage_key IS DISTINCT FROM intent.storage_key
          OR family.content_sha256 IS DISTINCT FROM intent.content_sha256 OR family.byte_size IS DISTINCT FROM intent.byte_size))
    AND NOT EXISTS (SELECT 1 FROM public.documents other_document
      WHERE other_document.agency_id=intent.agency_id AND other_document.id<>intent.document_id
        AND md5(other_document.storage_key)=md5(intent.storage_key) AND other_document.storage_key=intent.storage_key)
    AND NOT EXISTS (SELECT 1 FROM public.document_versions other_artifact
      WHERE other_artifact.agency_id=intent.agency_id AND other_artifact.document_id<>intent.document_id
        AND md5(other_artifact.storage_key)=md5(intent.storage_key) AND other_artifact.storage_key=intent.storage_key)
    AND NOT EXISTS (SELECT 1 FROM public.claim_exports other_export
      WHERE other_export.agency_id=intent.agency_id
        AND md5(other_export.storage_key)=md5(intent.storage_key) AND other_export.storage_key=intent.storage_key)
  FOR UPDATE OF intent,document;
END
$$;
ALTER FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) FROM PUBLIC,ocs_app,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) TO ocs_document_blob_retention_worker;

COMMENT ON FUNCTION public.app_lease_document_blob_deletion_intent(uuid,integer) IS 'Legacy single-object lease only: current approved policy and unheld class, no multiple observations, divergent historical artifact or foreign resource reference. Historical families require a separate lifecycle; no storage IO.';
COMMENT ON FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) IS 'Rechecks legacy single-object eligibility and all family/shared references under the existing class fence, retained through conditional storage CAS and receipt completion. No independent DocumentVersion purge.';
COMMIT;
