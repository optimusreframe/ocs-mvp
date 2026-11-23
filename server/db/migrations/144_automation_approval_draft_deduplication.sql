BEGIN;

CREATE UNIQUE INDEX approval_requests_automation_deduplication_idx
  ON approval_requests(agency_id, (preview->>'automationDeduplicationKey'))
  WHERE preview ? 'automationDeduplicationKey';

COMMIT;
