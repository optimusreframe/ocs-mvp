import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { runLocalOperationSafely } from '../safe-operational-error.js';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { parseContactChallengeKeyRing } from './contact-challenge-keyring.js';
import { inspectContactChallengeKeyUsage } from './contact-challenge-key-usage.js';

async function runLocalPreflight() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Contact key preflight only runs in OCS_RUNTIME=local-development.');
  const serializedKeyRing = process.env.OCS_CONTACT_CHALLENGE_HMAC_KEYRING;
  if (!serializedKeyRing) throw new Error('Configure an explicit local contact challenge key ring before checking key usage.');
  const keyRing = parseContactChallengeKeyRing(serializedKeyRing);
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(process.env.ADMIN_DATABASE_URL ?? localAdminDatabaseUrl()).href;
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-contact-challenge-key-preflight' });
  try {
    const report = await inspectContactChallengeKeyUsage({ database, keyRing });
    process.stdout.write(`${JSON.stringify(report)}\n`);
    if (report.status !== 'ready') process.exitCode = 2;
  } finally {
    await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Contact key preflight', runLocalPreflight);
