BEGIN;

ALTER TABLE approval_requests
  DROP CONSTRAINT approval_requests_action_type_check;

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_action_type_check
  CHECK (action_type IN ('email_draft','email_classification','client_claim_intake','sms_draft','call_note','document_generation','portal_update','ai_proposal','payment_proposal','signature_packet','workflow_change'));

COMMENT ON COLUMN approval_requests.preview IS
  'Human-review previews may contain allowlisted structured candidate intake fields. No raw message body, attachment bytes, provider metadata, or mortgage account numbers are stored. Production storage requires approved encryption and retention controls.';

CREATE INDEX approval_requests_intake_source_idx
  ON approval_requests (agency_id, (preview->>'sourceMessageId'), created_at DESC)
  WHERE action_type = 'client_claim_intake';

COMMIT;
