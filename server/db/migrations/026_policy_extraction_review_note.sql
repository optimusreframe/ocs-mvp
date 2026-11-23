BEGIN;

ALTER TABLE policy_extraction_drafts
  ADD COLUMN review_note text NOT NULL DEFAULT '' CHECK (length(review_note)<=1000);

COMMENT ON COLUMN policy_extraction_drafts.review_note IS 'Optional human rationale for a review decision; do not include source excerpts or unnecessary sensitive content.';

COMMIT;
