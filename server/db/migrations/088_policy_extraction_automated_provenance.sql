BEGIN;

ALTER TABLE policy_extraction_drafts
  DROP CONSTRAINT policy_extraction_drafts_source_method_check;

ALTER TABLE policy_extraction_drafts
  ADD CONSTRAINT policy_extraction_drafts_source_method_check
    CHECK (source_method IN ('manual_entry','automated'));

COMMENT ON COLUMN policy_extraction_drafts.source_method IS
  'Candidate origin. automated is reserved for a server worker using an approved provider and remains subject to human review; client requests cannot set it.';

COMMIT;
