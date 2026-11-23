BEGIN;

ALTER TABLE approval_requests
  ADD COLUMN applied_task_id uuid;

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_applied_task_scope_fk
  FOREIGN KEY (agency_id, applied_task_id) REFERENCES tasks(agency_id, id);

CREATE UNIQUE INDEX approval_requests_applied_task_once_idx
  ON approval_requests (agency_id, applied_task_id)
  WHERE applied_task_id IS NOT NULL;

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_applied_task_state_check
  CHECK (
    applied_task_id IS NULL OR (
      status = 'approved'
      AND action_type = 'ai_proposal'
      AND claim_id IS NOT NULL
      AND preview->>'actionScope' = 'internalTask'
    )
  );

COMMIT;
