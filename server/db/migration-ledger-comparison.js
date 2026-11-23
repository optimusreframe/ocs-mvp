import { migrationChecksum } from './migration-checksum.js';

const checksumPrefix = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
  ? value.slice(0, 12).toLowerCase()
  : null;

/** Compare migration metadata without returning SQL text or full fingerprints. */
export function compareMigrationLedger({ ledgerExists, checksumColumnExists, appliedRows = [], migrationFiles = [] } = {}) {
  if (typeof ledgerExists !== 'boolean' || typeof checksumColumnExists !== 'boolean'
    || !Array.isArray(appliedRows) || !Array.isArray(migrationFiles)) {
    throw new TypeError('Migration inspection input is invalid.');
  }
  if (!ledgerExists && appliedRows.length) throw new TypeError('A missing Migration ledger cannot contain applied rows.');

  const appliedByName = new Map();
  for (const row of appliedRows) {
    if (!row || typeof row.name !== 'string' || !/^\d{3}_[a-z0-9_]+\.sql$/.test(row.name)
      || appliedByName.has(row.name) || (row.checksum !== null && checksumPrefix(row.checksum) === null)) {
      throw new TypeError('Migration ledger rows are invalid.');
    }
    appliedByName.set(row.name, row.checksum);
  }

  const sourceByName = new Map();
  for (const file of migrationFiles) {
    if (!file || typeof file.name !== 'string' || !/^\d{3}_[a-z0-9_]+\.sql$/.test(file.name)
      || typeof file.sql !== 'string' || !file.sql.length || sourceByName.has(file.name)) {
      throw new TypeError('Migration source inventory is invalid.');
    }
    sourceByName.set(file.name, migrationChecksum(file.sql));
  }

  const issues = [];
  for (const [name, recorded] of appliedByName) {
    const current = sourceByName.get(name);
    if (current === undefined) issues.push({ name, status: 'source_missing', recordedChecksumPrefix: checksumPrefix(recorded), worktreeChecksumPrefix: null });
    else if (recorded === null || !checksumColumnExists) issues.push({ name, status: 'checksum_unverified', recordedChecksumPrefix: null, worktreeChecksumPrefix: current.slice(0, 12) });
    else if (recorded !== current) issues.push({ name, status: 'drift', recordedChecksumPrefix: checksumPrefix(recorded), worktreeChecksumPrefix: current.slice(0, 12) });
  }
  const pending = [...sourceByName.keys()].filter((name) => !appliedByName.has(name)).sort();
  const status = !ledgerExists ? 'empty'
    : issues.some((issue) => issue.status === 'source_missing') ? 'source_missing'
      : issues.some((issue) => issue.status === 'drift') ? 'drift'
        : issues.some((issue) => issue.status === 'checksum_unverified') ? 'legacy_unverified'
          : pending.length ? 'pending' : 'current';

  return Object.freeze({
    readOnly: true,
    status,
    counts: Object.freeze({ applied: appliedByName.size, source: sourceByName.size, pending: pending.length, issues: issues.length }),
    issues: Object.freeze(issues.sort((left, right) => left.name.localeCompare(right.name)).map((issue) => Object.freeze(issue))),
    pending: Object.freeze(pending),
  });
}
