BEGIN;

UPDATE idempotency_records
SET response_body=jsonb_build_object('restoredFromVersion',response_body->'restoredFromVersion')
WHERE operation='agency.support-access-policy.restore'
  AND jsonb_typeof(response_body)='object'
  AND response_body ? 'restoredFromVersion';

COMMIT;
