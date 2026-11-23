BEGIN;

ALTER FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb)
  RENAME TO ocs_audit_source_values_safe_before_claim_doc_apply;
CREATE FUNCTION public.ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF p_event_type='claim.updated' AND p_changes->>'source'='approved_claim_document_extraction' THEN
    RETURN public.ocs_audit_source_values_safe_before_claim_doc_apply(p_event_type,p_changes-'source');
  END IF;
  RETURN public.ocs_audit_source_values_safe_before_claim_doc_apply(p_event_type,p_changes);
END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_source_values_safe_before_claim_doc_apply(text,jsonb) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE NOT ocs_audit_source_values_are_safe(event_type,changes)) THEN
    RAISE EXCEPTION 'Existing audit source values require manual review before migration.';
  END IF;
END
$$;

COMMIT;
