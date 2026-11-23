BEGIN;

-- Keep document event versions in the reviewed audit allowlist. Legacy event
-- shapes remain accepted so existing audit rows and installations stay valid.
CREATE OR REPLACE FUNCTION ocs_audit_document_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT LIKE 'document.%' AND p_event_type NOT LIKE 'policy.document.%' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'document.claim_linked' THEN RETURN actual_keys=ARRAY['claimId','draftId','source']::text[];
    WHEN 'document.content_downloaded' THEN RETURN actual_keys=ARRAY['byteSize','version']::text[];
    WHEN 'document.content_integrity_failed' THEN RETURN actual_keys=ARRAY['version']::text[];
    WHEN 'document.content_quarantined' THEN RETURN actual_keys IN (ARRAY['byteSize','scanStatus','status']::text[],ARRAY['byteSize','scanStatus','status','version']::text[]);
    WHEN 'document.metadata_registered' THEN RETURN actual_keys IN (ARRAY['status','visibility']::text[],ARRAY['status','version','visibility']::text[]);
    WHEN 'document.metadata_archived' THEN RETURN actual_keys IN (ARRAY['changedFields','previousStatus','status','visibility']::text[],ARRAY['changedFields','previousStatus','status','version','visibility']::text[]);
    WHEN 'document.metadata_restored' THEN RETURN actual_keys IN (ARRAY['changedFields','previousStatus','status','visibility']::text[],ARRAY['changedFields','previousStatus','status','version','visibility']::text[]);
    WHEN 'document.metadata_updated' THEN RETURN actual_keys IN (ARRAY['changedFields','previousStatus','status','visibility']::text[],ARRAY['changedFields','previousStatus','status','version','visibility']::text[]);
    WHEN 'document.policy_linked' THEN RETURN actual_keys=ARRAY['draftId','policyId','source']::text[];
    WHEN 'document.property_linked' THEN RETURN actual_keys=ARRAY['draftId','propertyId','source']::text[];
    WHEN 'document.published' THEN RETURN actual_keys IN (ARRAY['policyholderId','visibility','visibilityRevision']::text[],ARRAY['policyholderId','version','visibility','visibilityRevision']::text[]);
    WHEN 'document.publication_revoked' THEN RETURN actual_keys IN (ARRAY['policyholderId','visibility','visibilityRevision']::text[],ARRAY['policyholderId','version','visibility','visibilityRevision']::text[]);
    WHEN 'document.template_artifact.generated' THEN RETURN actual_keys IN (ARRAY['byteSize','claimVersion','pageCount','scanStatus','templateDraftId','templateVersion']::text[],ARRAY['byteSize','claimVersion','pageCount','scanStatus','templateDraftId','templateVersion','version']::text[]);
    WHEN 'document.scan_clean' THEN RETURN actual_keys IN (ARRAY['attempt']::text[],ARRAY['attempt','version']::text[]);
    WHEN 'document.scan_rejected' THEN RETURN actual_keys IN (ARRAY['attempt','reason']::text[],ARRAY['attempt','reason','version']::text[]);
    WHEN 'document.scan_unavailable' THEN RETURN actual_keys IN (ARRAY['attempt','reason','retryAfterSeconds']::text[],ARRAY['attempt','reason','retryAfterSeconds','version']::text[]);
    WHEN 'policy.document.content_downloaded' THEN RETURN actual_keys=ARRAY['byteSize','version']::text[];
    WHEN 'policy.document.content_quarantined' THEN RETURN actual_keys IN (ARRAY['byteSize','scanStatus','status']::text[],ARRAY['byteSize','scanStatus','status','version']::text[]);
    WHEN 'policy.document.metadata_registered' THEN RETURN actual_keys IN (ARRAY['scanStatus','status']::text[],ARRAY['scanStatus','status','version']::text[]);
    WHEN 'policy.document.metadata_archived' THEN RETURN actual_keys IN (ARRAY['changedFields','scanStatus','status','visibility']::text[],ARRAY['changedFields','scanStatus','status','version','visibility']::text[]);
    WHEN 'policy.document.metadata_restored' THEN RETURN actual_keys IN (ARRAY['changedFields','scanStatus','status','visibility']::text[],ARRAY['changedFields','scanStatus','status','version','visibility']::text[]);
    WHEN 'policy.document.metadata_updated' THEN RETURN actual_keys IN (ARRAY['changedFields','scanStatus','status','visibility']::text[],ARRAY['changedFields','scanStatus','status','version','visibility']::text[]);
    ELSE RETURN false;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_document_shape_is_safe(text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'claim_export.created' THEN RETURN actual_keys=ARRAY['byteSize','claimCount','expiresAt']::text[];
    WHEN 'claim_export.downloaded' THEN RETURN actual_keys=ARRAY['byteSize','claimCount']::text[];
    WHEN 'claim_export.expired' THEN RETURN actual_keys=ARRAY['claimCount','status']::text[];
    WHEN 'claim_export.revoked' THEN RETURN actual_keys=ARRAY['claimCount','status']::text[];
    WHEN 'agency.created' THEN RETURN actual_keys=ARRAY['source']::text[];
    WHEN 'document.scan_clean' THEN RETURN actual_keys IN (ARRAY['attempt']::text[],ARRAY['attempt','version']::text[]);
    WHEN 'document.scan_rejected' THEN RETURN actual_keys IN (ARRAY['attempt','reason']::text[],ARRAY['attempt','reason','version']::text[]);
    WHEN 'document.scan_unavailable' THEN RETURN actual_keys IN (ARRAY['attempt','reason','retryAfterSeconds']::text[],ARRAY['attempt','reason','retryAfterSeconds','version']::text[]);
    WHEN 'policy.extraction_job.leased' THEN RETURN actual_keys=ARRAY['attempt','status']::text[];
    WHEN 'policy.extraction_job.lease_reclaimed' THEN RETURN actual_keys=ARRAY['attempt','status']::text[];
    WHEN 'policy.extraction_draft.created' THEN RETURN actual_keys=ARRAY['sourceMethod','status']::text[] OR actual_keys=ARRAY['candidateFields','documentId','sourceMethod']::text[];
    WHEN 'policy.extraction_job.succeeded' THEN RETURN actual_keys=ARRAY['attempt','draftId','model','provider','status','version']::text[];
    WHEN 'policy.extraction_job.retry_scheduled' THEN RETURN actual_keys=ARRAY['attempt','failureCode','retryAfterSeconds','status']::text[];
    WHEN 'policy.extraction_job.failed' THEN RETURN actual_keys=ARRAY['attempt','failureCode','status']::text[] OR actual_keys=ARRAY['attempt','failureCode','retryAfterSeconds','status']::text[];
    ELSE RETURN true;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;

-- Each terminal scanner state records the content version it produced. A
-- rejected scan is a state transition too, so it advances the version. An
-- unavailable scan does not change bytes or their review state and keeps the
-- existing version marker.
CREATE OR REPLACE FUNCTION app_finish_document_scan(
  p_agency_id uuid,
  p_document_id uuid,
  p_lease_token uuid,
  p_content_sha256 text,
  p_outcome text,
  p_reason text
) RETURNS TABLE (status text, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  attempt_number integer;
  retry_delay integer;
  current_version integer;
  event_name text;
  event_result text;
  event_changes jsonb;
BEGIN
  IF session_user <> 'ocs_scanner' AND current_setting('role', true) IS DISTINCT FROM 'ocs_scanner' THEN
    RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
  END IF;
  IF current_setting('ocs.actor_id', true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000018'
    OR p_agency_id IS NULL OR p_agency_id <> app_current_agency()
    OR p_document_id IS NULL OR p_lease_token IS NULL
    OR p_content_sha256 IS NULL OR p_content_sha256 !~ '^[0-9a-f]{64}$'
    OR p_outcome IS NULL OR p_outcome NOT IN ('clean', 'rejected', 'unavailable')
    OR coalesce(length(p_reason), 0) > 120 THEN
    RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT document.scan_attempts, document.content_version INTO attempt_number, current_version
  FROM public.documents AS document
  WHERE document.agency_id=p_agency_id AND document.id=p_document_id
    AND document.status='quarantined' AND document.scan_status='pending'
    AND document.scan_lease_token=p_lease_token
    AND document.content_sha256=p_content_sha256
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'lease_lost'::text, NULL::integer;
    RETURN;
  END IF;

  IF p_outcome='clean' THEN
    UPDATE public.documents AS document SET status='available_internal', scan_status='clean',
      content_version=document.content_version+1, scan_lease_token=NULL, scan_lease_until=NULL,
      scan_retry_after=NULL, updated_at=now()
    WHERE document.agency_id=p_agency_id AND document.id=p_document_id
    RETURNING document.content_version INTO current_version;
    event_name := 'document.scan_clean';
    event_result := 'success';
    event_changes := jsonb_build_object('attempt', attempt_number, 'version', current_version);
    retry_delay := NULL;
  ELSIF p_outcome='rejected' THEN
    UPDATE public.documents AS document SET scan_status='rejected', content_version=document.content_version+1,
      scan_lease_token=NULL, scan_lease_until=NULL, scan_retry_after=NULL, updated_at=now()
    WHERE document.agency_id=p_agency_id AND document.id=p_document_id
    RETURNING document.content_version INTO current_version;
    event_name := 'document.scan_rejected';
    event_result := 'success';
    event_changes := jsonb_build_object('attempt', attempt_number, 'reason', p_reason, 'version', current_version);
    retry_delay := NULL;
  ELSE
    retry_delay := least(3600, 15 * (2 ^ least(attempt_number - 1, 8)))::integer;
    UPDATE public.documents AS document SET scan_lease_token=NULL, scan_lease_until=NULL,
      scan_retry_after=now()+(retry_delay * interval '1 second'), updated_at=now()
    WHERE document.agency_id=p_agency_id AND document.id=p_document_id;
    event_name := 'document.scan_unavailable';
    event_result := 'failure';
    event_changes := jsonb_build_object('attempt', attempt_number, 'reason', p_reason,
      'retryAfterSeconds', retry_delay, 'version', current_version);
  END IF;

  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency_id,'00000000-0000-4000-8000-000000000018',event_name,
    'document',p_document_id,event_result,event_changes,gen_random_uuid()::text);

  RETURN QUERY SELECT p_outcome, retry_delay;
END
$$;
ALTER FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
-- The scanner must finish only through the expiry-fenced wrapper. Replacing
-- the transition function must not restore the direct grant revoked in 219.
REVOKE EXECUTE ON FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) FROM ocs_scanner;

COMMIT;
