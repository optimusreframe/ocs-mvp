import { createBackupRestoreSessionLedgerAdapter } from '../db/backup-restore-session-ledger.js';

function invalid() {
  throw new Error('Backup restore session repository is invalid or unavailable.');
}

/** Creates the durable restore-session ledger over an explicitly supplied control-plane pool. */
export function createBackupRestoreSessionRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') invalid();
  return createBackupRestoreSessionLedgerAdapter({
    async registerIntent({ sessionId, agencyId, deploymentId, databaseResourceId, artifactId, expiresAt }) {
      const result = await pool.query(`
        INSERT INTO ocs_control.tenant_backup_restore_sessions
          (session_id,agency_id,deployment_id,database_resource_id,artifact_id,status,expires_at)
        VALUES ($1,$2,$3,$4,$5,'intent',$6)
        ON CONFLICT (session_id) DO UPDATE SET session_id=ocs_control.tenant_backup_restore_sessions.session_id
        WHERE ocs_control.tenant_backup_restore_sessions.agency_id=EXCLUDED.agency_id
          AND ocs_control.tenant_backup_restore_sessions.deployment_id=EXCLUDED.deployment_id
          AND ocs_control.tenant_backup_restore_sessions.database_resource_id=EXCLUDED.database_resource_id
          AND ocs_control.tenant_backup_restore_sessions.artifact_id=EXCLUDED.artifact_id
          AND ocs_control.tenant_backup_restore_sessions.expires_at=EXCLUDED.expires_at
          AND ocs_control.tenant_backup_restore_sessions.status <> 'removed'
        RETURNING session_id
      `, [sessionId, agencyId, deploymentId, databaseResourceId, artifactId, expiresAt]);
      return result.rowCount === 1;
    },
    async markPrepared({ sessionId, sessionHandle }) {
      const result = await pool.query(`
        UPDATE ocs_control.tenant_backup_restore_sessions
        SET status='prepared',session_handle=$2
        WHERE session_id=$1 AND (status='intent' OR (status='prepared' AND session_handle=$2))
        RETURNING session_id
      `, [sessionId, sessionHandle]);
      return result.rowCount === 1;
    },
    async listExpired({ agencyId, deploymentId, databaseResourceId, now, limit }) {
      const result = await pool.query(`
        SELECT session_id,agency_id,deployment_id,database_resource_id,artifact_id,session_handle,expires_at
        FROM ocs_control.tenant_backup_restore_sessions
        WHERE agency_id=$1 AND deployment_id=$2 AND database_resource_id=$3
          AND status <> 'removed' AND expires_at <= $4
        ORDER BY expires_at,session_id
        LIMIT $5
      `, [agencyId, deploymentId, databaseResourceId, now, limit]);
      return result.rows.map((row) => ({
        sessionId: row.session_id, agencyId: row.agency_id, deploymentId: row.deployment_id,
        databaseResourceId: row.database_resource_id, artifactId: row.artifact_id,
        sessionHandle: row.session_handle, expiresAt: new Date(row.expires_at).toISOString(),
      }));
    },
    async markRemoved({ sessionId, removedAt }) {
      const result = await pool.query(`
        UPDATE ocs_control.tenant_backup_restore_sessions
        SET status='removed',removed_at=COALESCE(removed_at,$2)
        WHERE session_id=$1 AND status IN ('intent','prepared','removed')
        RETURNING session_id
      `, [sessionId, removedAt]);
      return result.rowCount === 1;
    },
  });
}
