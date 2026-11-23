import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const migrationPath = fileURLToPath(new URL('../db/migrations/079_revoke_public_schema_create.sql', import.meta.url));

test('migration explicitly removes CREATE on public from PUBLIC', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /REVOKE\s+CREATE\s+ON\s+SCHEMA\s+public\s+FROM\s+PUBLIC\s*;/i);
  assert.doesNotMatch(sql, /GRANT\s+CREATE\s+ON\s+SCHEMA\s+public\s+TO\s+(?:PUBLIC|ocs_app)\b/i);
});

test('OIDC login transaction cleanup is batched and unavailable to the web role', async () => {
  const migration = await readFile(new URL('../db/migrations/212_bounded_oidc_transaction_retention.sql', import.meta.url), 'utf8');
  assert.match(migration, /LIMIT\s+p_batch_size[\s\S]*FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /p_batch_size NOT BETWEEN 1 AND 1000/);
  assert.match(migration, /REVOKE ALL ON FUNCTION app_prune_auth_login_transactions_batch\(timestamptz,integer\) FROM PUBLIC/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION app_prune_auth_login_transactions_batch\(timestamptz,integer\) TO ocs_admin/);
  assert.match(migration, /DROP FUNCTION public\.app_prune_auth_login_transactions\(timestamptz\)/);
  assert.doesNotMatch(migration, /TO ocs_app/);
});

test('rate-limit key retirement drains concurrent writers and blocks the retired key version', async () => {
  const migration = await readFile(new URL('../db/migrations/214_rate_limit_key_retirement.sql', import.meta.url), 'utf8');
  assert.match(migration, /LOCK TABLE public\.ocs_rate_limit_windows IN SHARE ROW EXCLUSIVE MODE/);
  assert.match(migration, /expires_at>clock_timestamp\(\)/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION app_retire_rate_limit_key\(text\) TO ocs_admin/);
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION app_retire_rate_limit_key\(text\) TO ocs_app/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION app_is_rate_limit_key_retired\(text\) TO ocs_app/);
  assert.match(migration, /BEFORE INSERT OR UPDATE ON ocs_rate_limit_windows/);
  assert.match(migration, /rate-limit key version is retired/);
});

test('versioned app logins preserve the audited effective role in sensitive database functions', async () => {
  const migration = await readFile(new URL('../db/migrations/215_versioned_app_database_login.sql', import.meta.url), 'utf8');
  assert.match(migration, /session_user<>'ocs_app' AND current_setting\('role',true\) IS DISTINCT FROM 'ocs_app'/);
  assert.doesNotMatch(migration, /GRANT .* TO ocs_app_v/);
});

test('production schema readiness exposes only migration names to the application role', async () => {
  const migration = await readFile(new URL('../db/migrations/216_readonly_schema_readiness.sql', import.meta.url), 'utf8');
  assert.match(migration, /REVOKE ALL ON TABLE schema_migrations FROM PUBLIC,ocs_app/);
  assert.match(migration, /GRANT SELECT ON TABLE schema_migrations TO ocs_app/);
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|UPDATE|DELETE|TRUNCATE|ALL)/i);
});
