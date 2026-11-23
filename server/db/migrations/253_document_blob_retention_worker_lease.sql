BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_document_blob_retention_worker') THEN
    CREATE ROLE ocs_document_blob_retention_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE ocs_document_blob_retention_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_document_blob_retention_worker;

CREATE TABLE document_blob_retention_worker_identities (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  db_role name NOT NULL,
  worker_actor_id uuid NOT NULL CHECK (worker_actor_id='00000000-0000-4000-8000-000000000019'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,db_role),
  UNIQUE (agency_id,worker_actor_id)
);
ALTER TABLE document_blob_retention_worker_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_blob_retention_worker_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_blob_retention_worker_identities
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON document_blob_retention_worker_identities FROM PUBLIC,ocs_app,ocs_document_blob_retention_worker;
GRANT SELECT (agency_id,db_role,worker_actor_id,status)
  ON document_blob_retention_worker_identities TO ocs_backup_retention_guard;
GRANT UPDATE (status) ON document_blob_retention_worker_identities TO ocs_backup_retention_guard;

-- The transition role owns one narrow lease function. It has no login, no
-- BYPASSRLS, and no direct access to document bytes or any storage provider.
GRANT SELECT (id,status) ON agencies TO ocs_backup_retention_guard;
GRANT SELECT (agency_id,id,document_id,document_version,storage_key,object_version,content_sha256,byte_size,
  policy_draft_id,policy_version,policy_retention_days,policy_legal_basis,policy_approval_id,eligible_at,
  retry_at,created_at,status,version,attempts,lease_actor_id,lease_token,lease_fence,lease_expires_at)
  ON document_blob_deletion_intents TO ocs_backup_retention_guard;
GRANT UPDATE (status,version,attempts,lease_actor_id,lease_token,lease_fence,lease_expires_at,updated_at)
  ON document_blob_deletion_intents TO ocs_backup_retention_guard;
GRANT INSERT (event_id,agency_id,intent_id,actor_id,event_type,prior_status,next_status,intent_version,lease_fence,details)
  ON document_blob_deletion_intent_events TO ocs_backup_retention_guard;
GRANT SELECT (agency_id,intent_id,event_type,prior_status,next_status,intent_version)
  ON document_blob_deletion_intent_events TO ocs_backup_retention_guard;
GRANT SELECT (agency_id,intent_id,event_type,prior_status,next_status,intent_version)
  ON document_blob_deletion_intent_events TO ocs_backup_retention_check;
GRANT SELECT (agency_id,id,claim_id,content_version,storage_key,content_sha256,byte_size,status,scan_status)
  ON documents TO ocs_backup_retention_guard;
GRANT UPDATE (updated_at) ON documents TO ocs_backup_retention_guard;
GRANT SELECT (agency_id,id,data_class,retention_days,legal_basis,version)
  ON agency_retention_policy_drafts TO ocs_backup_retention_guard;
GRANT SELECT (agency_id,id,draft_id,data_class,policy_version,retention_days,legal_basis)
  ON agency_retention_policy_approvals TO ocs_backup_retention_guard;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_backup_retention_guard;

CREATE OR REPLACE FUNCTION public.require_document_blob_deletion_intent_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE expected_event text;
BEGIN
  expected_event:=CASE NEW.status
    WHEN 'pending' THEN 'created'
    WHEN 'leased' THEN 'leased'
    WHEN 'retry_wait' THEN 'retry_scheduled'
    WHEN 'reconcile_required' THEN 'reconciliation_required'
    WHEN 'bytes_removed' THEN 'bytes_removed'
    WHEN 'metadata_redacted' THEN 'metadata_redacted'
    WHEN 'cancelled' THEN 'cancelled'
  END;
  IF NOT EXISTS(SELECT 1 FROM public.document_blob_deletion_intent_events event
    WHERE event.agency_id=NEW.agency_id AND event.intent_id=NEW.id
      AND event.intent_version=NEW.version AND event.next_status=NEW.status
      AND event.event_type=expected_event
      AND ((TG_OP='INSERT' AND event.prior_status IS NULL)
        OR (TG_OP='UPDATE' AND event.prior_status=OLD.status))) THEN
    RAISE EXCEPTION 'document blob deletion intent transition requires its matching immutable event' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END
$$;
ALTER FUNCTION public.require_document_blob_deletion_intent_event() OWNER TO ocs_backup_retention_check;
REVOKE ALL ON FUNCTION public.require_document_blob_deletion_intent_event() FROM PUBLIC,ocs_app,ocs_document_blob_retention_worker;

-- The nested guard calls are harmless on their own and still serialize by the
-- same tenant/class advisory key used by hold creation/release. The worker
-- cannot invoke the lock or hold-probe helpers directly.
CREATE OR REPLACE FUNCTION public.app_lock_storage_scope_retention(p_agency_id uuid,p_data_class text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
BEGIN
  IF session_user NOT IN ('ocs_admin','ocs_document_blob_retention_worker')
    AND current_setting('role',true) IS DISTINCT FROM 'ocs_backup_retention_guard'
    AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker' THEN
    RAISE EXCEPTION 'storage retention guard is not authorized' USING ERRCODE='42501';
  END IF;
  IF p_agency_id IS NULL OR p_data_class NOT IN ('document_blob','claim_export') THEN
    RAISE EXCEPTION 'storage retention scope is invalid' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_data_class,0));
END
$$;
ALTER FUNCTION public.app_lock_storage_scope_retention(uuid,text) OWNER TO ocs_backup_retention_guard;
REVOKE ALL ON FUNCTION public.app_lock_storage_scope_retention(uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_lock_storage_scope_retention(uuid,text) TO ocs_backup_retention_guard,ocs_admin;

CREATE OR REPLACE FUNCTION public.app_storage_scope_retention_unheld(p_agency_id uuid,p_data_class text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
BEGIN
  IF session_user NOT IN ('ocs_admin','ocs_document_blob_retention_worker')
    AND current_setting('role',true) IS DISTINCT FROM 'ocs_backup_retention_guard'
    AND current_setting('role',true) IS DISTINCT FROM 'ocs_document_blob_retention_worker' THEN
    RAISE EXCEPTION 'storage retention guard is not authorized' USING ERRCODE='42501';
  END IF;
  IF p_agency_id IS NULL OR p_data_class NOT IN ('document_blob','claim_export') THEN
    RAISE EXCEPTION 'storage retention scope is invalid' USING ERRCODE='22023';
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM public.agency_retention_holds hold
    WHERE hold.agency_id=p_agency_id AND hold.data_class=p_data_class AND hold.status='active');
END
$$;
ALTER FUNCTION public.app_storage_scope_retention_unheld(uuid,text) OWNER TO ocs_backup_retention_check;
REVOKE ALL ON FUNCTION public.app_storage_scope_retention_unheld(uuid,text) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_storage_scope_retention_unheld(uuid,text) TO ocs_backup_retention_guard,ocs_admin;

CREATE FUNCTION public.app_lease_document_blob_deletion_intent(p_agency_id uuid,p_lease_seconds integer)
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

COMMENT ON TABLE document_blob_retention_worker_identities IS
  'Privately provisioned tenant-to-database-role mapping for the disabled document blob retention lease capability.';
COMMENT ON FUNCTION public.app_lease_document_blob_deletion_intent(uuid,integer) IS
  'Leases one eligible archived clean blob only while its exact tenant document_blob class is unheld and its approved policy snapshot remains current. Does not read or delete storage bytes.';

COMMIT;
