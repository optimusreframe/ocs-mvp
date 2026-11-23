BEGIN;

ALTER TABLE mitigation_partners
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN created_by uuid,
  ADD COLUMN updated_by uuid;

GRANT INSERT,UPDATE ON mitigation_partners TO ocs_app;

COMMENT ON TABLE mitigation_partners IS
  'Tenant-scoped Mitigation partner directory. Admin updates are versioned and audited; status changes gate partner portal access and rows are retained.';

COMMIT;
