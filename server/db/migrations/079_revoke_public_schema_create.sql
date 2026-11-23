BEGIN;

-- Runtime roles must not be able to add objects to the schema used by
-- SECURITY DEFINER functions. Do not depend on PostgreSQL-version defaults.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

COMMIT;
