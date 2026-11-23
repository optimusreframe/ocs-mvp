import { compareMigrationLedger } from './migration-ledger-comparison.js';

/** Keep the QA-specific name boundary and existing abbreviated report. */
export function inspectQaMigrationLedger({ databaseName, ...input } = {}) {
  if (typeof databaseName !== 'string' || !/^ocs_qa(?:_[a-z0-9]{1,16})?$/.test(databaseName)) {
    throw new TypeError('QA migration inspection input is invalid.');
  }
  return Object.freeze({ databaseName, ...compareMigrationLedger(input) });
}
