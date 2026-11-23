import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackupRestoreSessionRepository } from './backup-restore-session-repository.js';

const ids = {
  sessionId: '11111111-1111-4111-8111-111111111111', agencyId: '22222222-2222-4222-8222-222222222222',
  deploymentId: '33333333-3333-4333-8333-333333333333', artifactId: '44444444-4444-4444-8444-444444444444',
};
const scope = { agencyId: ids.agencyId, deploymentId: ids.deploymentId, databaseResourceId: 'db:synthetic-a' };

test('backup restore session repository requires an explicitly injected control-plane pool', () => {
  assert.throws(() => createBackupRestoreSessionRepository(), /repository is invalid/);
  assert.throws(() => createBackupRestoreSessionRepository({ pool: { connect() {} } }), /repository is invalid/);
});

test('repository binds all restore-session identity values as query parameters and exposes only bounded inventory', async () => {
  const calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('SELECT session_id,agency_id')) return { rows: [{
      session_id: ids.sessionId, agency_id: ids.agencyId, deployment_id: ids.deploymentId,
      database_resource_id: scope.databaseResourceId, artifact_id: ids.artifactId,
      session_handle: 'scratch-handle', expires_at: new Date('2026-11-04T11:00:00.000Z'),
    }] };
    return { rowCount: 1, rows: [{ session_id: ids.sessionId }] };
  } };
  const repository = createBackupRestoreSessionRepository({ pool });
  const expiresAt = '2026-11-04T11:00:00.000Z';
  await repository.registerIntent({ sessionId: ids.sessionId, ...scope, artifactId: ids.artifactId, expiresAt });
  await repository.markPrepared({ sessionId: ids.sessionId, sessionHandle: 'scratch-handle' });
  const expired = await repository.listExpired({ ...scope, now: '2026-11-04T12:00:00.000Z', limit: 10 });
  await repository.markRemoved({ sessionId: ids.sessionId, removedAt: '2026-11-04T12:00:00.000Z' });
  assert.deepEqual(expired, [{
    sessionId: ids.sessionId, agencyId: ids.agencyId, deploymentId: ids.deploymentId,
    databaseResourceId: scope.databaseResourceId, artifactId: ids.artifactId,
    sessionHandle: 'scratch-handle', expiresAt,
  }]);
  assert.equal(calls.length, 4);
  assert.ok(calls.every(({ sql }) => sql.includes('ocs_control.tenant_backup_restore_sessions')));
  assert.deepEqual(calls[0].values, [ids.sessionId, ids.agencyId, ids.deploymentId, scope.databaseResourceId, ids.artifactId, expiresAt]);
  assert.deepEqual(calls[2].values, [ids.agencyId, ids.deploymentId, scope.databaseResourceId, '2026-11-04T12:00:00.000Z', 10]);
  assert.ok(calls.every(({ sql }) => !sql.includes(ids.sessionId) && !sql.includes(ids.agencyId)), 'identity data must stay parameterized');
});
