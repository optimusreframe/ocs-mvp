BEGIN;

ALTER TABLE policy_extraction_jobs
  ADD COLUMN lease_actor_id uuid;

ALTER TABLE policy_extraction_jobs
  ADD CONSTRAINT policy_extraction_jobs_lease_actor_state_check
  CHECK ((status='processing') = (lease_actor_id IS NOT NULL));

COMMENT ON COLUMN policy_extraction_jobs.lease_actor_id IS
  'Authenticated local worker service actor that owns the active lease; cleared on every terminal or retry transition.';

COMMIT;
