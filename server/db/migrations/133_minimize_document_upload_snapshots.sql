BEGIN;

-- Upload replay handlers rebuild document metadata under the current claim or
-- client/document scope. Keep only the lookup ID in retry snapshots.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('document.content.receive','policy.document.upload',
  'policy.document.content.receive')
  AND response_body->'id' IS NOT NULL;

COMMIT;
