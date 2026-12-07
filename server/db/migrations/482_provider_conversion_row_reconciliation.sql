BEGIN;

-- Validate only the observed classification, ordinal and inclusion. Candidate data and
-- identity decisions belong to their existing stores and may never be copied here.
CREATE FUNCTION public.ocs_provider_conversion_rows_valid(evidence jsonb, selected integer)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
DECLARE
  entry jsonb;
  ordinal integer := 0;
  included integer := 0;
BEGIN
  IF jsonb_typeof(evidence) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(evidence) NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(evidence) LOOP
    ordinal := ordinal+1;
    IF jsonb_typeof(entry) <> 'object' THEN RETURN false; END IF;
    IF NOT (entry ?& ARRAY['rowNumber','status','included'])
      OR entry-ARRAY['rowNumber','status','included'] <> '{}'::jsonb
      OR entry->'rowNumber' IS DISTINCT FROM to_jsonb(ordinal)
      OR jsonb_typeof(entry->'status') <> 'string'
      OR entry->>'status' NOT IN ('new_candidate','existing_match','conflict','invalid','already_imported')
      OR jsonb_typeof(entry->'included') <> 'boolean' THEN RETURN false; END IF;
    IF entry->'included'='true'::jsonb THEN
      IF entry->>'status' <> 'new_candidate' THEN RETURN false; END IF;
      included := included+1;
    END IF;
  END LOOP;
  RETURN included=selected AND included>0;
END
$$;
REVOKE ALL ON FUNCTION public.ocs_provider_conversion_rows_valid(jsonb,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ocs_provider_conversion_rows_valid(jsonb,integer) TO ocs_app;

ALTER TABLE public.provider_import_review_conversions
  ADD COLUMN reviewed_rows jsonb,
  ADD CONSTRAINT provider_reviewed_row_evidence_shape CHECK (
    reviewed_rows IS NULL OR (reviewed_item_count IS NOT NULL AND public.ocs_provider_conversion_rows_valid(reviewed_rows,reviewed_item_count))
  );
COMMENT ON COLUMN public.provider_import_review_conversions.reviewed_rows IS
  'Conversion-time ordinal, classification and inclusion of every reviewed row. NULL means historical classifications were not captured.';
COMMIT;
