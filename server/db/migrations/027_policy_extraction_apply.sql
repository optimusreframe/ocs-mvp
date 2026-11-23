BEGIN;

ALTER TABLE policy_extraction_drafts
  DROP CONSTRAINT policy_extraction_drafts_status_check,
  DROP CONSTRAINT policy_extraction_drafts_check,
  DROP CONSTRAINT policy_extraction_drafts_check1,
  ADD CONSTRAINT policy_extraction_drafts_status_check
    CHECK (status IN ('draft','pending_review','approved','rejected','applied')),
  ADD COLUMN applied_by uuid,
  ADD COLUMN applied_at timestamptz,
  ADD CONSTRAINT policy_extraction_drafts_applied_state_check CHECK (
    (status='applied' AND applied_by IS NOT NULL AND applied_at IS NOT NULL)
    OR (status<>'applied' AND applied_by IS NULL AND applied_at IS NULL)
  ),
  ADD CONSTRAINT policy_extraction_drafts_accepted_status_check CHECK (
    (status IN ('approved','applied') AND jsonb_array_length(accepted_fields)>0)
    OR (status NOT IN ('approved','applied') AND jsonb_array_length(accepted_fields)=0)
  ),
  ADD CONSTRAINT policy_extraction_drafts_review_state_check CHECK (
    (status IN ('approved','rejected','applied') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (status NOT IN ('approved','rejected','applied') AND reviewed_by IS NULL AND reviewed_at IS NULL)
  );

COMMENT ON COLUMN policy_extraction_drafts.applied_by IS 'Actor who explicitly applied the approved candidate fields to linked records.';
COMMENT ON COLUMN policy_extraction_drafts.applied_at IS 'Time the approved candidate fields were explicitly applied.';

COMMIT;
