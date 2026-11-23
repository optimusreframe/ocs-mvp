BEGIN;

-- These replays resolve the current tenant policy from the route role. Avoid
-- retaining duplicated authorization configuration in the retry cache.
UPDATE idempotency_records
SET response_body='{}'::jsonb
WHERE operation LIKE 'agency.access-policy.%';

UPDATE idempotency_records
SET response_body=jsonb_build_object('role',response_body->'role')
WHERE operation='agency.role-capabilities.update'
  AND response_body->'role' IS NOT NULL;

COMMIT;
