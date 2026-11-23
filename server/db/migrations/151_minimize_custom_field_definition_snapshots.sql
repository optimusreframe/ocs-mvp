BEGIN;

-- Custom-field create/update replays re-read the tenant-scoped definition and
-- return its current role-authorized projection. Do not cache its label,
-- options, or role configuration in the idempotency record.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('agency.custom-field.create','agency.custom-field.update')
  AND response_body->'id' IS NOT NULL;

COMMIT;
