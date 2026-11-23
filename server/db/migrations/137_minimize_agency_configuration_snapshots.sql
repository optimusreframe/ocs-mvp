BEGIN;

-- Configuration replays re-read their current tenant row. Do not duplicate
-- agency profile/contact projections or editable welcome-template content.
UPDATE idempotency_records
SET response_body='{}'::jsonb
WHERE operation IN (
  'agency.time-zone.update',
  'agency.welcome-template.update',
  'agency.email-attachment-policy.update',
  'agency.ai-policy.update'
);

COMMIT;
