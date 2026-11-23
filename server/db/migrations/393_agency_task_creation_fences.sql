BEGIN;

-- A spent task.create nonce can belong to an agency Task with no parent.
-- Existing Claim and direct Client fences retain their exact parent scope.
-- Never allow both parent variants on one cancellation.
ALTER TABLE task_creation_cancellations
  DROP CONSTRAINT task_creation_cancellation_one_parent;
ALTER TABLE task_creation_cancellations
  ADD CONSTRAINT task_creation_cancellation_at_most_one_parent
  CHECK ((claim_id IS NOT NULL)::integer + (client_id IS NOT NULL)::integer <= 1);

COMMIT;
