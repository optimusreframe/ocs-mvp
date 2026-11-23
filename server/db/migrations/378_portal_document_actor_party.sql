BEGIN;

-- Prospective immutable public party context; preserve legacy audit rows without guessing.
-- Replace helper bodies in place so existing guard dependencies retain their OIDs.
CREATE OR REPLACE FUNCTION ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'import_batch.created','import_batch.submitted','import_batch.cancelled','import_batch.applied','import_batch.rejected','import_batch.reversed',
    'finance.annotation.created','finance.annotation.updated','finance.annotation.deleted',
    'email_match.associated','email_match.cleared','phone_match.associated','phone_match.cleared',
    'policy.extraction_job.queued','policy.extraction_job.cancelled',
    'portal_request.created','portal_request.updated','portal.document.downloaded',
    'mitigation_request.created','mitigation_request.updated',
    'mitigation_share.created','mitigation_share.activated','mitigation_share.updated','mitigation_share.revoked'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);

  CASE p_event_type
    WHEN 'import_batch.created' THEN RETURN actual_keys=ARRAY['itemCount','source','sourceRecordCount']::text[];
    WHEN 'import_batch.submitted' THEN RETURN actual_keys=ARRAY['itemCount']::text[];
    WHEN 'import_batch.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus']::text[];
    WHEN 'import_batch.applied','import_batch.rejected' THEN RETURN actual_keys=ARRAY['itemCount','source']::text[];
    WHEN 'import_batch.reversed' THEN RETURN actual_keys=ARRAY['itemCount','reasonPresent','source','sourceRecordCount']::text[];
    WHEN 'finance.annotation.created','finance.annotation.updated' THEN
      RETURN actual_keys=ARRAY['claimLinked','notePresent','sourceVersion','status']::text[];
    WHEN 'finance.annotation.deleted' THEN RETURN actual_keys=ARRAY['sourceVersion']::text[];
    WHEN 'email_match.associated' THEN RETURN actual_keys IN (
      ARRAY['hasClaimAssociation','sourcePresent']::text[],ARRAY['hasClaimAssociation','source','sourcePresent']::text[]
    );
    WHEN 'email_match.cleared','phone_match.associated','phone_match.cleared' THEN
      RETURN actual_keys=ARRAY['hasClaimAssociation','sourcePresent']::text[];
    WHEN 'policy.extraction_job.queued','policy.extraction_job.cancelled' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'portal_request.created','mitigation_request.created' THEN RETURN actual_keys=ARRAY['category','claimId']::text[];
    WHEN 'portal_request.updated','mitigation_request.updated' THEN RETURN actual_keys=ARRAY['fromStatus','responsePresent','toStatus']::text[];
    WHEN 'portal.document.downloaded' THEN RETURN actual_keys=ARRAY['byteSize','version']::text[] OR (actual_keys=ARRAY['actorPolicyholderId','byteSize','version']::text[] AND jsonb_typeof(p_changes->'actorPolicyholderId')='string' AND (p_changes->>'actorPolicyholderId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
    WHEN 'mitigation_share.created','mitigation_share.activated' THEN
      RETURN actual_keys=ARRAY['claimId','expiresAt','partnerId','sharedSections']::text[];
    WHEN 'mitigation_share.updated','mitigation_share.revoked' THEN
      RETURN actual_keys=ARRAY['claimId','expiresAt','fromStatus','partnerId','sharedSections','toStatus']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_import_finance_portal_communications_shape_is_safe(text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
BEGIN
  IF p_event_type<>'portal.document.content_integrity_failed' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
  INTO actual_keys
  FROM jsonb_object_keys(p_changes) AS keys(object_key);
  RETURN actual_keys=ARRAY['version']::text[] OR (actual_keys=ARRAY['actorPolicyholderId','version']::text[] AND jsonb_typeof(p_changes->'actorPolicyholderId')='string' AND (p_changes->>'actorPolicyholderId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_portal_integrity_failure_shape_is_safe(text,jsonb) FROM PUBLIC;

COMMIT;
