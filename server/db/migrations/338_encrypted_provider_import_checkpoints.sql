BEGIN;

DO $$
DECLARE existing_role record;
BEGIN
  SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls
  INTO existing_role FROM pg_roles WHERE rolname='ocs_provider_sync_worker';
  IF NOT FOUND THEN
    CREATE ROLE ocs_provider_sync_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSIF existing_role.rolcanlogin OR existing_role.rolsuper OR existing_role.rolcreatedb
    OR existing_role.rolcreaterole OR existing_role.rolinherit OR existing_role.rolreplication
    OR existing_role.rolbypassrls THEN
    RAISE EXCEPTION 'Provider sync worker capability role already exists with unsafe attributes.';
  END IF;
END $$;

CREATE TABLE public.provider_import_sync_checkpoints (
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  status text NOT NULL CHECK (status IN ('ready','paused','expired')),
  cursor_key_id text NOT NULL CHECK (cursor_key_id ~ '^[A-Za-z0-9._-]{1,32}$'),
  cursor_envelope bytea NOT NULL CHECK (
    octet_length(cursor_envelope) BETWEEN 39 AND 4165
    AND substring(cursor_envelope FROM 1 FOR 8)=decode('4f43535043555231','hex')
    AND get_byte(cursor_envelope,8)=octet_length(cursor_key_id)
    AND substring(cursor_envelope FROM 10 FOR octet_length(cursor_key_id))=convert_to(cursor_key_id,'UTF8')
  ),
  cursor_expires_at timestamptz NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  page_count integer NOT NULL DEFAULT 0 CHECK (page_count >= 0),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures BETWEEN 0 AND 3),
  retry_exhausted boolean NOT NULL DEFAULT false,
  next_retry_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,source),
  CHECK ((status='expired' OR (consecutive_failures=0 AND next_retry_at IS NULL))
    OR (consecutive_failures BETWEEN 1 AND 2 AND next_retry_at IS NOT NULL)
    OR (consecutive_failures=3 AND retry_exhausted AND next_retry_at IS NULL)),
  CHECK (status<>'ready' OR NOT retry_exhausted)
);

ALTER TABLE public.provider_import_sync_checkpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_sync_checkpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_sync_checkpoints
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.provider_import_sync_checkpoints FROM PUBLIC,ocs_app;
GRANT USAGE ON SCHEMA public TO ocs_provider_sync_worker;
GRANT SELECT,INSERT,UPDATE ON public.provider_import_sync_checkpoints TO ocs_provider_sync_worker;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_provider_sync_worker;

COMMENT ON TABLE public.provider_import_sync_checkpoints IS
  'Provider cursors are stored only as AES-256-GCM envelopes bound to agency and source. The web/API role has no access; a dedicated provider sync worker capability is required. The synthetic import_sync_checkpoints table remains separate.';

COMMIT;
