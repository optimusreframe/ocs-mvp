BEGIN;

-- Cancellation retries re-read the current authorized job. Keep the cache
-- limited to the job key instead of duplicating client/document/engine data.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation='extraction_job.cancel'
  AND response_body->'id' IS NOT NULL;

COMMIT;
