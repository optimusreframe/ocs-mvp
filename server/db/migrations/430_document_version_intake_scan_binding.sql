BEGIN;
ALTER TABLE documents ADD COLUMN scan_artifact_id uuid;
GRANT SELECT(media_type,scan_artifact_id) ON documents TO ocs_scanner_transition;
GRANT UPDATE(scan_artifact_id) ON documents TO ocs_scanner_transition;
GRANT SELECT(agency_id,id,document_id,blob_ordinal,storage_key,content_sha256,byte_size,media_type) ON document_versions TO ocs_scanner_transition;
CREATE TABLE document_version_scan_results(
 agency_id uuid NOT NULL REFERENCES agencies(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 document_id uuid NOT NULL,
 artifact_id uuid NOT NULL,
 lease_token uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN('clean','rejected','unavailable')),
 reason text CHECK(reason IS NULL OR length(reason)<=120),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,id), UNIQUE(agency_id,lease_token),
 FOREIGN KEY(agency_id,document_id) REFERENCES documents(agency_id,id) ON DELETE CASCADE,
 FOREIGN KEY(agency_id,artifact_id) REFERENCES document_versions(agency_id,id) ON DELETE CASCADE
);
ALTER TABLE document_version_scan_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_version_scan_results FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_version_scan_results USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON document_version_scan_results FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON document_version_scan_results TO ocs_scanner_transition;
GRANT SELECT ON document_version_scan_results TO ocs_backup_retention_guard;
CREATE TRIGGER document_version_scan_result_immutable BEFORE UPDATE OR DELETE ON document_version_scan_results FOR EACH ROW EXECUTE FUNCTION guard_document_version_artifact_immutable();
CREATE TABLE document_version_receive_receipts(
 agency_id uuid NOT NULL REFERENCES agencies(id),actor_id uuid NOT NULL,key_hash text NOT NULL CHECK(key_hash~'^[a-f0-9]{64}$'),
 request_hash text NOT NULL CHECK(request_hash~'^[a-f0-9]{64}$'),document_id uuid NOT NULL,artifact_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE document_version_receive_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_version_receive_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_version_receive_receipts USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
REVOKE ALL ON document_version_receive_receipts FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON document_version_receive_receipts TO ocs_app;
CREATE FUNCTION guard_document_version_receive_receipt() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'Document version receipts are immutable' USING ERRCODE='42501'; END $$;
REVOKE ALL ON FUNCTION guard_document_version_receive_receipt() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE TRIGGER document_version_receive_receipt_immutable BEFORE UPDATE OR DELETE ON document_version_receive_receipts FOR EACH ROW EXECUTE FUNCTION guard_document_version_receive_receipt();
CREATE FUNCTION reset_document_artifact_scan() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user='ocs_app' AND (TG_OP='INSERT' AND NEW.scan_artifact_id IS NOT NULL OR TG_OP='UPDATE' AND NEW.scan_artifact_id IS DISTINCT FROM OLD.scan_artifact_id) THEN
  RAISE EXCEPTION 'Web application cannot bind artifact scan results' USING ERRCODE='42501';
 END IF;
 IF TG_OP='UPDATE' AND (NEW.storage_key,NEW.content_sha256,NEW.byte_size,NEW.media_type) IS DISTINCT FROM (OLD.storage_key,OLD.content_sha256,OLD.byte_size,OLD.media_type) THEN
  NEW.scan_artifact_id:=NULL;NEW.scan_lease_token:=NULL;NEW.scan_lease_until:=NULL;NEW.scan_retry_after:=NULL;NEW.scan_attempts:=0;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION reset_document_artifact_scan() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE TRIGGER a_document_artifact_scan_reset BEFORE INSERT OR UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION reset_document_artifact_scan();


CREATE OR REPLACE FUNCTION enforce_scanner_document_transition() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
  BEGIN
    IF current_user='ocs_app' THEN
      IF TG_OP='INSERT' THEN
        IF NOT (
          (NEW.status='metadata_only' AND NEW.scan_status='not_uploaded' AND NEW.visibility='internal') OR
          (NEW.document_type IN ('policy_source','generated_template') AND NEW.status='quarantined' AND NEW.scan_status='pending'
            AND NEW.visibility='internal' AND NEW.classification='internal'
            AND NEW.storage_key IS NOT NULL AND NEW.content_sha256 IS NOT NULL AND NEW.byte_size>0)
        ) THEN
          RAISE EXCEPTION 'web application may register metadata only or approved private quarantined content'
            USING ERRCODE='42501';
        END IF;
      ELSE
        IF NEW.scan_status IN ('clean','rejected') OR NEW.status='available_internal' THEN
          IF NOT (
            OLD.status='available_internal' AND OLD.scan_status='clean'
            AND NEW.status='archived' AND NEW.scan_status='clean'
            AND OLD.visibility='internal' AND NEW.visibility='internal'
            AND NEW.storage_key IS NOT DISTINCT FROM OLD.storage_key
            AND NEW.content_sha256 IS NOT DISTINCT FROM OLD.content_sha256
            AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
            AND NEW.file_name IS NOT DISTINCT FROM OLD.file_name
            AND NEW.media_type IS NOT DISTINCT FROM OLD.media_type
            AND NEW.document_type IS NOT DISTINCT FROM OLD.document_type
            AND NEW.classification IS NOT DISTINCT FROM OLD.classification
            AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
            AND NEW.claim_id IS NOT DISTINCT FROM OLD.claim_id
            AND NEW.property_id IS NOT DISTINCT FROM OLD.property_id
            AND NEW.policy_id IS NOT DISTINCT FROM OLD.policy_id
            AND NEW.policyholder_id IS NOT DISTINCT FROM OLD.policyholder_id
          ) AND NOT (
            OLD.status='archived' AND OLD.scan_status='clean'
            AND NEW.status='available_internal' AND NEW.scan_status='clean'
            AND OLD.visibility='internal' AND NEW.visibility='internal'
            AND NEW.storage_key IS NOT DISTINCT FROM OLD.storage_key
            AND NEW.content_sha256 IS NOT DISTINCT FROM OLD.content_sha256
            AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
            AND NEW.file_name IS NOT DISTINCT FROM OLD.file_name
            AND NEW.media_type IS NOT DISTINCT FROM OLD.media_type
            AND NEW.document_type IS NOT DISTINCT FROM OLD.document_type
            AND NEW.classification IS NOT DISTINCT FROM OLD.classification
            AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
            AND NEW.claim_id IS NOT DISTINCT FROM OLD.claim_id
            AND NEW.property_id IS NOT DISTINCT FROM OLD.property_id
            AND NEW.policy_id IS NOT DISTINCT FROM OLD.policy_id
            AND NEW.policyholder_id IS NOT DISTINCT FROM OLD.policyholder_id
          ) THEN
            RAISE EXCEPTION 'web application cannot set scanner results or restore unverified content'
              USING ERRCODE='42501';
          END IF;
        END IF;
        IF NEW.scan_status<>OLD.scan_status AND NOT (
          (OLD.scan_status='not_uploaded' AND NEW.scan_status='pending' AND NEW.status='quarantined') OR
          (OLD.status IN('available_internal','quarantined') AND OLD.visibility='internal' AND NEW.visibility='internal'
           AND OLD.document_type NOT IN('policy_source','generated_template')
           AND NEW.status='quarantined' AND NEW.scan_status='pending'
           AND NEW.storage_key IS NOT NULL AND NEW.content_sha256 IS NOT NULL AND NEW.byte_size>0
           AND (NEW.storage_key,NEW.content_sha256,NEW.byte_size,NEW.media_type) IS DISTINCT FROM (OLD.storage_key,OLD.content_sha256,OLD.byte_size,OLD.media_type)
           AND (NEW.file_name,NEW.media_type,NEW.document_type,NEW.classification,NEW.client_id,NEW.claim_id,NEW.property_id,NEW.policy_id,NEW.policyholder_id)
             IS NOT DISTINCT FROM (OLD.file_name,OLD.media_type,OLD.document_type,OLD.classification,OLD.client_id,OLD.claim_id,OLD.property_id,OLD.policy_id,OLD.policyholder_id))
        ) THEN
          RAISE EXCEPTION 'web application cannot change scan state' USING ERRCODE='42501';
        END IF;
      END IF;
    END IF;
    IF current_user='ocs_scanner' THEN
      IF TG_OP='INSERT' OR OLD.agency_id<>NEW.agency_id OR OLD.status<>'quarantined' OR OLD.scan_status<>'pending' THEN
        RAISE EXCEPTION 'scanner may update only pending quarantined content' USING ERRCODE='42501';
      END IF;
      IF NOT ((NEW.status='quarantined' AND NEW.scan_status IN ('pending','rejected')) OR
              (NEW.status='available_internal' AND NEW.scan_status='clean')) THEN
        RAISE EXCEPTION 'scanner transition is not allowed' USING ERRCODE='42501';
      END IF;
    END IF;
    RETURN NEW;
  END
  $$;


-- Keep the reviewed identity/expiry transitions private behind artifact binding.
ALTER FUNCTION app_lease_document_scan_job(uuid,uuid,integer) RENAME TO lease_document_scan_job_unbound_private;
REVOKE ALL ON FUNCTION lease_document_scan_job_unbound_private(uuid,uuid,integer) FROM PUBLIC,ocs_app,ocs_scanner;
ALTER FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) RENAME TO finish_document_scan_unbound_private;
REVOKE ALL ON FUNCTION finish_document_scan_unbound_private(uuid,uuid,uuid,text,text,text) FROM PUBLIC,ocs_app,ocs_scanner;
CREATE FUNCTION app_lease_document_scan_job(p_agency_id uuid,p_document_id uuid,p_lease_seconds integer)
RETURNS TABLE(id uuid,storage_key text,content_sha256 text,byte_size bigint,scan_attempts integer,lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE leased record; artifact uuid;
BEGIN
 SELECT * INTO leased FROM public.lease_document_scan_job_unbound_private(p_agency_id,p_document_id,p_lease_seconds);
 IF leased.id IS NULL THEN RETURN; END IF;
 SELECT v.id INTO artifact FROM public.document_versions v JOIN public.documents d ON d.agency_id=v.agency_id AND d.id=v.document_id
 WHERE v.agency_id=p_agency_id AND v.document_id=leased.id AND v.storage_key=d.storage_key AND v.content_sha256=d.content_sha256 AND v.byte_size=d.byte_size AND v.media_type=d.media_type
 ORDER BY v.blob_ordinal DESC LIMIT 1;
 IF artifact IS NULL THEN RAISE EXCEPTION 'Current binary artifact is not observed' USING ERRCODE='42501'; END IF;
 UPDATE public.documents SET scan_artifact_id=artifact WHERE agency_id=p_agency_id AND documents.id=leased.id;
 RETURN QUERY SELECT leased.id,leased.storage_key,leased.content_sha256,leased.byte_size,leased.scan_attempts,leased.lease_token;
END $$;
ALTER FUNCTION app_lease_document_scan_job(uuid,uuid,integer) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_lease_document_scan_job(uuid,uuid,integer) FROM PUBLIC,ocs_app,ocs_scanner;
GRANT EXECUTE ON FUNCTION app_lease_document_scan_job(uuid,uuid,integer) TO ocs_scanner;
CREATE FUNCTION app_finish_document_scan_fenced(p_agency_id uuid,p_document_id uuid,p_lease_token uuid,p_content_sha256 text,p_outcome text,p_reason text)
RETURNS TABLE(status text,retry_after_seconds integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE bound uuid; latest uuid; finished record;
BEGIN
 -- Identity/tenant validation happens even when a stale artifact would lose.
 IF p_document_id IS NULL OR p_lease_token IS NULL OR p_content_sha256 IS NULL OR p_content_sha256 !~ '^[0-9a-f]{64}$' OR p_outcome IS NULL OR p_outcome NOT IN('clean','rejected','unavailable') OR coalesce(length(p_reason),0)>120 OR (session_user<>'ocs_scanner' AND current_setting('role',true) IS DISTINCT FROM 'ocs_scanner') OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() THEN
  RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.document_scan_worker_identities i WHERE i.agency_id=p_agency_id AND i.db_role=session_user AND i.status='active' AND i.worker_actor_id::text=current_setting('ocs.actor_id',true) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'scanner worker identity is not active' USING ERRCODE='42501'; END IF;
 SELECT d.scan_artifact_id INTO bound FROM public.documents d WHERE d.agency_id=p_agency_id AND d.id=p_document_id FOR UPDATE;
 SELECT v.id INTO latest FROM public.document_versions v JOIN public.documents d ON d.agency_id=v.agency_id AND d.id=v.document_id
 WHERE v.agency_id=p_agency_id AND v.document_id=p_document_id AND v.storage_key=d.storage_key AND v.content_sha256=d.content_sha256 AND v.byte_size=d.byte_size AND v.media_type=d.media_type ORDER BY v.blob_ordinal DESC LIMIT 1;
 IF bound IS NULL OR bound IS DISTINCT FROM latest THEN RETURN QUERY SELECT 'lease_lost'::text,NULL::integer;RETURN;END IF;
 SELECT * INTO finished FROM public.finish_document_scan_unbound_private(p_agency_id,p_document_id,p_lease_token,p_content_sha256,p_outcome,p_reason);
 IF finished.status IN('clean','rejected','unavailable') THEN
  INSERT INTO public.document_version_scan_results(agency_id,document_id,artifact_id,lease_token,outcome,reason)VALUES(p_agency_id,p_document_id,bound,p_lease_token,p_outcome,p_reason);
 END IF;
 RETURN QUERY SELECT finished.status,finished.retry_after_seconds;
END $$;
ALTER FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) FROM PUBLIC,ocs_app,ocs_scanner;
GRANT EXECUTE ON FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) TO ocs_scanner;
COMMENT ON TABLE document_version_scan_results IS 'Private immutable observed scanner decisions bound to an exact artifact and lease. No legacy AV backfill; does not certify production antivirus effectiveness.';
COMMENT ON TABLE document_version_receive_receipts IS 'Minimal immutable durable nonce outcomes for version receive. Spent identity survives target erasure, matching metadata creation receipts: no target or actor FK, payload, new expiry or purge approval.';
COMMIT;
