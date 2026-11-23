BEGIN;

-- Claim create/update retries re-read the current claim through their scoped
-- replay validators. Keep the create identity only; updates resolve by route.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation='claim.create'
  AND response_body->'id' IS NOT NULL;

UPDATE idempotency_records
SET response_body='{}'::jsonb
WHERE operation='claim.update';

COMMIT;
