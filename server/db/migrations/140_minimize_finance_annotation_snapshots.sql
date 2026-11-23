BEGIN;

-- Reconciliation retries re-read the current annotation by its route-scoped
-- source row. Keep only the annotation identity in temporary response cache.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation='finance.annotation.upsert'
  AND response_body->'id' IS NOT NULL;

COMMIT;
