BEGIN;

CREATE TABLE claim_exports (
  id uuid PRIMARY KEY,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  created_by uuid NOT NULL,
  claim_ids uuid[] NOT NULL CHECK (cardinality(claim_ids) BETWEEN 1 AND 1000),
  storage_key text NOT NULL UNIQUE CHECK (length(storage_key) BETWEEN 1 AND 500),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 1048576),
  row_count integer NOT NULL CHECK (row_count BETWEEN 1 AND 1000),
  status text NOT NULL CHECK (status IN ('ready','revoked','expired')) DEFAULT 'ready',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX claim_exports_expiry_idx ON claim_exports(expires_at) WHERE status='ready';
ALTER TABLE claim_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_exports
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON claim_exports FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON claim_exports TO ocs_app;

CREATE OR REPLACE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IN ('agency.workflow_draft.published','agency.workflow.reversion_published',
    'claim_export.created','claim_export.downloaded','claim_export.expired','claim_export.revoked')
    OR ocs_audit_event_type_is_reviewed_before_workflow_publication(p_event_type)
$$;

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
    WHEN 'document.scan_clean' THEN RETURN actual_keys=ARRAY['attempt']::text[];
    WHEN 'document.scan_rejected' THEN RETURN actual_keys=ARRAY['attempt','reason']::text[];
    WHEN 'document.scan_unavailable' THEN RETURN actual_keys=ARRAY['attempt','reason','retryAfterSeconds']::text[];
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
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
