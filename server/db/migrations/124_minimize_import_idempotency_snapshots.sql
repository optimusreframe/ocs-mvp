BEGIN;

-- Import batch rows remain the source of truth for staged candidates. Retries
-- already re-read the current tenant-scoped batch, so do not duplicate client,
-- policyholder, address, or claim values in the idempotency response cache.
UPDATE idempotency_records
SET response_body = jsonb_set(response_body, '{items}', '[]'::jsonb, true)
WHERE operation LIKE 'import-batch.%'
  AND jsonb_typeof(response_body->'items') = 'array'
  AND response_body->'items' <> '[]'::jsonb;

COMMIT;
