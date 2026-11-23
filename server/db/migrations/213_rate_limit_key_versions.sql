BEGIN;

ALTER TABLE ocs_rate_limit_windows
  ADD COLUMN key_version text NOT NULL DEFAULT 'legacy'
    CHECK (key_version ~ '^[A-Za-z0-9._-]{1,32}$');

CREATE INDEX ocs_rate_limit_windows_version_expiry_idx
  ON ocs_rate_limit_windows(key_version,expires_at);

COMMIT;
