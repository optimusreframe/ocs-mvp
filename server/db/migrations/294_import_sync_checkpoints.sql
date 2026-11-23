BEGIN;

CREATE TABLE public.import_sync_checkpoints (
  agency_id uuid NOT NULL REFERENCES public.agencies(id),
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  status text NOT NULL CHECK (status IN ('ready','paused','expired')),
  cursor text NOT NULL CHECK (cursor ~ '^fixture-[A-Za-z0-9._:-]{1,120}$'),
  cursor_expires_at timestamptz NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  page_count integer NOT NULL DEFAULT 0 CHECK (page_count >= 0),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures BETWEEN 0 AND 3),
  retry_exhausted boolean NOT NULL DEFAULT false,
  next_retry_at timestamptz,
  last_page_key text CHECK (last_page_key IS NULL OR last_page_key ~ '^fixture-[A-Za-z0-9._:-]{1,120}$'),
  last_consumed_cursor text CHECK (last_consumed_cursor IS NULL OR last_consumed_cursor ~ '^fixture-[A-Za-z0-9._:-]{1,120}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  PRIMARY KEY (agency_id, source),
  CHECK (status='expired' OR (consecutive_failures=0 AND next_retry_at IS NULL) OR (consecutive_failures BETWEEN 1 AND 2 AND next_retry_at IS NOT NULL) OR (consecutive_failures=3 AND retry_exhausted AND next_retry_at IS NULL)),
  CHECK ((status='paused') OR (status='expired') OR (status='ready' AND NOT retry_exhausted))
);

ALTER TABLE public.import_sync_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_sync_checkpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.import_sync_checkpoints
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON public.import_sync_checkpoints TO ocs_app;

COMMENT ON TABLE public.import_sync_checkpoints IS
  'Tenant-scoped synthetic-only import checkpoint state. The fixture cursor constraint intentionally rejects external provider cursors until a separately reviewed encrypted provider adapter exists.';

COMMIT;
