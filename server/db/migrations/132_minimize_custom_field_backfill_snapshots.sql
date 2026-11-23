BEGIN;

-- Backfill replays always re-read the current tenant-scoped record. Historical
-- response bodies therefore need only retain the backfill identifier, not the
-- staged custom-field values that were present while review was pending.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation LIKE 'agency.custom-field.backfill.%'
  AND response_body->'id' IS NOT NULL;

COMMIT;
