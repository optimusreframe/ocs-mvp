BEGIN;

CREATE INDEX approval_email_classification_source_lookup_idx
  ON approval_requests (agency_id, (preview->>'sourceMessageId'), created_at DESC, id DESC)
  WHERE action_type = 'email_classification';

COMMIT;
