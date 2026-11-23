BEGIN;

CREATE TABLE ocs_rate_limit_windows (
  bucket_key bytea PRIMARY KEY CHECK (octet_length(bucket_key) = 32),
  request_count bigint NOT NULL CHECK (request_count > 0),
  expires_at timestamptz NOT NULL
);

CREATE INDEX ocs_rate_limit_windows_expiry_idx ON ocs_rate_limit_windows(expires_at);
REVOKE ALL ON ocs_rate_limit_windows FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ocs_rate_limit_windows TO ocs_app;

COMMIT;
