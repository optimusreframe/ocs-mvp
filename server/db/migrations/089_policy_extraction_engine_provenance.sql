BEGIN;

ALTER TABLE policy_extraction_drafts
  ADD COLUMN source_provider text,
  ADD COLUMN source_model text,
  ADD COLUMN source_engine_version text;

ALTER TABLE policy_extraction_drafts
  ADD CONSTRAINT policy_extraction_drafts_engine_provenance_check CHECK (
    (source_method='manual_entry' AND source_provider IS NULL AND source_model IS NULL AND source_engine_version IS NULL)
    OR
    (source_method='automated'
      AND source_provider IS NOT NULL
      AND source_provider IN ('openai','anthropic')
      AND source_model IS NOT NULL
      AND source_model ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$'
      AND source_engine_version IS NOT NULL
      AND source_engine_version ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$')
  );

COMMENT ON COLUMN policy_extraction_drafts.source_provider IS
  'Allowlisted server-side engine provenance for automated candidates; null for manual entry.';
COMMENT ON COLUMN policy_extraction_drafts.source_model IS
  'Model identifier used for automated candidates; never a credential or prompt.';
COMMENT ON COLUMN policy_extraction_drafts.source_engine_version IS
  'Adapter/engine version used for automated candidates.';

COMMIT;
