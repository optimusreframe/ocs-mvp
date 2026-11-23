import pg from 'pg';
import { createBackupRestoreSessionRepository } from './backup-restore-session-repository.js';

function invalid() {
  throw new Error('Synthetic restore-session crash worker requires a loopback disposable control-plane database.');
}

const databaseUrl = process.env.OCS_RESTORE_SESSION_TEST_DATABASE_URL;
let url;
try { url = new URL(databaseUrl); } catch { invalid(); }
if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
  || url.username !== 'postgres' || url.pathname !== '/postgres' || url.search || url.hash) invalid();
let input;
try { input = JSON.parse(process.argv[2] ?? ''); } catch { invalid(); }
if (!input || Object.keys(input).sort().join(',') !== 'agencyId,artifactId,crashStage,databaseResourceId,deploymentId,expiresAt,sessionId'
  || typeof input.sessionId !== 'string' || typeof input.agencyId !== 'string' || typeof input.deploymentId !== 'string'
  || typeof input.databaseResourceId !== 'string' || typeof input.artifactId !== 'string' || typeof input.expiresAt !== 'string'
  || !['intent', 'prepared', 'after-cleanup'].includes(input.crashStage)) invalid();

const { Pool } = pg;
const pool = new Pool({ connectionString: databaseUrl, max: 1, application_name: 'ocs-synthetic-restore-crash-worker' });
const repository = createBackupRestoreSessionRepository({ pool });
const { crashStage, ...intent } = input;
await repository.registerIntent(intent);
if (input.crashStage === 'intent') process.exit(72);
await repository.markPrepared({ sessionId: input.sessionId, sessionHandle: `scratch-${input.sessionId}` });
if (input.crashStage === 'after-cleanup') {
  await pool.query('INSERT INTO ocs_control.synthetic_restore_cleanup_effects(session_id) VALUES ($1) ON CONFLICT (session_id) DO NOTHING', [input.sessionId]);
  process.exit(74);
}
process.exit(73);
