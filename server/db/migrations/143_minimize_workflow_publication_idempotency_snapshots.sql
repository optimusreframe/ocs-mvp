BEGIN;

-- Workflow publication and rollback replays already re-read the immutable
-- tenant-scoped workflow version and current draft. Keep only those lookup
-- identities, not a duplicate copy of stages, transitions, or draft content.
UPDATE idempotency_records
SET response_body=jsonb_build_object(
  'draft',jsonb_build_object('id',response_body#>'{draft,id}'),
  'workflow',jsonb_build_object('id',response_body#>'{workflow,id}','version',response_body#>'{workflow,version}')
)
WHERE operation='agency.workflow-draft.publish'
  AND response_body#>'{draft,id}' IS NOT NULL
  AND response_body#>'{workflow,id}' IS NOT NULL
  AND response_body#>'{workflow,version}' IS NOT NULL;

UPDATE idempotency_records
SET response_body=jsonb_build_object(
  'workflow',jsonb_build_object('id',response_body#>'{workflow,id}','version',response_body#>'{workflow,version}'),
  'restoredFromVersion',response_body->'restoredFromVersion'
)
WHERE operation='agency.workflow-version.rollback'
  AND response_body#>'{workflow,id}' IS NOT NULL
  AND response_body#>'{workflow,version}' IS NOT NULL
  AND response_body->'restoredFromVersion' IS NOT NULL;

COMMIT;
