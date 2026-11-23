import pg from 'pg';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { bootstrapFirstPlatformOperator, parseFirstOperatorBootstrapInput } from './platform-operator-bootstrap.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

async function bootstrapLocalFirstOperator() {
  const confirmation = 'BOOTSTRAP_FIRST_LOCAL_OCS_PLATFORM_OPERATOR';
  if (process.env.OCS_CONFIRM_FIRST_OPERATOR_BOOTSTRAP !== confirmation) {
    throw new Error(`Set OCS_CONFIRM_FIRST_OPERATOR_BOOTSTRAP=${confirmation} after verifying the identity locally.`);
  }
  const { principalId, capabilities, eventId } = parseFirstOperatorBootstrapInput({
    principalId: process.env.OCS_BOOTSTRAP_PLATFORM_PRINCIPAL_ID,
    capabilities: process.env.OCS_BOOTSTRAP_PLATFORM_CAPABILITIES,
  });
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl()).href;
  const client = new pg.Client({ connectionString, application_name: 'ocs-local-first-operator-bootstrap' });
  try {
    await client.connect();
    await bootstrapFirstPlatformOperator(client, { principalId, capabilities, eventId });
    process.stdout.write('First local platform operator created; audit event recorded.\n');
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('First operator bootstrap', bootstrapLocalFirstOperator);
}
