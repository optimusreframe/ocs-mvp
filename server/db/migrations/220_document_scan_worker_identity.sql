BEGIN;

CREATE TABLE document_scan_worker_identities (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  db_role name NOT NULL,
  worker_actor_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,db_role),
  UNIQUE (agency_id,worker_actor_id),
  CHECK (worker_actor_id='00000000-0000-4000-8000-000000000018')
);

ALTER TABLE document_scan_worker_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_scan_worker_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_scan_worker_identities
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON document_scan_worker_identities FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT (agency_id,db_role,worker_actor_id,status)
  ON document_scan_worker_identities TO ocs_scanner_transition;
GRANT UPDATE (status) ON document_scan_worker_identities TO ocs_scanner_transition;
GRANT SELECT (id,status) ON agencies TO ocs_scanner_transition;

GRANT SELECT (id,agency_id,storage_key,content_sha256,byte_size,status,scan_status,
  scan_attempts,scan_lease_token,scan_lease_until,scan_retry_after,updated_at)
  ON documents TO ocs_scanner_transition;
GRANT UPDATE (scan_attempts,scan_lease_token,scan_lease_until,updated_at)
  ON documents TO ocs_scanner_transition;

-- The scanner receives document work and completion only through tenant- and
-- identity-checked transition functions; it cannot directly browse documents.
REVOKE SELECT (id,agency_id,storage_key,content_sha256,status,scan_status,content_version,
  scan_attempts,scan_lease_token,scan_lease_until,scan_retry_after,updated_at)
  ON documents FROM ocs_scanner;
REVOKE UPDATE (status,scan_status,content_version,updated_at,scan_attempts,
  scan_lease_token,scan_lease_until,scan_retry_after)
  ON documents FROM ocs_scanner;

CREATE FUNCTION app_lease_document_scan_job(
  p_agency_id uuid,
  p_document_id uuid,
  p_lease_seconds integer
) RETURNS TABLE (
  id uuid,
  storage_key text,
  content_sha256 text,
  byte_size bigint,
  scan_attempts integer,
  lease_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  worker record;
  candidate record;
  now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_scanner' AND current_setting('role',true) IS DISTINCT FROM 'ocs_scanner')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900 THEN
    RAISE EXCEPTION 'scanner lease is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker
  FROM public.document_scan_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'scanner worker identity is not active' USING ERRCODE='42501';
  END IF;

  SELECT document.id,document.storage_key,document.content_sha256,document.byte_size,document.scan_attempts
  INTO candidate
  FROM public.documents document
  JOIN public.agencies agency ON agency.id=document.agency_id AND agency.status='active'
  WHERE document.agency_id=p_agency_id
    AND (p_document_id IS NULL OR document.id=p_document_id)
    AND document.status='quarantined' AND document.scan_status='pending'
    AND (document.scan_retry_after IS NULL OR document.scan_retry_after<=now_at)
    AND (document.scan_lease_until IS NULL OR document.scan_lease_until<=now_at)
  ORDER BY COALESCE(document.scan_retry_after,document.updated_at),document.updated_at,document.id
  FOR UPDATE OF document SKIP LOCKED
  LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.documents document
  SET scan_lease_token=gen_random_uuid(),
      scan_lease_until=now_at+(p_lease_seconds*interval '1 second'),
      scan_attempts=document.scan_attempts+1,
      updated_at=now_at
  WHERE document.agency_id=p_agency_id AND document.id=candidate.id
  RETURNING document.id,document.storage_key,document.content_sha256,document.byte_size,
    document.scan_attempts,document.scan_lease_token
  INTO candidate;

  RETURN QUERY SELECT candidate.id,candidate.storage_key,candidate.content_sha256,
    candidate.byte_size,candidate.scan_attempts,candidate.scan_lease_token;
END
$$;

ALTER FUNCTION app_lease_document_scan_job(uuid,uuid,integer) OWNER TO ocs_scanner_transition;
REVOKE ALL ON FUNCTION app_lease_document_scan_job(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lease_document_scan_job(uuid,uuid,integer) TO ocs_scanner;

CREATE OR REPLACE FUNCTION app_finish_document_scan_fenced(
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
  worker_actor uuid;
  finished record;
BEGIN
  IF session_user <> 'ocs_scanner' AND current_setting('role', true) IS DISTINCT FROM 'ocs_scanner' THEN
    RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
  END IF;
  IF p_agency_id IS NULL OR p_agency_id <> app_current_agency()
    OR p_document_id IS NULL OR p_lease_token IS NULL
    OR p_content_sha256 IS NULL OR p_content_sha256 !~ '^[0-9a-f]{64}$'
    OR p_outcome IS NULL OR p_outcome NOT IN ('clean', 'rejected', 'unavailable') THEN
    RAISE EXCEPTION 'scanner transition is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.worker_actor_id INTO worker_actor
  FROM public.document_scan_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker_actor::text THEN
    RAISE EXCEPTION 'scanner worker identity is not active' USING ERRCODE='42501';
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

COMMENT ON TABLE document_scan_worker_identities IS
  'Privately provisioned mapping from a scanner login and agency to one non-human audit actor; local-only identities must be provisioned separately per tenant.';
COMMENT ON FUNCTION app_lease_document_scan_job(uuid,uuid,integer) IS
  'Leases one tenant-scoped quarantined document only for an active scanner login mapped to that agency.';

COMMIT;
