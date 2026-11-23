BEGIN;

-- Claim export retries reconstruct the response from the actor-owned export
-- and current claim visibility. Keep claim counts, filters, and URLs out of
-- duplicate idempotency response bodies.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation='claim-export.create'
  AND response_body->'id' IS NOT NULL;

COMMIT;
