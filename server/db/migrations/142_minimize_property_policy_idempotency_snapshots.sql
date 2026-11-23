BEGIN;

-- Property/policy retry validators use these tenant relationship identifiers
-- to re-read the live record and recheck client scope. Discard the duplicated
-- addresses, carrier labels, dates, and versions from retry snapshots.
UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id','clientId',response_body->'clientId')
WHERE operation IN ('property.create','property.update')
  AND response_body->'id' IS NOT NULL
  AND response_body->'clientId' IS NOT NULL;

UPDATE idempotency_records
SET response_body=jsonb_build_object('id',response_body->'id','clientId',response_body->'clientId','propertyId',response_body->'propertyId')
WHERE operation IN ('policy.create','policy.update')
  AND response_body->'id' IS NOT NULL
  AND response_body->'clientId' IS NOT NULL
  AND response_body->'propertyId' IS NOT NULL;

COMMIT;
