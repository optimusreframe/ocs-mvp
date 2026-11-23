BEGIN;

ALTER TABLE memberships
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX memberships_agency_created_idx
  ON memberships(agency_id,created_at DESC,id DESC);

COMMENT ON COLUMN memberships.version IS
  'Optimistic version for tenant-administered role and membership status changes.';

COMMIT;
