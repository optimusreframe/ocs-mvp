BEGIN;

-- Revocation replay verifies the actor-owned export remains revoked/expired
-- and reconstructs the response from the current row.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation='claim-export.revoke'
  AND response_body->'id' IS NOT NULL;

COMMIT;
