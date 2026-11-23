BEGIN;

-- The web runtime appends audit records but must not rewrite or remove history.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_events FROM ocs_app;

COMMIT;
