import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { compareMigrationLedger } from './migration-ledger-comparison.js';

const directories = Object.freeze({
  tenant: fileURLToPath(new URL('./migrations/', import.meta.url)),
  'control-plane': fileURLToPath(new URL('../control-plane/migrations/', import.meta.url)),
});
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const unavailable = schema => freeze({ status: 'unavailable', schema, readOnly: true, metadataOnly: true, reason: 'ledger_unavailable', authorityGranted: false, productionEvidence: false });

/** Informational metadata only. The caller supplies a dedicated idle pool;
 * this library never discovers a connection or authorizes schema execution. */
export async function inspectAdministrativeLedger({ pool, schema } = {}) {
  if (!pool || typeof pool.connect !== 'function' || !Object.hasOwn(directories, schema)) {
    throw new TypeError('Administrative ledger inspection requires an explicit pool and known schema.');
  }
  let client, transaction = false, discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); transaction = true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    const state = (await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS "tableExists",
      EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schema_migrations' AND column_name='checksum') AS "checksumColumnExists"`)).rows[0];
    if (typeof state?.tableExists !== 'boolean' || typeof state?.checksumColumnExists !== 'boolean') throw new Error('Invalid metadata.');
    const appliedRows = state.tableExists ? (await client.query(state.checksumColumnExists
      ? 'SELECT name,checksum FROM public.schema_migrations ORDER BY name LIMIT 10001'
      : 'SELECT name,NULL::text AS checksum FROM public.schema_migrations ORDER BY name LIMIT 10001')).rows : [];
    if (appliedRows.length > 10000) throw new Error('Metadata inventory exceeds inspection limit.');
    const names = (await readdir(directories[schema])).filter(name => name.endsWith('.sql')).sort();
    if (!names.length) throw new Error('Missing source inventory.');
    const migrationFiles = await Promise.all(names.map(async name => ({ name, sql: await readFile(path.join(directories[schema], name), 'utf8') })));
    // Validate the complete inventory, including unknown ledger rows, through
    // the shared comparator. Its QA prefixes/raw names never cross this DTO.
    const comparison = compareMigrationLedger({ ledgerExists: state.tableExists, checksumColumnExists: state.checksumColumnExists, appliedRows, migrationFiles });
    const known = new Set(names), unknown = appliedRows.filter(row => !known.has(row.name)).length;
    const result = freeze({
      status: 'review_required', schema, readOnly: true, metadataOnly: true,
      ledgerState: comparison.status,
      counts: { ...comparison.counts, unknownApplied: unknown },
      issues: comparison.issues.filter(item => known.has(item.name)).map(item => ({ migration: item.name, status: item.status })),
      pending: [...comparison.pending], authorityGranted: false, productionEvidence: false,
    });
    await client.query('COMMIT'); transaction = false;
    return result;
  } catch {
    discard = true;
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    return unavailable(schema);
  } finally { try { client?.release(discard); } catch {} }
}
