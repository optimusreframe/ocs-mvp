BEGIN;

ALTER TABLE claim_document_extraction_drafts
  ADD COLUMN applied_fields jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(applied_fields)='array' AND jsonb_array_length(applied_fields)<=2),
  ADD COLUMN applied_by uuid,
  ADD COLUMN applied_at timestamptz,
  ADD CONSTRAINT claim_document_extraction_applied_metadata_check CHECK (
    (applied_at IS NULL AND applied_by IS NULL AND jsonb_array_length(applied_fields)=0)
    OR (applied_at IS NOT NULL AND applied_by IS NOT NULL AND status='approved'
      AND jsonb_array_length(applied_fields)>0)
  );

COMMENT ON COLUMN claim_document_extraction_drafts.applied_fields IS
  'Subset of approved claim loss fields explicitly applied by a second human action; never includes raw source text.';

CREATE OR REPLACE FUNCTION ocs_audit_claim_document_extraction_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'claim_document.extraction_draft.created','claim_document.extraction_draft.updated',
    'claim_document.extraction_draft.submitted','claim_document.extraction_draft.approved',
    'claim_document.extraction_draft.rejected','claim_document.extraction_draft.applied'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'claim_document.extraction_draft.created' THEN
      RETURN actual_keys=ARRAY['candidateCount','documentType','status']::text[];
    WHEN 'claim_document.extraction_draft.updated' THEN
      RETURN actual_keys=ARRAY['candidateCount','changedFields']::text[];
    WHEN 'claim_document.extraction_draft.submitted' THEN
      RETURN actual_keys=ARRAY['status','version']::text[];
    WHEN 'claim_document.extraction_draft.approved','claim_document.extraction_draft.rejected' THEN
      RETURN actual_keys=ARRAY['acceptedFields','reviewNotePresent','status','version']::text[];
    WHEN 'claim_document.extraction_draft.applied' THEN
      RETURN actual_keys=ARRAY['appliedFields','version']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_claim_document_extraction_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_reviewed_before_doc_apply;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT p_event_type IN (
    'claim_document.extraction_draft.created','claim_document.extraction_draft.updated',
    'claim_document.extraction_draft.submitted','claim_document.extraction_draft.approved',
    'claim_document.extraction_draft.rejected','claim_document.extraction_draft.applied'
  ) OR public.ocs_audit_reviewed_before_doc_apply(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_reviewed_before_doc_apply(text) FROM PUBLIC;

COMMIT;
