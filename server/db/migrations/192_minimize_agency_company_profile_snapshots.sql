BEGIN;

-- Agency profile/contact data is re-read from the authorized tenant row on
-- idempotency replay; do not retain duplicate profile values in key records.
UPDATE idempotency_records
SET response_body='{}'::jsonb
WHERE operation='agency.company-profile.update';

COMMIT;
