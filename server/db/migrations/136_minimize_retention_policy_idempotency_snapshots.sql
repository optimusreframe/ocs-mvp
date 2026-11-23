BEGIN;

-- Retention policy legal-basis text belongs to the tenant-scoped draft. Keep
-- duplicate idempotency responses limited to the stable row identifier.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id')
WHERE operation IN ('agency.retention-policy-draft.create','agency.retention-policy-draft.update')
  AND response_body->'id' IS NOT NULL;

COMMIT;
