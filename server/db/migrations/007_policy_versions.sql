BEGIN;

ALTER TABLE policies
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

CREATE INDEX policies_agency_updated_id_idx
  ON policies (agency_id, updated_at DESC, id DESC);

COMMIT;
