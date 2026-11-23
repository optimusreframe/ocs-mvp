BEGIN;

-- Restore and claim command replays re-read their tenant-scoped source rows.
-- Retain only the row identity instead of duplicate status, assignment, or
-- version fields in the temporary idempotency cache.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('client.restore','claim.assign','claim.transition')
  AND response_body->'id' IS NOT NULL;

COMMIT;
