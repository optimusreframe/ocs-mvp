import { migrationChecksum } from './migration-checksum.js';
import { historicalGlobalRoleRecipe, prepareHistoricalGlobalRole, verifyAppliedHistoricalGlobalRoles } from './migration-global-roles.js';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const beginsTransaction = /^\s*BEGIN\s*;/i;
const endsTransaction = /COMMIT\s*;\s*$/i;

function migrationDiagnostic(code, message) {
  return Object.assign(new Error(message), { code });
}

export function migrationSqlBody(sql) {
  if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('Migration SQL must be a non-empty string.');
  const hasBegin = beginsTransaction.test(sql);
  const hasCommit = endsTransaction.test(sql);
  if (hasBegin !== hasCommit) throw new Error('Migration transaction wrappers must include both BEGIN and COMMIT.');
  if (!hasBegin) return sql;
  const body = sql.replace(beginsTransaction, '').replace(endsTransaction, '');
  if (!body.trim()) throw new Error('Migration transaction wrappers cannot be empty.');
  return body;
}

export async function applyMigrationAtomically(client, name, sql) {
  if (!client || typeof client.query !== 'function' || typeof name !== 'string' || !name) {
    throw new TypeError('A migration client and name are required.');
  }
  const body = migrationSqlBody(sql);
  const checksum = migrationChecksum(sql);
  const globalRole = historicalGlobalRoleRecipe(name, sql, body);
  await client.query('BEGIN');
  try {
    if (globalRole) await prepareHistoricalGlobalRole(client, globalRole);
    await client.query(globalRole ? globalRole.remainingSql : body);
    await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

export async function applyMigrationsFromDirectory(client, migrationDirectory, { onApplied = () => {}, applyMigration = applyMigrationAtomically } = {}) {
  if (!client || typeof client.query !== 'function' || typeof migrationDirectory !== 'string' || !migrationDirectory) {
    throw new TypeError('A migration client and directory are required.');
  }
  const ledgerState = (await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS "tableExists",
    EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schema_migrations' AND column_name='checksum') AS "checksumColumnExists"`)).rows[0];
  const ledgerExists = ledgerState?.tableExists === true;
  const checksumColumnExists = ledgerState?.checksumColumnExists === true;
  const appliedRows = ledgerExists
    ? (await client.query(checksumColumnExists
      ? 'SELECT name, checksum FROM schema_migrations'
      : 'SELECT name, NULL::text AS checksum FROM schema_migrations')).rows
    : [];
  const applied = new Map(appliedRows.map((row) => [row.name, row.checksum]));
  const files = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
  const fileSet = new Set(files);
  const unexpected = [...applied.keys()].filter((name) => !fileSet.has(name)).sort();
  if (unexpected.length) {
    throw migrationDiagnostic('OCS_MIGRATION_SOURCE_MISSING', `Applied migrations are missing from the migration directory: ${unexpected.join(', ')}. Restore the applied migration file and add a new forward migration; schema rollback is not supported.`);
  }
  const fileChecksums = new Map();
  const appliedRoleRecipes = [];
  for (const name of files) {
    const sql = await readFile(path.join(migrationDirectory, name), 'utf8');
    const checksum = migrationChecksum(sql);
    const roleRecipe = historicalGlobalRoleRecipe(name, sql, migrationSqlBody(sql));
    if (roleRecipe && applied.has(name)) appliedRoleRecipes.push(roleRecipe);
    fileChecksums.set(name, { sql, checksum });
    const recordedChecksum = applied.get(name);
    if (recordedChecksum && recordedChecksum !== checksum) {
      throw migrationDiagnostic('OCS_MIGRATION_DRIFT', `Migration content changed after application: ${name}. Restore the applied migration and add a new migration instead.`);
    }
  }

  await verifyAppliedHistoricalGlobalRoles(client, appliedRoleRecipes);

  // Do not mutate even the migration ledger until all existing ledger state is
  // compatible with this checkout. In particular, checksum drift must leave
  // the database exactly as it was when the migration command was invoked.
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    checksum text,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');

  let appliedCount = 0;
  let backfilledCount = 0;
  for (const name of files) {
    const { sql, checksum } = fileChecksums.get(name);
    if (applied.has(name)) {
      const recordedChecksum = applied.get(name);
      if (!recordedChecksum) {
        await client.query('UPDATE schema_migrations SET checksum = $2 WHERE name = $1 AND checksum IS NULL', [name, checksum]);
        backfilledCount += 1;
      }
      continue;
    }
    await applyMigration(client, name, sql);
    applied.set(name, checksum);
    appliedCount += 1;
    onApplied(name);
  }
  return Object.freeze({ appliedCount, backfilledCount, migrationCount: files.length });
}

