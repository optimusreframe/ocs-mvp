BEGIN;

-- Membership replay already re-reads the tenant-scoped row. Keep display
-- labels out of the temporary idempotency response cache.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation='agency.membership.update'
  AND response_body->'id' IS NOT NULL;

COMMIT;
