BEGIN;

-- Workflow graphs, automation actions, and document-template text are kept in
-- their tenant draft tables and re-read on every retry. The idempotency cache
-- only needs the draft identity to perform that authorized lookup.
UPDATE idempotency_records
SET response_body = jsonb_build_object('id', response_body->'id')
WHERE operation IN (
    'agency.workflow-draft.create',
    'agency.workflow-draft.update',
    'agency.document-template-draft.create',
    'agency.document-template-draft.update',
    'agency.automation-rule.create',
    'agency.automation-rule.update'
  )
  AND response_body ? 'id'
  AND response_body <> jsonb_build_object('id', response_body->'id');

COMMIT;
