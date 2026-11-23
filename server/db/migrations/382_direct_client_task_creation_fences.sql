BEGIN;

-- Share the existing task.create nonce fence across its explicit parent variants.
-- Historical Claim fences retain their parent and gain a null client_id.
-- No parent FK: erasure must not make a spent nonce reusable.
ALTER TABLE task_creation_cancellations ADD COLUMN client_id uuid;
ALTER TABLE task_creation_cancellations ALTER COLUMN claim_id DROP NOT NULL;
ALTER TABLE task_creation_cancellations ADD CONSTRAINT task_creation_cancellation_one_parent
  CHECK ((claim_id IS NOT NULL)::integer + (client_id IS NOT NULL)::integer = 1);

COMMIT;
