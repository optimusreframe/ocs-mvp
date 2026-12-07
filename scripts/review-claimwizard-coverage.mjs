// Compare two source-issued synthetic end-of-export manifests to local staged
// proposals. Each manifest describes an entire generation within one scope.
import { compareStoredClaimWizardExports, compareClaimWizardExports, requireEvidence, CoverageError } from '../server/imports/claimwizard-export-coverage.js';
import pg from 'pg';
import { assertOcsTestDatabaseUrl, localAppDatabaseUrl } from '../server/db/local-config.js';

async function compare() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    requireEvidence(Buffer.byteLength(input) <= 128 * 1024, 'manifest_too_large');
  }
  const selection = JSON.parse(input);
  const stored = Object.hasOwn(selection, 'previousGeneration');
  const agencyId = stored ? selection.agencyId : selection.previous?.agencyId;
  const url = assertOcsTestDatabaseUrl(localAppDatabaseUrl(), 'ocs_app');
  const db = new pg.Client({connectionString:url.href, connectionTimeoutMillis:5000});
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SELECT set_config('ocs.agency_id',$1,true)", [agencyId]);
    if (stored) requireEvidence(Object.keys(selection).length === 3, 'invalid_stored_selection');
    const report = stored
      ? await compareStoredClaimWizardExports(db, agencyId, selection.previousGeneration, selection.currentGeneration)
      : await compareClaimWizardExports(db, selection.previous, selection.current);
    await db.query('COMMIT');
    return report;
  } finally {
    await db.end();
  }
}

try {
  console.log(JSON.stringify(await compare()));
} catch (error) {
  console.log(JSON.stringify({status:'unverified', reason:error instanceof CoverageError ? error.message : 'invalid_input_or_unavailable_database'}));
  process.exitCode = 1;
}
