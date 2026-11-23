BEGIN;

ALTER TABLE approval_requests
  DROP CONSTRAINT approval_requests_action_type_check;

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_action_type_check
  CHECK (action_type IN ('email_draft','email_classification','sms_draft','call_note','document_generation','portal_update','ai_proposal','payment_proposal','signature_packet','workflow_change'));

COMMIT;
