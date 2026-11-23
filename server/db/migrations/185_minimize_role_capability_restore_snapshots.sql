BEGIN;

UPDATE idempotency_records
SET response_body=jsonb_build_object('restoredFromVersion',response_body->'restoredFromVersion')
WHERE operation LIKE 'agency.role-capabilities.restore.%'
  AND jsonb_typeof(response_body)='object'
  AND response_body ? 'policy';

COMMIT;
