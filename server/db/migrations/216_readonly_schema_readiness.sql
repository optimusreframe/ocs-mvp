BEGIN;

-- Application startup needs to verify schema drift without an admin credential.
-- Migration names and timestamps contain no tenant data or secrets.
REVOKE ALL ON TABLE schema_migrations FROM PUBLIC,ocs_app;
GRANT SELECT ON TABLE schema_migrations TO ocs_app;

COMMIT;
