BEGIN;

ALTER TABLE public.provider_import_source_status
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  ADD COLUMN last_attempt_id uuid,
  ADD COLUMN last_attempt_started_at timestamptz,
  ADD COLUMN last_attempt_finished_at timestamptz,
  ADD COLUMN last_attempt_result text NOT NULL DEFAULT 'never_run'
    CHECK (last_attempt_result IN ('never_run','running','succeeded','source_changed','failed')),
  ADD CONSTRAINT provider_import_source_attempt_shape CHECK (
    (last_attempt_result='never_run' AND last_attempt_id IS NULL AND last_attempt_started_at IS NULL AND last_attempt_finished_at IS NULL)
    OR (last_attempt_result='running' AND last_attempt_id IS NOT NULL AND last_attempt_started_at IS NOT NULL AND last_attempt_finished_at IS NULL)
    OR (last_attempt_result IN ('succeeded','source_changed','failed') AND last_attempt_id IS NOT NULL AND last_attempt_started_at IS NOT NULL AND last_attempt_finished_at IS NOT NULL)
  );

COMMENT ON COLUMN public.provider_import_source_status.last_attempt_result IS
  'Bounded provider worker outcome only; contains no lease token, provider data, cursor, credentials, or raw error.';

COMMIT;
