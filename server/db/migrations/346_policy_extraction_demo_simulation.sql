BEGIN;

ALTER TABLE policy_extraction_drafts
  DROP CONSTRAINT policy_extraction_drafts_source_method_check,
  ADD CONSTRAINT policy_extraction_drafts_source_method_check
    CHECK (source_method IN ('manual_entry','automated','demo_simulation')),
  DROP CONSTRAINT policy_extraction_drafts_engine_provenance_check,
  ADD CONSTRAINT policy_extraction_drafts_engine_provenance_check CHECK (
    (source_method IN ('manual_entry','demo_simulation') AND source_provider IS NULL AND source_model IS NULL AND source_engine_version IS NULL)
    OR
    (source_method='automated'
      AND source_provider IS NOT NULL
      AND source_provider IN ('openai','anthropic')
      AND source_model IS NOT NULL
      AND source_model ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$'
      AND source_engine_version IS NOT NULL
      AND source_engine_version ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$')
  );

ALTER FUNCTION public.ocs_audit_source_values_are_safe(text,jsonb)
  RENAME TO ocs_audit_source_values_safe_before_policy_demo_simulation;
CREATE FUNCTION ocs_audit_source_values_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  source_method text;
BEGIN
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  IF p_changes ? 'sourceMethod' THEN
    IF jsonb_typeof(p_changes->'sourceMethod')<>'string' THEN RETURN false; END IF;
    source_method:=p_changes->>'sourceMethod';
    IF source_method NOT IN ('manual_entry','automated','demo_simulation') THEN RETURN false; END IF;
    RETURN public.ocs_audit_source_values_safe_before_policy_demo_simulation(p_event_type,p_changes-'sourceMethod');
  END IF;
  RETURN public.ocs_audit_source_values_safe_before_policy_demo_simulation(p_event_type,p_changes);
END
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE NOT ocs_audit_source_values_are_safe(event_type,changes)) THEN
    RAISE EXCEPTION 'Existing audit source values require manual review before migration.';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION ocs_audit_source_values_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_source_values_safe_before_policy_demo_simulation(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMENT ON COLUMN policy_extraction_drafts.source_method IS
  'Candidate origin: manual_entry, automated approved engine, or a clearly labeled local-only deterministic demo fixture. demo_simulation never represents OCR or AI execution.';

COMMIT;
