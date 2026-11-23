BEGIN;

-- Client create and policyholder create/update re-read the current row under
-- tenant and access scope. Keep only its identity. Policyholder delete keeps
-- its terminal response fields but reprojects the current display name.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('client.create','policyholder.create','policyholder.update')
  AND response_body->'id' IS NOT NULL;

UPDATE idempotency_records
SET response_body=jsonb_build_object(
  'id',response_body->'id',
  'status',response_body->'status',
  'version',response_body->'version',
  'updatedAt',response_body->'updatedAt'
)
WHERE operation='policyholder.delete'
  AND response_body->'id' IS NOT NULL
  AND response_body->'status' IS NOT NULL
  AND response_body->'version' IS NOT NULL
  AND response_body->'updatedAt' IS NOT NULL;

COMMIT;
