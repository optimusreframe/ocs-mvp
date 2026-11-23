BEGIN;

-- Terminal queue rows hold operational identifiers and source hashes after
-- their result is safely available in the independently retained review draft.
CREATE INDEX policy_extraction_jobs_terminal_retention_idx
  ON policy_extraction_jobs(updated_at,agency_id,id)
  WHERE status IN ('succeeded','failed','cancelled');

COMMENT ON INDEX policy_extraction_jobs_terminal_retention_idx IS
  'Supports bounded retention cleanup of terminal extraction job metadata without scanning active queue rows.';

COMMIT;
