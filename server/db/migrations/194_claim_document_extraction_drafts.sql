BEGIN;

ALTER TABLE documents
  ADD CONSTRAINT documents_agency_id_claim_unique UNIQUE (agency_id,id,claim_id);

CREATE TABLE claim_document_extraction_drafts (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid NOT NULL,
  document_id uuid NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('policy_declaration','estimate','invoice','correspondence','mortgage_statement','other')),
  source_content_sha256 text NOT NULL CHECK (source_content_sha256 ~ '^[0-9a-f]{64}$'),
  candidates jsonb NOT NULL CHECK (jsonb_typeof(candidates)='object' AND octet_length(candidates::text)<=32768),
  accepted_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(accepted_fields)='array' AND jsonb_array_length(accepted_fields)<=30),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_review','approved','rejected')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '' CHECK (length(review_note)<=500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  FOREIGN KEY (agency_id,document_id,claim_id) REFERENCES documents(agency_id,id,claim_id),
  CHECK ((status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (status IN ('draft','pending_review') AND reviewed_by IS NULL AND reviewed_at IS NULL)),
  CHECK ((status='approved' AND jsonb_array_length(accepted_fields)>0)
    OR (status<>'approved' AND jsonb_array_length(accepted_fields)=0)),
  CHECK (reviewed_by IS NULL OR reviewed_by<>created_by)
);

CREATE INDEX claim_document_extraction_drafts_claim_idx
  ON claim_document_extraction_drafts(agency_id,claim_id,created_at DESC,id DESC);
CREATE INDEX claim_document_extraction_drafts_document_idx
  ON claim_document_extraction_drafts(agency_id,document_id,created_at DESC,id DESC);
CREATE INDEX claim_document_extraction_drafts_status_idx
  ON claim_document_extraction_drafts(agency_id,status,created_at DESC,id DESC);

ALTER TABLE claim_document_extraction_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_document_extraction_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_document_extraction_drafts
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON claim_document_extraction_drafts TO ocs_app;

COMMENT ON TABLE claim_document_extraction_drafts IS
  'Tenant-scoped claim document candidate proposals. Human approval records selected fields only and never mutates claim, policy, property, or mortgage records.';
COMMENT ON COLUMN claim_document_extraction_drafts.candidates IS
  'Allowlisted field candidates with confidence and source page; never retain raw source text or account/check/bank identifiers.';
COMMENT ON COLUMN claim_document_extraction_drafts.accepted_fields IS
  'Field paths explicitly accepted by a reviewer distinct from the proposer; not applied to business entities.';

CREATE FUNCTION ocs_audit_claim_document_extraction_shape_is_safe(p_event_type text,p_changes jsonb)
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
    'claim_document.extraction_draft.rejected'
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
    ELSE RETURN false;
  END CASE;
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_claim_document_extraction_shape_is_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text)
  RENAME TO ocs_audit_event_type_is_reviewed_before_claim_document_extraction;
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
    'claim_document.extraction_draft.rejected'
  ) OR public.ocs_audit_event_type_is_reviewed_before_claim_document_extraction(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_claim_document_extraction(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb)
  RENAME TO ocs_audit_changes_are_safe_before_claim_document_extraction;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
  SELECT public.ocs_audit_changes_are_safe_before_claim_document_extraction(p_event_type,p_changes)
    AND public.ocs_audit_claim_document_extraction_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_claim_document_extraction(text,jsonb) FROM PUBLIC;

COMMIT;
