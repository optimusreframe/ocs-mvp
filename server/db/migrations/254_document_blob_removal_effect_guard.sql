BEGIN;

-- A lease is durable and short-lived, but its transaction ends before the
-- worker can call storage. This second gate starts the actual effect window:
-- it rechecks holds and source identity, then retains the tenant/class lock
-- through conditional storage CAS and receipt persistence in the caller's
-- transaction. No worker login, application route, or storage adapter is added.

CREATE FUNCTION public.app_begin_document_blob_removal_effect(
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
  FOR UPDATE OF intent,document;
END
$$;
ALTER FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) FROM PUBLIC,ocs_app,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) TO ocs_document_blob_retention_worker;

ALTER TABLE public.document_blob_deletion_intents
  ADD CONSTRAINT document_blob_removal_receipt_object_identity_check
  CHECK (removal_receipt IS NULL OR (
    removal_receipt->>'storageKey'=storage_key
    AND removal_receipt->>'byteSize'=byte_size::text
  ));

GRANT SELECT (removal_receipt) ON document_blob_deletion_intents TO ocs_backup_retention_guard;
GRANT UPDATE (retry_at,removal_receipt) ON document_blob_deletion_intents TO ocs_backup_retention_guard;

CREATE FUNCTION public.app_finish_document_blob_removal_effect(
  p_agency_id uuid,p_intent_id uuid,p_lease_token uuid,p_lease_fence bigint,
  p_outcome text,p_receipt jsonb DEFAULT NULL,p_retry_seconds integer DEFAULT NULL,p_reason text DEFAULT NULL
)
RETURNS TABLE(status text,version integer,retry_at timestamptz,removal_receipt jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker_actor uuid; current_intent record;
  next_status text; next_event text; safe_receipt jsonb; retry_time timestamptz;
  event_details jsonb; changed_status text; changed_version integer; changed_retry_at timestamptz; changed_receipt jsonb;
BEGIN
  IF (session_user<>'ocs_document_blob_retention_worker'
      AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_intent_id IS NULL OR p_lease_token IS NULL OR p_lease_fence IS NULL OR p_lease_fence<1
    OR current_setting('ocs.actor_id',true) IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('bytes_removed','retry_wait','reconcile_required') THEN
    RAISE EXCEPTION 'document blob removal outcome is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker_actor
  FROM public.document_blob_retention_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'document blob retention worker identity is not active' USING ERRCODE='42501';
  END IF;

  -- The effect guard and this receipt transition must execute in one caller
  -- transaction. Reacquiring the xact lock is reentrant; a later transaction
  -- still cannot complete while a new hold is active.
  PERFORM public.app_lock_storage_scope_retention(p_agency_id,'document_blob');
  IF NOT public.app_storage_scope_retention_unheld(p_agency_id,'document_blob') THEN
    RAISE EXCEPTION 'document blob removal is blocked by an active retention hold' USING ERRCODE='55000';
  END IF;

  SELECT intent.id,intent.status,intent.version,intent.lease_actor_id,intent.lease_token,intent.lease_fence,intent.lease_expires_at,
    intent.storage_key,intent.object_version,intent.content_sha256,intent.byte_size
  INTO current_intent FROM public.document_blob_deletion_intents intent
  WHERE intent.agency_id=p_agency_id AND intent.id=p_intent_id AND intent.status='leased'
    AND intent.lease_actor_id=worker_actor AND intent.lease_token=p_lease_token AND intent.lease_fence=p_lease_fence
    AND intent.lease_expires_at>clock_timestamp()
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF p_outcome='bytes_removed' THEN
    IF p_receipt IS NULL OR jsonb_typeof(p_receipt)<>'object'
      OR p_receipt->>'intentId' IS DISTINCT FROM current_intent.id::text
      OR p_receipt->>'storageKey' IS DISTINCT FROM current_intent.storage_key
      OR p_receipt->>'objectVersion' IS DISTINCT FROM current_intent.object_version
      OR p_receipt->>'contentSha256' IS DISTINCT FROM current_intent.content_sha256
      OR p_receipt->>'byteSize' IS DISTINCT FROM current_intent.byte_size::text
      OR p_receipt->>'deleted' IS DISTINCT FROM 'true'
      OR coalesce(p_receipt->>'receiptId','') !~ '^[A-Za-z0-9_-]{1,128}$'
      OR coalesce(p_receipt->>'deletedAt','') !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$' THEN
      RAISE EXCEPTION 'document blob removal receipt does not match its immutable object snapshot' USING ERRCODE='22023';
    END IF;
    BEGIN
      PERFORM (p_receipt->>'deletedAt')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'document blob removal receipt timestamp is invalid' USING ERRCODE='22023';
    END;
    safe_receipt:=jsonb_build_object('intentId',current_intent.id::text,'storageKey',current_intent.storage_key,
      'objectVersion',current_intent.object_version,'contentSha256',current_intent.content_sha256,
      'byteSize',current_intent.byte_size,'deleted',true,'receiptId',p_receipt->>'receiptId','deletedAt',p_receipt->>'deletedAt');
    next_status:='bytes_removed';next_event:='bytes_removed';retry_time:=NULL;
  ELSIF p_outcome='retry_wait' THEN
    IF p_receipt IS NOT NULL OR p_retry_seconds IS NULL OR p_retry_seconds NOT BETWEEN 30 AND 86400
      OR p_reason IS NULL OR p_reason NOT IN ('storage_unavailable','rate_limited','temporary_failure') THEN
      RAISE EXCEPTION 'document blob retry outcome is invalid' USING ERRCODE='22023';
    END IF;
    safe_receipt:=NULL;next_status:='retry_wait';next_event:='retry_scheduled';
    retry_time:=clock_timestamp()+(p_retry_seconds*interval '1 second');
    event_details:=jsonb_build_object('reason',p_reason,'retryAt',retry_time);
  ELSE
    IF p_receipt IS NOT NULL OR p_retry_seconds IS NOT NULL
      OR p_reason IS NULL OR p_reason NOT IN ('object_changed','ambiguous_storage_result','receipt_unavailable') THEN
      RAISE EXCEPTION 'document blob reconciliation outcome is invalid' USING ERRCODE='22023';
    END IF;
    safe_receipt:=NULL;next_status:='reconcile_required';next_event:='reconciliation_required';retry_time:=NULL;
    event_details:=jsonb_build_object('reason',p_reason);
  END IF;

  IF next_status='bytes_removed' THEN event_details:='{}'::jsonb; END IF;

  -- Insert the immutable event before updating the intent. This lets the
  -- required-event constraint remain correct even when callers use the
  -- default immediate constraint mode.
  INSERT INTO public.document_blob_deletion_intent_events(event_id,agency_id,intent_id,actor_id,event_type,
    prior_status,next_status,intent_version,lease_fence,details)
  VALUES(gen_random_uuid(),p_agency_id,p_intent_id,worker_actor,next_event,'leased',next_status,current_intent.version+1,p_lease_fence,event_details);

  UPDATE public.document_blob_deletion_intents intent SET status=next_status,version=intent.version+1,
    lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,retry_at=retry_time,removal_receipt=safe_receipt
  WHERE intent.agency_id=p_agency_id AND intent.id=p_intent_id
  RETURNING intent.status,intent.version,intent.retry_at,intent.removal_receipt
  INTO changed_status,changed_version,changed_retry_at,changed_receipt;

  RETURN QUERY SELECT changed_status,changed_version,changed_retry_at,changed_receipt;
END
$$;
ALTER FUNCTION public.app_finish_document_blob_removal_effect(uuid,uuid,uuid,bigint,text,jsonb,integer,text) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_finish_document_blob_removal_effect(uuid,uuid,uuid,bigint,text,jsonb,integer,text) FROM PUBLIC,ocs_app,ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION public.app_finish_document_blob_removal_effect(uuid,uuid,uuid,bigint,text,jsonb,integer,text) TO ocs_document_blob_retention_worker;

COMMENT ON FUNCTION public.app_begin_document_blob_removal_effect(uuid,uuid,uuid,bigint) IS
  'Starts a hold-aware transaction-bound effect window for one exact leased archived blob. Callers must keep this database transaction open through conditional storage CAS and receipt completion.';
COMMENT ON FUNCTION public.app_finish_document_blob_removal_effect(uuid,uuid,uuid,bigint,text,jsonb,integer,text) IS
  'Records only minimized, lease-fenced conditional-delete outcomes; callers must invoke it in the same transaction as the effect guard so the tenant/class lock spans storage CAS and receipt persistence.';

COMMIT;
