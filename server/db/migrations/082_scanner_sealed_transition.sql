BEGIN;

-- Keep the scanner's SELECT policy limited to work still awaiting inspection.
-- Final state changes happen through this narrowly scoped, audited transition.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_scanner_transition') THEN
    CREATE ROLE ocs_scanner_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
  END IF;
END
$$;

ALTER ROLE ocs_scanner_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_scanner_transition;
GRANT SELECT (id, agency_id, status, scan_status, content_version, scan_attempts, scan_lease_token, content_sha256)
  ON documents TO ocs_scanner_transition;
GRANT UPDATE (status, scan_status, content_version, scan_lease_token, scan_lease_until, scan_retry_after, updated_at)
  ON documents TO ocs_scanner_transition;
GRANT INSERT (id, agency_id, actor_id, event_type, object_type, object_id, result, changes, request_id)
  ON audit_events TO ocs_scanner_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_scanner_transition;
COMMENT ON ROLE ocs_scanner_transition IS 'No-login owner of the exact scanner completion function; has table privileges only for scanner transition and audit.';

REVOKE UPDATE (status, scan_status, content_version) ON documents FROM ocs_scanner;

CREATE FUNCTION app_finish_document_scan(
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

  SELECT document.scan_attempts INTO attempt_number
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
    WHERE document.agency_id=p_agency_id AND document.id=p_document_id;
    event_name := 'document.scan_clean';
    event_result := 'success';
    event_changes := jsonb_build_object('attempt', attempt_number);
    retry_delay := NULL;
  ELSIF p_outcome='rejected' THEN
    UPDATE public.documents AS document SET scan_status='rejected', scan_lease_token=NULL,
      scan_lease_until=NULL, scan_retry_after=NULL, updated_at=now()
    WHERE document.agency_id=p_agency_id AND document.id=p_document_id;
    event_name := 'document.scan_rejected';
    event_result := 'success';
    event_changes := jsonb_build_object('attempt', attempt_number, 'reason', p_reason);
    retry_delay := NULL;
  ELSE
    retry_delay := least(3600, 15 * (2 ^ least(attempt_number - 1, 8)))::integer;
    UPDATE public.documents AS document SET scan_lease_token=NULL, scan_lease_until=NULL,
      scan_retry_after=now()+(retry_delay * interval '1 second'), updated_at=now()
    WHERE document.agency_id=p_agency_id AND document.id=p_document_id;
    event_name := 'document.scan_unavailable';
    event_result := 'failure';
    event_changes := jsonb_build_object('attempt', attempt_number, 'reason', p_reason,
      'retryAfterSeconds', retry_delay);
  END IF;

  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),p_agency_id,'00000000-0000-4000-8000-000000000018',event_name,
    'document',p_document_id,event_result,event_changes,gen_random_uuid()::text);

  RETURN QUERY SELECT p_outcome, retry_delay;
END
$$;

ALTER FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) TO ocs_scanner;

COMMIT;
