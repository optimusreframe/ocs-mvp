BEGIN;

GRANT SELECT (scan_lease_until) ON documents TO ocs_scanner_transition;
REVOKE EXECUTE ON FUNCTION app_finish_document_scan(uuid,uuid,uuid,text,text,text) FROM ocs_scanner;

-- A lease token fences replaced workers, but the token alone is insufficient:
-- an expired worker must not finish merely because nobody has reclaimed its row.
CREATE FUNCTION app_finish_document_scan_fenced(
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
  current_lease uuid;
  lease_expires_at timestamptz;
  finished record;
BEGIN
  IF session_user <> 'ocs_scanner' AND current_setting('role', true) IS DISTINCT FROM 'ocs_scanner' THEN
    RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
  END IF;
  IF current_setting('ocs.actor_id', true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000018'
    OR p_agency_id IS NULL OR p_agency_id <> app_current_agency()
    OR p_document_id IS NULL OR p_lease_token IS NULL
    OR p_content_sha256 IS NULL OR p_content_sha256 !~ '^[0-9a-f]{64}$'
    OR p_outcome IS NULL OR p_outcome NOT IN ('clean', 'rejected', 'unavailable') THEN
    RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT document.scan_lease_token, document.scan_lease_until
  INTO current_lease, lease_expires_at
  FROM public.documents AS document
  WHERE document.agency_id=p_agency_id AND document.id=p_document_id
    AND document.status='quarantined' AND document.scan_status='pending'
    AND document.content_sha256=p_content_sha256
  FOR UPDATE;

  IF NOT FOUND OR current_lease IS DISTINCT FROM p_lease_token
    OR lease_expires_at IS NULL OR lease_expires_at <= clock_timestamp() THEN
    RETURN QUERY SELECT 'lease_lost'::text, NULL::integer;
    RETURN;
  END IF;

  SELECT result.status, result.retry_after_seconds INTO finished
  FROM public.app_finish_document_scan(
    p_agency_id, p_document_id, p_lease_token, p_content_sha256, p_outcome, p_reason
  ) AS result;
  RETURN QUERY SELECT finished.status, finished.retry_after_seconds;
END
$$;

ALTER FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) TO ocs_scanner;

COMMENT ON FUNCTION app_finish_document_scan_fenced(uuid,uuid,uuid,text,text,text) IS
  'Local scanner completion with token and unexpired-lease fencing; production scanner identity is not configured.';

COMMIT;
