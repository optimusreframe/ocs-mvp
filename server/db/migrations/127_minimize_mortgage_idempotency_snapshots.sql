BEGIN;

-- Mortgage replays re-read the current authorized row, so the idempotency
-- cache does not need a duplicate lender or financial status projection.
UPDATE idempotency_records
SET response_body = jsonb_build_object('id', response_body->'id', 'propertyId', response_body->'propertyId')
WHERE operation IN ('property-mortgage.create','property-mortgage.update')
  AND response_body ? 'id'
  AND response_body ? 'propertyId'
  AND response_body <> jsonb_build_object('id', response_body->'id', 'propertyId', response_body->'propertyId');

COMMIT;
