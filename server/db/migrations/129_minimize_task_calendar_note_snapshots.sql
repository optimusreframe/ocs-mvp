BEGIN;

-- These entities are re-read by their replay validators. Keep only the key in
-- the 24-hour idempotency cache; titles, descriptions and note text remain in
-- their tenant-scoped source rows and retain their normal access checks.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE (operation LIKE 'task.%' OR operation LIKE 'calendar-event.%' OR operation LIKE 'claim-note.%')
  AND response_body->'id' IS NOT NULL;

COMMIT;
