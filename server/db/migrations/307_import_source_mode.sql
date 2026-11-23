BEGIN;

ALTER TABLE public.import_batches
  ADD COLUMN source_mode text NOT NULL DEFAULT 'demo_fixture'
    CHECK (source_mode IN ('demo_fixture','csv_upload'));

COMMENT ON COLUMN public.import_batches.source_mode IS
  'Records whether an import proposal uses fixed synthetic fixtures or an explicitly uploaded, locally parsed CSV; CSV source bytes are never retained.';

COMMIT;
