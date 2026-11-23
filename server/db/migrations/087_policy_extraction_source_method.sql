BEGIN;

ALTER TABLE policy_extraction_drafts
  ADD COLUMN source_method text NOT NULL DEFAULT 'manual_entry'
    CHECK (source_method IN ('manual_entry'));

COMMENT ON COLUMN policy_extraction_drafts.source_method IS
  'How candidates entered OCS. Current supported origin is manual_entry; automated extraction requires a separate approved pipeline and schema change.';

COMMIT;
