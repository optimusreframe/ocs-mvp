BEGIN;

-- The scanner validates stored bytes against the database's registered byte size.
GRANT SELECT (byte_size) ON documents TO ocs_scanner;

COMMIT;
