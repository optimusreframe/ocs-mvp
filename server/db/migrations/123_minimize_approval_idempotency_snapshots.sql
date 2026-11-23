BEGIN;

-- Approval responses are re-read under current tenant, claim, role, and contact
-- visibility checks whenever an idempotency key is replayed. Keep only the row
-- identity in the temporary response cache; the approval row remains the source
-- of truth for proposal content and human decision data.
UPDATE idempotency_records
SET response_body = jsonb_build_object('id', response_body->'id')
WHERE operation LIKE 'approval.%'
  AND response_body ? 'id'
  AND response_body <> jsonb_build_object('id', response_body->'id');

COMMIT;
