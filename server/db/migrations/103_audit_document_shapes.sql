BEGIN;

CREATE FUNCTION ocs_audit_document_shape_is_safe(p_event_type text,p_changes jsonb)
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
    WHEN 'document.content_quarantined' THEN RETURN actual_keys=ARRAY['byteSize','scanStatus','status']::text[];
    WHEN 'document.metadata_registered' THEN RETURN actual_keys=ARRAY['status','visibility']::text[];
    WHEN 'document.metadata_archived' THEN RETURN actual_keys=ARRAY['changedFields','previousStatus','status','visibility']::text[];
    WHEN 'document.metadata_restored' THEN RETURN actual_keys=ARRAY['changedFields','previousStatus','status','visibility']::text[];
    WHEN 'document.metadata_updated' THEN RETURN actual_keys=ARRAY['changedFields','previousStatus','status','visibility']::text[];
    WHEN 'document.policy_linked' THEN RETURN actual_keys=ARRAY['draftId','policyId','source']::text[];
    WHEN 'document.property_linked' THEN RETURN actual_keys=ARRAY['draftId','propertyId','source']::text[];
    WHEN 'document.published' THEN RETURN actual_keys=ARRAY['policyholderId','visibility','visibilityRevision']::text[];
    WHEN 'document.publication_revoked' THEN RETURN actual_keys=ARRAY['policyholderId','visibility','visibilityRevision']::text[];
    WHEN 'document.template_artifact.generated' THEN RETURN actual_keys=ARRAY['byteSize','claimVersion','pageCount','scanStatus','templateDraftId','templateVersion']::text[];
    WHEN 'document.scan_clean' THEN RETURN actual_keys=ARRAY['attempt']::text[];
    WHEN 'document.scan_rejected' THEN RETURN actual_keys=ARRAY['attempt','reason']::text[];
    WHEN 'document.scan_unavailable' THEN RETURN actual_keys=ARRAY['attempt','reason','retryAfterSeconds']::text[];
    WHEN 'policy.document.content_downloaded' THEN RETURN actual_keys=ARRAY['byteSize','version']::text[];
    WHEN 'policy.document.content_quarantined' THEN RETURN actual_keys=ARRAY['byteSize','scanStatus','status']::text[];
    WHEN 'policy.document.metadata_registered' THEN RETURN actual_keys=ARRAY['scanStatus','status']::text[];
    WHEN 'policy.document.metadata_archived' THEN RETURN actual_keys=ARRAY['changedFields','scanStatus','status','visibility']::text[];
    WHEN 'policy.document.metadata_restored' THEN RETURN actual_keys=ARRAY['changedFields','scanStatus','status','visibility']::text[];
    WHEN 'policy.document.metadata_updated' THEN RETURN actual_keys=ARRAY['changedFields','scanStatus','status','visibility']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IS NOT NULL
    AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
$$;

REVOKE ALL ON FUNCTION ocs_audit_document_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMIT;
