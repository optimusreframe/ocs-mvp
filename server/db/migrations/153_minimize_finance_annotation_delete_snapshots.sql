BEGIN;

-- The route already carries the immutable source-row identity. Keep the
-- terminal delete result and source version, and reconstruct that identity
-- from the route on retry.
UPDATE idempotency_records
SET response_body=jsonb_build_object(
  'deleted',response_body->'deleted',
  'sourceVersion',response_body->'sourceVersion'
)
WHERE operation='finance.annotation.delete'
  AND response_body->'deleted' IS NOT NULL
  AND response_body->'sourceVersion' IS NOT NULL;

COMMIT;
