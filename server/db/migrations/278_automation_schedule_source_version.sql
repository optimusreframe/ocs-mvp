BEGIN;

ALTER TABLE agency_automation_scheduled_actions
  ADD COLUMN source_version integer CHECK(source_version IS NULL OR source_version>0);

COMMENT ON COLUMN agency_automation_scheduled_actions.source_version IS
  'Live source record version captured when the delayed proposal was queued; workers must fail closed when the source changes or the version is absent.';

COMMIT;
