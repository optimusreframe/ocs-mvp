BEGIN;

UPDATE approval_requests
SET preview=jsonb_set(preview,'{sourceMessageId}',to_jsonb(substring(preview->>'details' from 'sourceMessageId=(email-demo-[a-z0-9-]{1,48})')),true)
WHERE action_type='email_classification'
  AND status IN ('draft','pending')
  AND NOT preview ? 'sourceMessageId'
  AND preview->>'details' ~ 'sourceMessageId=email-demo-[a-z0-9-]{1,48}';

CREATE UNIQUE INDEX approval_email_classification_source_active_idx
  ON approval_requests(agency_id,created_by,(preview->>'sourceMessageId'))
  WHERE action_type='email_classification'
    AND status IN ('draft','pending')
    AND preview ? 'sourceMessageId';

COMMIT;
