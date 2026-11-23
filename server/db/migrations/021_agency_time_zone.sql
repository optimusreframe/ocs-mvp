BEGIN;

ALTER TABLE agencies
  ADD COLUMN time_zone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN settings_version integer NOT NULL DEFAULT 1 CHECK (settings_version > 0);

COMMIT;
