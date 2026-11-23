BEGIN;

-- Communication-match replays reconstruct the association from the current
-- tenant-scoped source row using the route's synthetic source ID.
UPDATE idempotency_records
SET response_body='{}'::jsonb
WHERE operation IN ('email-match.update','phone-match.update');

COMMIT;
