BEGIN;

ALTER TABLE public.import_source_records
  ADD COLUMN source_version text
  CHECK (source_version IS NULL OR source_version ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$');

COMMENT ON COLUMN public.import_source_records.source_version IS
  'Optional opaque source revision captured in a reviewed import proposal; not a sync cursor or permission to read/write an external service.';

COMMIT;
