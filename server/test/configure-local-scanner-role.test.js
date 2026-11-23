import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../db/configure-local-scanner-role.js', import.meta.url));
const projectLocalAdminUrl = 'postgres://ocs_admin:synthetic-local-password@127.0.0.1:55432/ocs_local';

function runSetup({ runtime = 'local-development', adminUrl = projectLocalAdminUrl, agencyId = '11111111-1111-4111-8111-111111111111' } = {}) {
  return spawnSync(process.execPath, [scriptPath], {
    encoding: 'utf8',
    timeout: 3000,
    env: {
      ...process.env,
      OCS_RUNTIME: runtime,
      OCS_SCANNER_AGENCY_ID: agencyId,
      ADMIN_DATABASE_URL: adminUrl,
      OCS_SCANNER_DATABASE_PASSWORD: 'synthetic-scanner-secret-for-test-only',
    },
  });
}

test('scanner role setup refuses non-development runtime before connecting', () => {
  const result = runSetup({ runtime: 'production' });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, 'Scanner role setup failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(result.stderr, /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
});

test('scanner role setup refuses another loopback database or port before connecting', () => {
  for (const adminUrl of [
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa',
    'postgres://ocs_admin:synthetic@127.0.0.1:5432/ocs_local',
    'postgres://ocs_admin:synthetic@db.example.invalid:55432/ocs_local',
  ]) {
    const result = runSetup({ adminUrl });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Scanner role setup failed [code=UNSPECIFIED].\n');
    assert.doesNotMatch(result.stderr, /ocs_qa|5432|db\.example/);
    assert.doesNotMatch(result.stderr, /ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
  }
});

test('scanner role setup requires an explicit well-formed synthetic tenant before connecting', () => {
  for (const agencyId of ['', 'not-a-tenant']) {
    const result = runSetup({ agencyId });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Scanner role setup failed [code=UNSPECIFIED].\n');
    assert.doesNotMatch(result.stderr, /not-a-tenant|ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
  }
});
