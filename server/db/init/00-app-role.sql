-- Local synthetic development only. Never reuse this role/password outside this local container.
CREATE ROLE ocs_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
  PASSWORD 'local-only-ocs-app';
