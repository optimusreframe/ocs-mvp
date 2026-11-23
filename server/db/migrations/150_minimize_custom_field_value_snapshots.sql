BEGIN;

-- Custom field values themselves are not stored in idempotency responses.
-- Replay re-reads entity version/time and filters changed field keys by the
-- caller's current visibility. Keep only the identifiers needed for that.
UPDATE idempotency_records
SET response_body=jsonb_build_object(
  'entityType',response_body->'entityType',
  'entityId',response_body->'entityId',
  'changedFields',COALESCE(response_body->'changedFields','[]'::jsonb)
)
WHERE operation IN ('client.custom-fields.update','claim.custom-fields.update')
  AND response_body->'entityType' IS NOT NULL
  AND response_body->'entityId' IS NOT NULL;

COMMIT;
