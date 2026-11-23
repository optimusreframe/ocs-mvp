BEGIN;

ALTER TABLE agency_access_policies
  ADD COLUMN claim_scope text NOT NULL DEFAULT 'assigned_or_created'
    CHECK (claim_scope IN ('assigned_or_created', 'agency_wide')),
  ADD COLUMN task_scope text NOT NULL DEFAULT 'assigned_or_created'
    CHECK (task_scope IN ('assigned_or_created', 'agency_wide'));

COMMIT;
